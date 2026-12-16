import type { Protocol } from 'devtools-protocol'
import { authentication, exchange, signature, symmetric, verdict, type Axes, type Context, type Verdict } from './assessment.ts'
import { chainAxis, noChain, type Chain } from './certificates.ts'
import { ChainProbe, type ReadCertificates } from './chain-probe.ts'
import type { FaviconHold } from './favicon.ts'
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
  connectionId?: number
  protocol?: string
  transport?: string
  keyExchange?: string
  mac?: string
  reused?: boolean
  responseOnly?: boolean
  missingTls?: boolean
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
  item.axes.chain = chainAxis(item.chain,item.candidate)
  item.auth = authentication(item.axes, item.context)
  item.overall = verdict(item.axes, item.context)
}

// Keep summaries and the main connection ID for local NetLog matching.
// Never retain raw CDP responses, headers or request objects.
function observe(req: Pick<Pending,'origin'|'cached'>, r: Protocol.Network.Response, role: Role): Observation {
  // A service worker can inherit the TLS details of its controller script,
  // including when the reported response source is "network".
  const source = r.serviceWorkerResponseSource
  const worker = r.fromServiceWorker || r.serviceWorkerRouterInfo?.actualSourceType === 'cache'
  const t = worker ? undefined : r.securityDetails
  const cache = req.cached || r.fromDiskCache || r.fromPrefetchCache || r.status === 304
  const evidence = worker ? 'worker' : cache ? 'cache'
    : r.status > 0 && (t || r.remoteIPAddress) ? 'network' : 'unobserved'
  const context: Context = {
    evidence, secure:r.securityState === 'secure', broken:r.securityState === 'insecure-broken',
    plain: evidence === 'network' && !t && !!r.remoteIPAddress && site(r.url).startsWith('http://'),
    verifiedPath:false
  }
  const workerReason = source === 'cache-storage' || source === 'http-cache' ||
    r.serviceWorkerRouterInfo?.actualSourceType === 'cache' ? 'workerCache' :
    source === 'network' ? 'workerNetwork' : source === 'fallback-code' ? 'workerFallback' : 'worker'
  const chain = noChain(context.plain ? 'plain' : worker ? workerReason : evidence === 'network' ? 'noInfo' : evidence)
  const axes = {group:exchange(t?.keyExchangeGroup), handshake:signature(t?.serverSignatureAlgorithm),
    chain:chainAxis(chain), cipher:symmetric(t?.cipher)}
  return {
    role, origin:req.origin, at:r.responseTime || Date.now(), protocol:t?.protocol, transport:worker ? undefined : r.protocol,
    connectionId:evidence === 'network' && role === 'main' && r.responseTime && r.connectionId > 0 ? r.connectionId : undefined,
    keyExchange:t?.keyExchange, mac:t?.mac, reused:!worker && r.connectionReused,
    missingTls:!t && evidence === 'network' && req.origin.startsWith('https://') || undefined,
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
  missingReason = 'waiting'
  readCertificates?: ReadCertificates
  favicon?: FaviconHold
  restoreWorker?: () => void
  private probe?: ChainProbe
  private connections = new Map<string,number>()
  private mainFrame?: string
  private retired = new Set<string>()
  private groups = new Map<string, Snapshot['rows'][number]>()
  private confirmed = false
  private confirmedAt = 0
  private earlyStart?: {frame:string; loader:string; time:number}
  private provisional?: Observation
  // Keep only a short-lived matching key and a sanitized summary. Either the
  // response or the top-frame commit can arrive first during attachment.
  private unmatched?: {frame:string; loader:string; url:string; item?:Observation}
  private unmatchedCache = new Set<string>()
  private matchExpiry?: ReturnType<typeof setTimeout>
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private expiry?: ReturnType<typeof setTimeout>
  private update: () => void

  constructor(update: () => void) { this.update = update }

  get settled() { return !!this.snapshot.main && !this.probe }

  failedNavigation() {
    this.restoreWorker?.()
    this.favicon?.release()
    this.snapshot.issue = 'failed'
    this.update()
  }

  finish() {
    this.cancelTimers()
    this.pending.clear()
    this.web = new Collector()
    this.children.clear()
    this.frames.clear()
  }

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
    this.missingReason = 'waiting'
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
    this.restoreWorker?.()
    this.favicon?.release()
    this.favicon = undefined
    this.earlyStart = undefined
    this.clearMatch()
    this.probe?.cancel()
    this.probe = undefined
    this.mainFrame = undefined
    this.connections.clear()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    clearTimeout(this.expiry)
    this.expiry = undefined
  }

  private clearMatch() {
    clearTimeout(this.matchExpiry)
    this.unmatched = undefined
    this.unmatchedCache.clear()
  }

  private remember(frame:string, loader:string, url:string, item?:Observation) {
    this.unmatched = {frame,loader,url:url.split('#',1)[0],item}
    clearTimeout(this.matchExpiry)
    this.matchExpiry = setTimeout(() => this.clearMatch(),lifetime)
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

  navigating(frame:string, loader:string, time:number) {
    if (!this.root) this.earlyStart = {frame,loader,time}
    else if (frame === this.root) this.start(loader,time)
  }

  beforeNavigate(time: number) {
    // CDP can already have assigned the next loader before webNavigation fires.
    // Only retire a committed document, never the pending loader.
    if (this.confirmed && time > this.confirmedAt) this.reset('',time)
  }

  commit(frame: Protocol.Page.Frame, restored = false, initial = false) {
    if (frame.parentId) {
      if (frame.parentId === this.root || this.frames.has(frame.parentId)) this.frames.set(frame.id,frame.loaderId)
      return
    }
    const start = this.earlyStart
    this.earlyStart = undefined
    // The initial tree may describe about:blank while the real page is loading.
    if (initial && start?.frame === frame.id && start.loader && start.loader !== frame.loaderId) {
      this.root = frame.id
      this.start(start.loader,start.time)
      return
    }
    const earlier = this.unmatched
    if (restored) {
      this.retired.delete(frame.loaderId)
      this.reset(frame.loaderId)
    } else {
      if (this.retired.has(frame.loaderId)) return
      this.start(frame.loaderId,Date.now())
    }
    if (!initial) this.restoreWorker?.()
    this.root = frame.id
    this.confirmed = true
    this.confirmedAt = Date.now()
    if (frame.unreachableUrl) {
      this.favicon?.release()
      if (initial) this.missingReason = 'failed'
      else this.snapshot.issue = 'failed'
    } else if (this.provisional?.origin === site(frame.url) && this.mainFrame === frame.id) {
      this.snapshot.main = this.provisional
      this.probe?.commit()
    } else if (this.provisional) {
      this.missingReason = 'unmatchedResponse'
    } else if (restored) {
      this.missingReason = 'restored'
    } else if (!this.snapshot.main && frame.loaderId && site(frame.url)) {
      if (earlier?.item && earlier.loader === frame.loaderId && earlier.frame === frame.id) {
        if (earlier.url === frame.url.split('#',1)[0]) {
          this.snapshot.main = earlier.item
          this.probe?.commit()
        } else {
          this.missingReason = 'unmatchedResponse'
          this.probe?.cancel()
          this.probe = undefined
        }
      } else if (initial) this.missingReason = 'lateStart'
      if (!this.snapshot.main) this.remember(frame.id,frame.loaderId,frame.url)
    }
    if (this.snapshot.main || this.snapshot.issue) this.clearMatch()
    this.update()
  }

  request(session: string, p: Protocol.Network.RequestWillBeSentEvent) {
    const id = identify(session,p.requestId)
    const topFrame = !session && !!this.root && p.frameId === this.root
    const main = topFrame && p.type === 'Document'
    const start = p.wallTime * 1000
    if (main) {
      // A busy worker can receive a navigation event well after the request's
      // wall clock time. The active loader ID is stronger evidence of identity.
      if (this.retired.has(p.loaderId) || (p.loaderId !== this.loader && start < this.started - 150)) return
      this.start(p.loaderId,start)
      this.missingReason = 'requestOnly'
    }
    const origin = site(p.request.url)
    if (main && this.favicon && this.favicon.origin !== origin) {
      this.favicon.release()
      this.restoreWorker?.()
    }
    if (!origin || (session && !this.children.has(session))) return
    if (topFrame && (!this.loader || p.loaderId !== this.loader)) return
    if (!session && !topFrame && (!p.frameId || !this.frames.has(p.frameId))) return
    const previous = this.pending.get(id)
    if (previous && p.redirectResponse) {
      this.connection(previous.origin,p.redirectResponse)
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
    else if (!session && !this.snapshot.main && this.unmatchedCache.size < limit) this.unmatchedCache.add(id)
  }
  failed(session: string, id: string) {
    const key = identify(session,id)
    if (this.pending.get(key)?.main) this.failedNavigation()
    this.pending.delete(key)
  }

  private connection(origin: string, response: Protocol.Network.Response, cached = false) {
    if (!this.readCertificates || !origin.startsWith('https://')) return
    const id = response.connectionId
    const active = this.provisional ?? this.snapshot.main ?? this.unmatched?.item
    if (this.probe && active) {
      if (origin !== active.origin) return
      const stored = cached || !!response.fromDiskCache || !!response.fromPrefetchCache || response.status === 304
      if (stored || response.fromServiceWorker || !id || id !== active.connectionId)
        this.probe.conflict(response,stored)
      return
    }
    if (this.provisional || this.snapshot.main) return
    const previous = this.connections.get(origin)
    if (previous === undefined && this.connections.size >= limit) return
    const unique = id > 0 && (previous === undefined || previous === id)
    this.connections.set(origin,unique ? id : 0)
  }

  response(session: string, p: Protocol.Network.ResponseReceivedEvent) {
    const id = identify(session,p.requestId)
    const req = this.pending.get(id)
    const r = p.response
    if (!req) {
      if (!session && p.type === 'Document') this.recover(p)
      return
    }
    if (req.loader !== p.loaderId || req.origin !== site(r.url)) {
      if (req.main) this.missingReason = 'unmatchedResponse'
      return
    }
    this.pending.delete(id)
    if (req.main && (p.type !== 'Document' || p.frameId !== this.root || this.loader !== req.loader)) {
      this.missingReason = 'unmatchedResponse'
      return
    }
    const item = observe(req,r,req.role)
    this.connection(req.origin,r,req.cached)
    const match = req.topFrame && item.context.evidence === 'network' && req.url === r.url && r.responseTime
      && req.origin.startsWith('https://') && this.timers.size < limit
    if (req.main) {
      this.restoreWorker?.()
      this.clearMatch()
      this.mainFrame = p.frameId
      this.provisional = item
      if (this.confirmed) this.snapshot.main = item
      this.capture(item,r,!!match)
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

  private recover(p: Protocol.Network.ResponseReceivedEvent) {
    const {frameId,loaderId,response:r} = p
    const origin = site(r.url)
    if (!frameId || !loaderId || !origin || this.retired.has(loaderId) ||
        (this.root && frameId !== this.root) || this.provisional || this.snapshot.main ||
        this.snapshot.issue || this.missingReason === 'restored' || this.missingReason === 'requestOnly' ||
        this.missingReason === 'unmatchedResponse') return
    if (this.loader && this.loader !== loaderId && (!this.confirmed || this.unmatched)) return
    const cached = this.unmatchedCache.delete(p.requestId)
    const item = observe({origin,cached},r,'main')
    // Never promote old TLS details without evidence of a live connection.
    if (item.context.evidence === 'network' && !item.connectionId) {
      this.missingReason = 'unmatchedResponse'
      return
    }
    item.responseOnly = true
    if (this.confirmed && this.loader === loaderId) {
      const commit = this.unmatched
      if (!commit || commit.item || commit.frame !== frameId || commit.loader !== loaderId ||
          commit.url !== r.url.split('#',1)[0]) {
        this.missingReason = 'unmatchedResponse'
        return
      }
      this.clearMatch()
      if (r.securityDetails && item.context.evidence === 'network' && origin.startsWith('https://')) {
        item.chain = noChain('lateCapture')
        assess(item)
      }
      this.snapshot.main = item
      this.update()
      return
    }
    if (this.unmatched?.item) return
    this.remember(frameId,loaderId,r.url,item)
    // Only an already identified, navigating top frame can support two
    // certificate reads. Never synthesize a request time for webRequest.
    if (this.root === frameId && this.loader === loaderId && !this.confirmed) {
      this.connection(origin,r)
      this.capture(item,r,false)
    }
  }

  private capture(item: Observation, r: Protocol.Network.Response, waitForWeb: boolean) {
    this.probe?.cancel()
    this.probe = undefined
    const read = this.readCertificates
    const favicon = this.favicon
    if (favicon && favicon.origin !== item.origin) favicon.release()
    if (!read || item.context.evidence !== 'network' || !item.origin.startsWith('https://') || !r.securityDetails) {
      favicon?.release()
      return
    }
    const {subjectName,issuer,sanList,validFrom,validTo,serverSignatureAlgorithm} = r.securityDetails
    this.probe = new ChainProbe(() => read(item.origin),{subjectName,issuer,sanList,validFrom,validTo,serverSignatureAlgorithm},
      this.confirmed, chain => {
        item.candidate = chain
        assess(item)
        this.probe = undefined
        this.connections.clear()
        this.update()
      },() => favicon?.release())
    if (!this.connections.get(item.origin)) this.probe.conflict()
    if (!waitForWeb) this.probe.matched(item.chain,!!item.responseOnly && item.context.secure)
  }

  private aggregate(item: Observation) {
    const rows = this.snapshot.rows
    const identity = JSON.stringify([item.origin,item.role,item.axes,item.context,item.protocol,
      item.transport,item.keyExchange,item.mac,item.chain.source,item.chain.scope,
      item.chain.certs.map(c => [c.role,c.key,c.signature,c.mtc])])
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
