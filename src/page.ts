import type { Protocol } from 'devtools-protocol'
import { authentication, exchange, signature, symmetric, verdict, type Axes, type Context, type Verdict } from './assessment.ts'
import { chainAxis, noChain, type Chain, type LeafDetails } from './certificates.ts'
import { ChainProbe, peer, RecentEstimate, samePeer, sameLeafAttributes, type Peer, type ReadCertificates } from './chain-probe.ts'
import { fromSummary, type DocumentHistory } from './summary.ts'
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
type InitialFrame = {parent:string; loader:string; parentLoader?:string}
type InitialResource = {frame:string; loader:string; origin:string; start:number; cached?:boolean; item?:Observation}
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
  recovery?: 'resource' | 'previous'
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
  restored?: boolean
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
function leafDetails({subjectName,issuer,sanList,validFrom,validTo,serverSignatureAlgorithm}:LeafDetails) {
  return {subjectName,issuer,sanList,validFrom,validTo,serverSignatureAlgorithm}
}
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
  // The navigation can carry both a generic cache signal and Chrome's
  // explicit prefetch flag. Neither establishes fresh connection evidence.
  const cache = req.cached || r.fromDiskCache || r.status === 304
  const evidence = worker ? 'worker' : r.fromPrefetchCache ? 'prefetch' : cache ? 'cache'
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
  const group = exchange(t?.keyExchangeGroup,t?.keyExchange,t?.protocol)
  const handshake = group.reason === 'staticRsa' && !t?.serverSignatureAlgorithm
    ? {status:'unknown' as const,reason:'staticRsaSignature'} : signature(t?.serverSignatureAlgorithm)
  const axes = {group,handshake,chain:chainAxis(chain),cipher:symmetric(t?.cipher)}
  return {
    role, origin:req.origin, at:r.responseTime || Date.now(), protocol:t?.protocol, transport:worker ? undefined : r.protocol,
    connectionId:evidence === 'network' && role === 'main' && r.responseTime && r.connectionId > 0 ? r.connectionId : undefined,
    keyExchange:t?.keyExchange, mac:t?.mac, reused:!worker && r.connectionReused,
    missingTls:!t && evidence === 'network' && req.origin.startsWith('https://') || undefined,
    context, chain, axes, overall:verdict(axes,context), auth:authentication(axes,context)
  }
}

// A tab can have one displayed document and one provisional navigation.
// Each owns its request IDs, frame tree, timers and certificate comparison.
export class Page {
  private active: DocumentCapture
  private previous?: DocumentCapture
  private retired = new Set<string>()
  private history?: DocumentHistory
  private earlyStart?: {frame:string; loader:string; time:number}
  // Only direct children can arrive before the first frame tree. Nested
  // discovery starts after their parent session has an owner.
  private unassigned = new Map<string,string|undefined>()
  private initial?: {
    frames:Map<string,InitialFrame|null>
    resources:Map<string,InitialResource>
  }
  private childExpiry?: ReturnType<typeof setTimeout>
  private missedChild = false
  checkChildren?: () => void
  private reload?: {unchanged:()=>Promise<boolean>; timer?:ReturnType<typeof setTimeout>; dialog?:string}
  onReloadDialog?: (open:boolean) => void
  onRollback?: () => void
  private update: () => void
  private securityInfo: boolean
  epoch = 0
  readCertificates?: ReadCertificates

  constructor(update: () => void, securityInfo = false, history?:DocumentHistory) {
    this.update = update
    this.securityInfo = securityInfo
    this.history = history
    this.active = this.create('',0)
  }

