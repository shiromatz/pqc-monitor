import type { Protocol } from 'devtools-protocol'
import { authentication, exchange, signature, symmetric, verdict, type Axes, type Context, type Verdict } from './assessment.ts'
import { chainAxis, noChain, type Chain } from './certificates.ts'
import { ChainProbe, type ReadCertificates } from './chain-probe.ts'
import { Collector, lifetime, limit, type RequestKey } from './collector.ts'

type Role = 'main' | 'frame' | 'resource' | 'redirect'
interface Pending extends RequestKey {
  loader: string
  origin: string
  topFrame: boolean
  cached?: boolean
  role: Role
}
export interface Observation {
  role: Role
  origin: string
  at: number
  protocol?: string
  transport?: string
  keyExchange?: string
  mac?: string
  reused?: boolean
  axes: Axes
  context: Context
  chain: Chain
  candidate?: Chain
  overall: Verdict
  auth: Verdict
}
export interface Snapshot {
  main?: Observation
  rows: {item: Observation; count: number}[]
  omitted: boolean
  issue?: string
}
export function site(url?: string) {
  if (!url || !/^https?:\/\//i.test(url)) return ''
  try {
    const u = new URL(url)
    if (u.hostname === 'chromewebstore.google.com' ||
      (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'))) return ''
    return u.origin
  } catch { return '' }
}
function identify(session: string, id: string) { return JSON.stringify([session,id]) }
function assess(item: Observation) {
  item.axes.chain = chainAxis(item.chain)
  item.auth = authentication(item.axes, item.context)
  item.overall = verdict(item.axes, item.context)
}

// Copy only the fields we display. Never retain raw CDP responses, headers or request objects.
function observe(req: Pending, r: Protocol.Network.Response, role: Role): Observation {
  const t = r.securityDetails
  const cache = req.cached || r.fromDiskCache || r.fromPrefetchCache || r.status === 304
  const evidence = r.fromServiceWorker ? 'worker' : cache ? 'cache'
    : r.status > 0 && (t || r.remoteIPAddress) ? 'network' : 'unobserved'
  const context: Context = {
    evidence, secure:r.securityState === 'secure', broken:r.securityState === 'insecure-broken',
    plain: evidence === 'network' && !t && !!r.remoteIPAddress && site(r.url).startsWith('http://'),
    verifiedPath:false
  }
  const chain = noChain(context.plain ? 'plain' : evidence === 'network' ? 'noInfo' : evidence)
  const axes = {group:exchange(t?.keyExchangeGroup), handshake:signature(t?.serverSignatureAlgorithm),
    chain:chainAxis(chain), cipher:symmetric(t?.cipher)}
  return {
    role, origin:req.origin, at:r.responseTime || Date.now(), protocol:t?.protocol, transport:r.protocol,
    keyExchange:t?.keyExchange, mac:t?.mac, reused:r.connectionReused,
    context, chain, axes, overall:verdict(axes,context), auth:authentication(axes,context)
  }
}

export class Page {
  root = ''
  loader = ''
  documentId?: string
  epoch = 0
  started = 0
  web = new Collector()
  pending = new Map<string, Pending>()
  children = new Set<string>()
  frames = new Map<string,string>()
  snapshot: Snapshot = {rows:[], omitted:false}
  readCertificates?: ReadCertificates
  private probe?: ChainProbe
  private connections = new Map<string,number>()
  private mainFrame?: string
  private retired = new Set<string>()
  private groups = new Map<string, Snapshot['rows'][number]>()
  private confirmed = false
  private confirmedAt = 0
  private provisional?: Observation
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private expiry?: ReturnType<typeof setTimeout>
  private update: () => void

  constructor(update: () => void) { this.update = update }

  reset(loader = '', time = Date.now()) {
    if (this.loader && this.loader !== loader) {
      this.retired.add(this.loader)
      if (this.retired.size > 32) this.retired.delete(this.retired.values().next().value!)
    }
    this.epoch++
    this.loader = loader
    this.started = time
    this.documentId = undefined
    this.confirmed = false
    this.provisional = undefined
    this.web = new Collector()
    this.pending.clear()
    this.groups.clear()
    this.frames.clear()
    this.children.clear()
    this.cancelTimers()
    this.snapshot = {rows:[], omitted:false}
    this.update()
  }

  cancelTimers() {
    this.probe?.cancel()
    this.probe = undefined
    this.mainFrame = undefined
    this.connections.clear()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    clearTimeout(this.expiry)
    this.expiry = undefined
  }

  scheduleExpiry() {
    if (this.expiry) return
    this.expiry = setTimeout(() => {
      this.expiry = undefined
      const now = Date.now()
      this.web.expire(now)
      for (const [id,req] of this.pending) if (now - req.start > lifetime) {
        this.pending.delete(id)
        this.snapshot.omitted = true
      }
      if (this.web.entries.size || this.pending.size) this.scheduleExpiry()
    }, 3000)
  }

  start(loader: string, time: number) {
    if (!loader || loader === this.loader || this.retired.has(loader)) return
    if (!this.loader && !this.confirmed) {
      this.loader = loader
      this.started = time
    } else this.reset(loader,time)
  }

  beforeNavigate(time: number) {
    // CDP can already have assigned the next loader before webNavigation fires.
    // Only retire a committed document, never the pending loader.
    if (this.confirmed && time > this.confirmedAt) this.reset('',time)
  }

  commit(frame: Protocol.Page.Frame, restored = false) {
    if (frame.parentId) {
      if (frame.parentId === this.root || this.frames.has(frame.parentId)) this.frames.set(frame.id,frame.loaderId)
      return
    }
    if (restored) {
      this.retired.delete(frame.loaderId)
      this.reset(frame.loaderId)
    } else {
      if (this.retired.has(frame.loaderId)) return
      this.start(frame.loaderId,Date.now())
    }
    this.root = frame.id
    this.confirmed = true
    this.confirmedAt = Date.now()
    if (this.provisional?.origin === site(frame.url) && this.mainFrame === frame.id) {
      this.snapshot.main = this.provisional
      this.probe?.commit()
    }
    this.update()
  }

  request(session: string, p: Protocol.Network.RequestWillBeSentEvent) {
    const id = identify(session,p.requestId)
    const topFrame = !session && !!this.root && p.frameId === this.root
    const main = topFrame && p.type === 'Document'
    const start = p.wallTime * 1000
    if (main) {
      if (start < this.started - 150 || this.retired.has(p.loaderId)) return
      this.start(p.loaderId,start)
    }
    const origin = site(p.request.url)
    if (!origin || (session && !this.children.has(session))) return
    if (topFrame && (!this.loader || p.loaderId !== this.loader)) return
    if (!session && !topFrame && (!p.frameId || !this.frames.has(p.frameId))) return
    const previous = this.pending.get(id)
    if (previous && p.redirectResponse) {
      this.connection(previous.origin,p.redirectResponse.connectionId)
      this.aggregate(observe(previous,p.redirectResponse,'redirect'))
    }
    const req: Pending = {
      url:p.request.url, origin, start, topFrame, main, loader:p.loaderId,
      role:main ? 'main' : p.type === 'Document' ? 'frame' : 'resource',
      step:p.redirectResponse ? (previous?.step ?? -2) + 1 : 0
    }
    if (this.pending.size >= limit) { this.snapshot.omitted = true; return }
    for (const other of this.pending.values()) {
      if (req.url === other.url && req.main === other.main) req.ambiguous = other.ambiguous = true
    }
    this.pending.set(id,req)
    this.scheduleExpiry()
  }

  cached(session: string, id: string) {
    const req = this.pending.get(identify(session,id))
    if (req) req.cached = true
  }
  failed(session: string, id: string) {
    const key = identify(session,id)
    if (this.pending.get(key)?.main) {
      this.snapshot.issue = 'failed'
      this.update()
    }
    this.pending.delete(key)
  }

  private connection(origin: string, id: number) {
    if (!this.readCertificates || !origin.startsWith('https://')) return
    if (this.provisional && (!this.probe || origin !== this.provisional.origin)) return
    const previous = this.connections.get(origin)
    if (previous === undefined && this.connections.size >= limit) return
    const unique = id > 0 && (previous === undefined || previous === id)
    this.connections.set(origin,unique ? id : 0)
    if (!unique) this.probe?.conflict()
  }

  response(session: string, p: Protocol.Network.ResponseReceivedEvent) {
    const id = identify(session,p.requestId)
    const req = this.pending.get(id)
    const r = p.response
    if (!req || req.loader !== p.loaderId || req.origin !== site(r.url)) return
    this.pending.delete(id)
    if (req.main && (p.type !== 'Document' || p.frameId !== this.root || this.loader !== req.loader)) return
    const item = observe(req,r,req.role)
    this.connection(req.origin,r.connectionId)
    const match = req.topFrame && item.context.evidence === 'network' && req.url === r.url && r.responseTime
      && req.origin.startsWith('https://') && this.timers.size < limit
    if (req.main) {
      this.probe?.cancel()
      this.probe = undefined
      this.mainFrame = p.frameId
      this.provisional = item
      if (this.confirmed) this.snapshot.main = item
      const read = this.readCertificates
      if (read && item.context.evidence === 'network' && item.origin.startsWith('https://') && r.securityDetails) {
        const {subjectName,issuer,sanList,validFrom,validTo} = r.securityDetails
        this.probe = new ChainProbe(() => read(item.origin),{subjectName,issuer,sanList,validFrom,validTo},
          this.confirmed, chain => {
            item.candidate = chain
            this.probe = undefined
            this.connections.clear()
          })
        if (!this.connections.get(item.origin)) this.probe.conflict()
        if (!match) this.probe.matched(item.chain,false)
      }
      this.update()
    }
    if (match) {
      // Allow either API to arrive first, then discard the matching key.
      const epoch = this.epoch
      const time = r.responseTime!, status = r.status
      const timer = setTimeout(() => {
        this.timers.delete(timer)
        if (this.epoch !== epoch) return
        const {chain,state} = this.web.match(req,time,status,this.documentId)
        item.chain = chain
        item.context.verifiedPath = chain.source === 'web' && chain.scope === 'verified'
        if (state) item.context.secure &&= state === 'secure'
        item.context.broken ||= state === 'broken'
        if (item === this.provisional) this.probe?.matched(chain,item.context.secure)
        assess(item)
        if (req.main) this.update()
        else this.aggregate(item)
      },250)
      this.timers.add(timer)
    } else if (!req.main) this.aggregate(item)
  }

  private aggregate(item: Observation) {
    const rows = this.snapshot.rows
    const identity = JSON.stringify([item.origin,item.role,item.axes,item.context,item.protocol,
      item.transport,item.keyExchange,item.mac,item.chain.source,item.chain.scope,
      item.chain.certs.map(c => [c.role,c.key,c.signature])])
    const row = this.groups.get(identity)
    if (row) { row.count++; row.item = item }
    else if (rows.length < 60) {
      const group = {item,count:1}
      rows.push(group)
      this.groups.set(identity,group)
    }
    else this.snapshot.omitted = true
  }
}