  get root() { return this.active.root }
  set root(value:string) { this.active.root = value }
  get loader() { return this.active.loader }
  get started() { return this.active.started }
  get snapshot() { return this.active.snapshot }
  get displayedDocument() { return this.previous && !this.active.documentId ? this.previous : this.active }
  get displayed() { return this.displayedDocument.snapshot }
  get navigatingAway() { return !!this.previous && !this.active.documentId }
  get priorLoader() { return this.previous?.loader }
  get documentId() { return this.active.documentId }
  set documentId(value:string | undefined) {
    // A history commit can precede every CDP event for this navigation.
    if (value && this.active.confirmed && this.active.documentId && this.active.documentId !== value)
      this.replace('',Date.now(),true)
    this.active.documentId = value
    this.restoreHistory()
  }
  private restoreHistory() {
    const doc = this.active
    if (!doc.restoredOrigin || !doc.documentId || doc.snapshot.main) return
    const summary = this.history?.take(doc.documentId)
    if (!summary) return
    doc.snapshot.main = fromSummary(summary,doc.restoredOrigin)
    doc.snapshot.restored = true
    this.update()
  }
  get missingReason() { return this.active.missingReason }
  get settled() { return this.active.settled }
  get recovering() { return this.active.recovering }
  cancelRecovery() {
    this.active.cancelRecovery()
    this.previous?.cancelRecovery()
    this.active.forgetEstimate()
    this.previous?.forgetEstimate()
  }
  // During early reattachment a 204 or download may leave the old loader
  // active without another frameNavigated event. Keep its identity only.
  resumeNavigation(root:string, loader:string, documentId:string, estimate?:RecentEstimate) {
    const previous = this.create(loader,Date.now())
    previous.root = this.root = root
    previous.confirmed = true
    previous.documentId = documentId
    this.previous = previous
    this.active.previousEstimate = estimate
  }
  get children() { return this.active.children }
  get frames() { return this.active.frames }
  get web() { return this.active.web }
  get favicon() { return this.active.favicon }
  set favicon(value:FaviconHold | undefined) { this.active.favicon = value }
  get restoreWorker() { return this.active.restoreWorker }
  set restoreWorker(value:(() => void) | undefined) { this.active.restoreWorker = value }

  private create(loader:string, time:number) {
    const doc = new DocumentCapture(() => {
      if (doc === this.active || doc === this.previous) this.update()
    },this.securityInfo)
    doc.loader = loader
    doc.started = time
    return doc
  }

  private retire(doc?:DocumentCapture) {
    if (!doc) return
    if (doc.confirmed && doc.documentId && doc.settled && doc.snapshot.main)
      this.history?.remember(doc.documentId,doc.snapshot.main)
    doc.finish()
    if (doc.loader) {
      this.retired.add(doc.loader)
      if (this.retired.size > 32) this.retired.delete(this.retired.values().next().value!)
    }
  }

  private replace(loader:string, time:number, retain:boolean) {
    this.endReloadWait()
    const old = this.active
    if (!retain || !old.confirmed) this.discardChildren()
    old.cancelRecovery()
    if (retain && old.confirmed) {
      this.retire(this.previous)
      this.previous = old
      old.favicon?.release()
      old.restoreWorker?.()
    } else {
      this.retire(old)
      if (!retain) {
        this.retire(this.previous)
        this.previous = undefined
      }
    }
    this.active = this.create(loader,time)
    this.root = old.root
    this.epoch++
    this.earlyStart = undefined
    this.update()
  }

  reset(loader = '', time = Date.now()) { this.replace(loader,time,false) }
  errorDocument(documentId:string) {
    this.reset()
    // Give the error document its own generation. The next request must
    // never inherit this document ID when it supplies a new loader.
    this.active.confirmed = true
    this.active.confirmedAt = Date.now()
    this.active.documentId = documentId
    this.snapshot.issue = 'failed'
    this.update()
  }
  beginInspection() { this.replace('',Date.now(),true) }

  // A successful tabs.reload call does not mean a request was sent. Only
  // watch the gap before the main request, never the server response time.
  waitForReload(unchanged:()=>Promise<boolean>) {
    this.endReloadWait()
    if (!this.navigatingAway || this.active.mainRequest || this.active.confirmed) return
    const wait:NonNullable<Page['reload']> = {unchanged}
    this.reload = wait
    wait.timer = setTimeout(async () => {
      const idle = await unchanged().catch(() => false)
      if (this.reload === wait && !wait.dialog && this.navigatingAway && idle)
        this.failedNavigation()
    },5000)
  }

  beforeUnloadOpened(frame:string) {
    if (!this.reload || this.reload.dialog) return
    clearTimeout(this.reload.timer)
    this.reload.dialog = frame
    this.onReloadDialog?.(true)
  }

  dialogClosed(frame:string, accepted:boolean) {
    const wait = this.reload
    if (!wait || wait.dialog !== frame) return
    if (accepted) this.waitForReload(wait.unchanged)
    else this.failedNavigation()
  }

  private endReloadWait() {
    clearTimeout(this.reload?.timer)
    if (this.reload?.dialog) this.onReloadDialog?.(false)
    this.reload = undefined
  }

  finish() {
    this.discardChildren()
    this.endReloadWait()
    this.retire(this.previous)
    this.previous = undefined
    this.active.finish()
  }
  cancelTimers() {
    this.discardChildren()
    this.endReloadWait()
    this.active.cancelTimers()
    this.previous?.cancelTimers()
  }

  start(loader: string, time: number) {
    if (!loader || loader === this.loader || this.previous?.loader === loader || this.retired.has(loader)) return
    if (!this.loader && !this.active.confirmed) {
      this.active.loader = loader
      this.active.started = time
    } else this.replace(loader,time,true)
  }

  navigating(frame:string, loader:string, time:number) {
    if (!this.root) this.earlyStart = {frame,loader,time}
    else if (frame === this.root) this.start(loader,time)
  }

  beforeNavigate(time: number) {
    if (this.active.confirmed && time > this.active.confirmedAt) this.replace('',time,true)
  }

  commit(frame: Protocol.Page.Frame, restored = false, initial = false) {
    if (frame.parentId) {
      this.trackFrame(frame.id,{parent:frame.parentId,loader:frame.loaderId})
      const owner = this.frameOwner(frame.id) ?? this.frameOwner(frame.parentId)
      owner?.commit(frame)
      return
    }
    if (!initial) this.discardChildren()
    const start = this.earlyStart
    this.earlyStart = undefined
    // Initial attachment can return about:blank after navigation has started.
    if (initial && start?.frame === frame.id && start.loader && start.loader !== frame.loaderId) {
      this.root = frame.id
      // A real page can also precede a pending navigation. Keep its loader
      // available for the existing rollback check if the response is a 204.
      if (this.awaitingChildren && site(frame.url) && !frame.unreachableUrl) {
        this.previous = this.create(frame.loaderId,Date.now())
        this.previous.root = frame.id
        this.previous.confirmed = true
        this.previous.missingReason = 'lateStart'
      }
      this.start(start.loader,start.time)
      return
    }
    if (restored) {
      const documentId = this.active.confirmed ? undefined : this.active.documentId
      this.reset(frame.loaderId)
      this.active.documentId = documentId
      this.retired.delete(frame.loaderId)
    } else {
      if (this.retired.has(frame.loaderId) || this.previous?.loader === frame.loaderId) return
      this.start(frame.loaderId,Date.now())
    }
    this.endReloadWait()
    this.retire(this.previous)
    this.previous = undefined
    this.active.commit(frame,restored,initial)
    if (restored) this.restoreHistory()
  }

  failedNavigation() {
    this.endReloadWait()
    // An abort can precede the initial frame tree. Do not bind its pending
    // loader when Chrome subsequently supplies the still-visible frame.
    this.earlyStart = undefined
    if (this.previous && !this.active.documentId && !this.active.confirmed) {
      this.retire(this.active)
      this.active = this.previous
      this.previous = undefined
      this.epoch++
      this.checkChildren?.()
      this.onRollback?.()
    } else {
      this.restoreWorker?.()
      this.favicon?.release()
      this.snapshot.issue = 'failed'
    }
    this.update()
  }

  loaded(id:string) {
    if (this.active.recovering) this.active.resourceDone(identify('',id),true)
  }

  failed(session: string, id: string, canceled = true) {
    const key = identify(session,id)
    this.initial?.resources.delete(key)
    this.active.resourceDone(key,false)
    const doc = this.requestOwner(key)
    const main = doc.mainRequest ? doc.mainRequest === key : doc.pending.get(key)?.main
    doc.pending.delete(key)
    if (!main || doc !== this.active) return
    if (canceled || !this.previous) this.failedNavigation()
    else {
      // A real failure can still commit an error document with this loader.
      this.restoreWorker?.()
      this.favicon?.release()
    }
  }

  private frameOwner(id:string) {
    if (id === this.root) return this.displayedDocument
    if (this.previous?.frames.has(id)) return this.previous
    if (this.active.frames.has(id)) return this.active
  }
  attachFrame(id:string, parent:string) {
    this.trackFrame(id,{parent,loader:''})
    this.frameOwner(parent)?.frames.set(id,'')
  }
  beginFrames() {
    this.initial = {frames:new Map(),resources:new Map()}
  }
  private expireChildren() {
    this.childExpiry ??= setTimeout(()=>{
      this.childExpiry = undefined
      if (this.awaitingChildren) this.missedChild = true
      this.unassigned.clear()
      this.initial = undefined
      this.checkChildren?.()
    },lifetime)
  }
  private trackFrame(id:string, value:InitialFrame|null) {
    if (!this.initial) return
    const {frames} = this.initial
    if (frames.size>=limit && !frames.has(id)) {
      // Losing even a detach marker would make the remaining tree unsafe.
      this.initial = undefined
      this.missedChild = true
      return
    }
    frames.set(id,value)
    this.expireChildren()
  }
  seedFrames(nodes?:Protocol.Page.FrameTree[],parentLoader?:string) {
    // Page events can beat the snapshot. A null entry is a live detach or
    // process swap, and must not be overwritten by an older tree.
    for (const {frame,childFrames} of nodes ?? []) {
      if (!this.initial) return
      if (frame.parentId && !this.initial.frames.has(frame.id))
        this.trackFrame(frame.id,{parent:frame.parentId,loader:frame.loaderId,parentLoader})
      this.seedFrames(childFrames,frame.loaderId)
    }
  }
  private restoreFrames(doc:DocumentCapture) {
    if (!this.initial) return
    const {frames,resources} = this.initial
    // Live nested attaches need not have arrived in parent-first order.
    const register = (id:string):boolean => {
      const frame = frames.get(id)
      if (frame===null) return false
      if (id===doc.root || doc.frames.has(id)) return true
      if (!frame) return false
      frames.delete(id)
      if (!register(frame.parent)) return false
      // A frame that navigated since the snapshot no longer owns the
      // descendants of its former document.
      if (frame.parentLoader && doc.frames.get(frame.parent)!==frame.parentLoader) return false
      doc.frames.set(id,frame.loader)
      return true
    }
    for (const id of frames.keys()) register(id)
    for (const [id,resource] of resources) {
      if (resource.frame===doc.root) continue
      if (resource.loader && doc.frames.get(resource.frame)===resource.loader)
        doc.restoreResource(id,resource)
      else doc.snapshot.omitted = true
    }
  }
  attachChild(id:string, parentSession:string, frameId?:string) {
    if (this.hasChild(id)) return
    if (!this.displayedDocument.confirmed) {
      if (!parentSession && !this.root) {
        if (this.unassigned.size < limit) this.unassigned.set(id,frameId)
        else this.missedChild = true
        this.expireChildren()
      }
      return
    }
    this.unassigned.delete(id)
    // The top-level session is shared while navigation is provisional.
    // Nested sessions and out-of-process frames already have an owner.
    const owner = parentSession ? this.previous?.children.has(parentSession) ? this.previous :
      this.children.has(parentSession) ? this.active : undefined :
      (frameId && this.frameOwner(frameId)) || this.displayedDocument
    owner?.children.add(id)
    return owner?.snapshot
  }
  get awaitingChildren() {
    return this.unassigned.size>0 || this.missedChild || !!this.initial?.frames.size || !!this.initial?.resources.size
  }
  discardChildren() {
    clearTimeout(this.childExpiry)
    this.initial = undefined
    this.childExpiry = this.checkChildren = undefined
    this.unassigned.clear()
    this.missedChild = false
  }
  resolveChildren(accept:boolean, register:(id:string,frameId?:string)=>void) {
    if (this.missedChild || (!accept && this.awaitingChildren)) this.displayed.omitted = true
    if (accept) {
      this.restoreFrames(this.displayedDocument)
      for (const [id,frameId] of this.unassigned) register(id,frameId)
    }
    this.discardChildren()
  }
  hasChild(id:string, snapshot?:Snapshot) {
    const owner = this.children.has(id) ? this.active :
      this.previous?.children.has(id) ? this.previous : undefined
    return !!owner && (!snapshot || owner.snapshot===snapshot)
  }
  detachChild(id:string) {
    this.unassigned.delete(id)
    this.children.delete(id)
    this.previous?.children.delete(id)
  }
  detachFrame(id:string) {
    this.trackFrame(id,null)
    this.frames.delete(id)
    this.previous?.frames.delete(id)
  }
  webRequest(documentId?:string, main=false) {
    return !main && documentId && this.previous?.documentId === documentId ? this.previous : this.active
  }
  private requestOwner(key:string) {
    return this.previous?.pending.has(key) && !this.active.pending.has(key) ? this.previous : this.active
  }
  private owner(session:string, loader:string, frame?:string) {
    const old = this.previous
    if (old && (loader === old.loader || (session && old.children.has(session)) ||
      (frame && old.frames.has(frame)))) return old
    return this.active
  }
  request(session:string, p:Protocol.Network.RequestWillBeSentEvent) {
    if (!session && p.frameId === this.root && p.type === 'Document') {
      const time = p.wallTime * 1000
      if (this.retired.has(p.loaderId) || p.loaderId === this.previous?.loader ||
          (p.loaderId !== this.loader && time < this.started - 150)) return
      this.start(p.loaderId,time)
    }
    const doc = this.owner(session,p.loaderId,p.frameId)
    // Hold only the origin and matching keys for early subresources.
    // Documents always follow the ordinary main response matching path.
    if (this.initial && !session && p.type!=='Document' && p.frameId && !this.frameOwner(p.frameId)) {
      const origin = site(p.request.url)
      if (!origin) return
      const {resources} = this.initial
      const id = identify(session,p.requestId)
      if (resources.has(id) || resources.size>=limit) this.missedChild = true
      if (resources.size<limit || resources.has(id))
        resources.set(id,{origin,frame:p.frameId,loader:p.loaderId,start:p.wallTime*1000})
      this.expireChildren()
      return
    }
    doc.readCertificates = this.readCertificates
    doc.request(session,p)
    if (doc === this.active && doc.mainRequest) this.endReloadWait()
  }
  cached(session:string, id:string) {
    const pending = this.initial?.resources.get(identify(session,id))
    if (pending) { pending.cached = true; return }
    this.requestOwner(identify(session,id)).cached(session,id)
  }
  response(session:string, p:Protocol.Network.ResponseReceivedEvent) {
    if (this.retired.has(p.loaderId)) return
    // A frame can detach after sending its request but before its response.
    const key = identify(session,p.requestId)
    const pending = this.initial?.resources.get(key)
    if (pending) {
      if (pending.loader===p.loaderId && pending.origin===site(p.response.url) &&
          (!p.frameId || p.frameId===pending.frame) && p.type!=='Document')
        pending.item = observe(pending,p.response,'resource')
      else {
        this.initial?.resources.delete(key)
        this.missedChild = true
      }
      return
    }
    const doc = this.previous?.pending.has(key) || this.active.pending.has(key)
      ? this.requestOwner(key) : this.owner(session,p.loaderId,p.frameId)
    doc.readCertificates = this.readCertificates
    // Concurrent requests from the displayed page can still compete for
    // an origin lookup. Never borrow their TLS evidence for the new page.
    if (doc !== this.active) {
      this.active.readCertificates = this.readCertificates
      this.active.connection(site(p.response.url),p.response,doc.pending.get(key)?.cached)
    }
    doc.response(session,p)
    if (doc === this.active && doc.mainRequest) this.endReloadWait()
  }
}

class DocumentCapture {
  root = ''
  loader = ''
  documentId?: string
  mainRequest?: string
  started = 0
  web = new Collector()
  pending = new Map<string, Pending>()
  children = new Set<string>()
  frames = new Map<string,string>()
  snapshot: Snapshot = {rows:[], omitted:false}
  missingReason = 'waiting'
  restoredOrigin?: string
  readCertificates?: ReadCertificates
  favicon?: FaviconHold
  restoreWorker?: () => void
  private probe?: ChainProbe
  previousEstimate?: RecentEstimate
  private recent?: RecentEstimate
  private accessChanged = false
  private recovery?: {peer:Peer; ready?:boolean; request?:string; probe?:ChainProbe; timer:ReturnType<typeof setTimeout>}
  private connections = new Map<string,{id:number; leaf?:LeafDetails}>()
  private mainFrame?: string
  private groups = new Map<string, Snapshot['rows'][number]>()
  confirmed = false
  confirmedAt = 0
  private provisional?: Observation
  // Keep only a short-lived matching key and a sanitized summary. Either the
  // response or the top-frame commit can arrive first during attachment.
  private unmatched?: {frame:string; loader:string; url:string; item?:Observation}
  private unmatchedCache = new Set<string>()
  private matchExpiry?: ReturnType<typeof setTimeout>
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private expiry?: ReturnType<typeof setTimeout>
  private update: () => void

  private securityInfo: boolean
  constructor(update: () => void, securityInfo:boolean) {
    this.update = update
    this.securityInfo = securityInfo
  }

  get settled() { return !!this.snapshot.main && !this.probe }
  get recovering() { return !!this.recovery?.ready }

  takeEstimate() {
    const recent = this.recent
    this.recent = undefined
    return recent
  }

  forgetEstimate() {
    this.accessChanged = true
    this.takeEstimate()?.clear()
    this.previousEstimate?.clear()
    this.previousEstimate = undefined
  }

  finish() {
    this.cancelTimers()
    this.pending.clear()
    this.web = new Collector()
    this.children.clear()
    this.frames.clear()
  }

  cancelTimers() {
    this.restoreWorker?.()
    this.favicon?.release()
    this.favicon = undefined
    this.clearMatch()
    this.cancelRecovery()
    this.forgetEstimate()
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

  private get pendingMain() {
    const req = this.mainRequest ? this.pending.get(this.mainRequest) : undefined
    return req?.main && req.loader === this.loader ? req : undefined
  }

  scheduleExpiry() {
    if (this.expiry) return
    // An in-flight top-level navigation owns one request until it responds,
    // fails or is retired. Do not wake every three seconds just for that entry.
    if (!this.web.entries.size && this.pending.size === (this.pendingMain ? 1 : 0)) return
    this.expiry = setTimeout(() => {
      this.expiry = undefined
      const now = Date.now()
      const main = this.pendingMain
      this.web.expire(now,main)
      for (const [id,req] of this.pending) {
        if (req === main) continue
        // A commit can precede the CDP response. Give that response time
        // to arrive even if the server already took longer than the limit.
        const start = req.main ? Math.max(req.start,this.confirmedAt) : req.start
        if (now - start <= lifetime) continue
        this.pending.delete(id)
        this.snapshot.omitted = true
      }
      if (this.web.entries.size || this.pending.size) this.scheduleExpiry()
    }, 3000)
  }

  commit(frame: Protocol.Page.Frame, restored = false, initial = false) {
    if (frame.parentId) {
      if (frame.parentId === this.root || this.frames.has(frame.parentId)) this.frames.set(frame.id,frame.loaderId)
      return
    }
    const earlier = this.unmatched
    this.mainRequest = undefined
    this.snapshot.issue = undefined
    if (!initial) this.restoreWorker?.()
    this.root = frame.id
    this.confirmed = true
    this.confirmedAt = Date.now()
    this.scheduleExpiry()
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
      this.restoredOrigin = site(frame.url)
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

  restoreResource(id:string, resource:InitialResource) {
    if (resource.item) return this.aggregate(resource.item)
    if (this.pending.size>=limit || this.pending.has(id)) { this.snapshot.omitted=true; return }
    const {origin,start,loader,cached} = resource
    this.pending.set(id,{url:origin,origin,start,loader,cached,main:false,topFrame:false,role:'resource',step:0})
    this.scheduleExpiry()
  }

  request(session: string, p: Protocol.Network.RequestWillBeSentEvent) {
    const id = identify(session,p.requestId)
    const topFrame = !session && !!this.root && p.frameId === this.root
    const main = topFrame && p.type === 'Document'
    const start = p.wallTime * 1000
    if (main) {
      if (!this.confirmed) this.mainRequest = id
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
    if (!previous && this.pending.size >= limit) { this.snapshot.omitted = true; return }
    for (const other of this.pending.values()) {
      if (other === previous && p.redirectResponse) continue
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
  connection(origin: string, response: Protocol.Network.Response, cached = false) {
    if (!this.readCertificates || !origin.startsWith('https://')) return
    const id = response.connectionId
    const stored = cached || !!response.fromDiskCache || !!response.fromPrefetchCache || response.status === 304
    const active = this.provisional ?? this.snapshot.main ?? this.unmatched?.item
    if (this.recovery && origin === active?.origin && !samePeer(this.recovery.peer,peer(response,cached)))
      this.cancelRecovery()
    if (this.probe && active) {
      if (origin !== active.origin) return
      if (stored || response.fromServiceWorker || !id || id !== active.connectionId)
        this.probe.conflict(response,stored)
      return
    }
    if (this.provisional || this.snapshot.main) return
    const previous = this.connections.get(origin)
    if (previous === undefined && this.connections.size >= limit) return
    // Bound pre-response comparisons. Keep at most one set of attributes
    // per origin. Once evidence is missing or inconsistent, never upgrade it.
    const details = response.securityDetails
    const comparable = id > 0 && !stored && !response.fromServiceWorker && response.securityState === 'secure' &&
      details && details.sanList?.length > 0 && details.sanList.length <= 128
    if (!previous) {
      this.connections.set(origin,{id:id > 0 ? id : 0,
        leaf:comparable && this.connections.size < 16 ? leafDetails(details) : undefined})
      return
    }
    if (previous.id !== id) previous.id = 0
    if (previous.leaf && (!comparable || !sameLeafAttributes(previous.leaf,details))) previous.leaf = undefined
  }

  response(session: string, p: Protocol.Network.ResponseReceivedEvent) {
    const id = identify(session,p.requestId)
    const req = this.pending.get(id)
    const r = p.response
    if (!req) {
      if (this.recovery && site(r.url) === (this.snapshot.main ?? this.unmatched?.item)?.origin) this.cancelRecovery()
      if (!session && p.type === 'Document') this.recover(p)
      return
    }
    if (req.loader !== p.loaderId || req.origin !== site(r.url)) {
      if (this.recovery && site(r.url) === (this.snapshot.main ?? this.unmatched?.item)?.origin) this.cancelRecovery()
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
    const matchable = req.topFrame && item.context.evidence === 'network' && req.url === r.url &&
      !!r.responseTime && req.origin.startsWith('https://') && this.timers.size < limit
    const waitForWeb = this.securityInfo && matchable
    if (this.recovery?.ready && matchable && req.role === 'resource' && !req.ambiguous && req.step === 0 &&
        p.type !== 'Document' && p.frameId === this.root && req.loader === this.loader && r.connectionReused)
      this.supplement(id,item)
    if (req.main) {
      this.restoreWorker?.()
      this.clearMatch()
      this.mainFrame = p.frameId
      this.provisional = item
      if (this.confirmed) this.snapshot.main = item
      // CDP-only builds have no webRequest listener. Apply the same request
      // identity checks immediately, then wait only for the two CDP reads.
      this.capture(item,r,waitForWeb ? 'web' :
        matchable && !req.ambiguous && req.step >= 0 ? 'cdp' : 'ambiguous')
      this.update()
    }
    if (waitForWeb) {
      // Allow either API to arrive first, then discard the matching key.
      const time = r.responseTime!, status = r.status
      const timer = setTimeout(() => {
        this.timers.delete(timer)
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
    if (!frameId || !loaderId || !origin ||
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
    this.mainRequest = identify('',p.requestId)
    this.remember(frameId,loaderId,r.url,item)
    // Reattachment can miss both start events. A known top frame may start
    // the first lookup, but only an exact frame/loader/URL commit can publish it.
    if (this.root === frameId && !this.confirmed && r.status !== 204 && r.status !== 205) {
      if (!this.loader) this.loader = loaderId
      this.connection(origin,r)
      this.capture(item,r,'cdp')
    }
  }

  private capture(item: Observation, r: Protocol.Network.Response, mode: 'web'|'cdp'|'ambiguous') {
    this.cancelRecovery()
    this.probe?.cancel()
    this.probe = undefined
    const read = this.readCertificates
    const prior = this.connections.get(item.origin)
    this.connections.clear()
    const favicon = this.favicon
    if (favicon && favicon.origin !== item.origin) favicon.release()
    if (!read || item.context.evidence !== 'network' || !item.origin.startsWith('https://') || !r.securityDetails) {
      favicon?.release()
      return
    }
    const identity = peer(r)
    const comparable = !this.confirmed && !this.accessChanged && identity && prior?.id === identity.id &&
      prior.leaf && sameLeafAttributes(identity.leaf,prior.leaf)
    if (item.responseOnly && comparable) {
      this.recovery = {peer:identity,timer:setTimeout(()=>this.cancelRecovery(),10000)}
    }
    this.probe = new ChainProbe(() => read(item.origin),leafDetails(r.securityDetails),
      this.confirmed, (chain,bothEmpty) => {
        item.candidate = chain
        assess(item)
        const axis = item.axes.chain
        if (this.recovery && bothEmpty && item === this.snapshot.main) {
          const previous = item.reused && this.previousEstimate?.consume(item.origin,this.recovery.peer,item.at)
          if (previous) {
            item.axes.chain = previous
            item.recovery = 'previous'
            item.candidate = undefined
            this.cancelRecovery()
          } else this.recovery.ready = true
        } else this.cancelRecovery()
        this.previousEstimate?.clear()
        this.previousEstimate = undefined
        if (comparable && !this.accessChanged && !item.responseOnly && item === this.snapshot.main &&
            axis.estimated && axis.status === 'classical' && chain.certs[0]?.key.status === 'classical' &&
            !chain.certs[0].mtc && (axis.reason === 'partialLeaf' || axis.reason === 'estimatedPath')) {
          this.recent = new RecentEstimate(item.origin,identity,item.at,axis)
        }
        this.probe = undefined
        this.connections.clear()
        this.update()
      },() => favicon?.release())
    if (!prior?.id) this.probe.compare(prior?.leaf)
    if (mode !== 'web') this.probe.matched(item.chain,mode === 'cdp' && item.context.secure)
  }

  cancelRecovery() {
    clearTimeout(this.recovery?.timer)
    this.recovery?.probe?.cancel()
    this.recovery = undefined
  }

  // A response-only main load may be absent from the renderer's resource
  // index. Try once when this document itself uses that connection again.
  private supplement(id:string, resource:Observation) {
    const state = this.recovery
    const main = this.snapshot.main
    const read = this.readCertificates
    if (!state?.ready || state.request || !main || !read || resource.origin !== main.origin ||
        resource.at < main.at || main.axes.chain.status !== 'unknown') return
    state.request = id
    state.probe = new ChainProbe(()=>read(main.origin),state.peer.leaf,false,chain=>{
      if (state !== this.recovery || main !== this.snapshot.main) return
      this.cancelRecovery()
      const axis = chainAxis(main.chain,chain)
      if (!axis.estimated || axis.status !== 'classical' || chain.certs[0]?.mtc) return
      main.candidate = chain
      main.axes.chain = axis
      main.recovery = 'resource'
      this.update()
    },()=>{})
    state.probe.matched(main.chain,true)
  }

  resourceDone(id:string, success:boolean) {
    if (this.recovery?.request !== id) return
    if (success) this.recovery.probe?.commit()
    else this.cancelRecovery()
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
