import { candidateChain, noChain, type Chain, type LeafDetails } from './certificates.ts'
import type { Protocol } from 'devtools-protocol'
import type { Axis } from './assessment.ts'

export type ReadCertificates = (origin: string) => Promise<string[]>

export function sameLeafAttributes(a:LeafDetails, b:LeafDetails) {
  return !!a.sanList?.length && !!a.serverSignatureAlgorithm && a.subjectName === b.subjectName &&
    a.issuer === b.issuer && a.validFrom === b.validFrom && a.validTo === b.validTo &&
    a.serverSignatureAlgorithm === b.serverSignatureAlgorithm && a.sanList.length === b.sanList?.length &&
    JSON.stringify([...a.sanList].sort()) === JSON.stringify([...b.sanList].sort())
}

// Connection IDs alone cannot distinguish origins on a coalesced socket.
// Keep a bounded identity, never the response or its headers.
export function peer(r:Protocol.Network.Response, cached = false) {
  const t = r.securityDetails
  if (cached || r.fromDiskCache || r.fromPrefetchCache || r.fromServiceWorker || r.serviceWorkerResponseSource ||
      r.serviceWorkerRouterInfo || r.status <= 0 || r.status === 304 || r.securityState !== 'secure' ||
      !Number.isSafeInteger(r.connectionId) || r.connectionId <= 0 || !r.responseTime ||
      !t?.protocol || !t.cipher || !t.serverSignatureAlgorithm || !t.sanList?.length || t.sanList.length > 128 ||
      !t.issuer || !t.subjectName || !t.validFrom || !t.validTo) return
  const {subjectName,issuer,validFrom,validTo,serverSignatureAlgorithm,sanList} = t
  return {id:r.connectionId,protocol:t.protocol,cipher:t.cipher,group:t.keyExchangeGroup,exchange:t.keyExchange,
    leaf:{subjectName,issuer,validFrom,validTo,serverSignatureAlgorithm,sanList}}
}
export type Peer = NonNullable<ReturnType<typeof peer>>
export function samePeer(a:Peer, b?:Peer) {
  return !!b && a.id === b.id && a.protocol === b.protocol && a.cipher === b.cipher &&
    a.group === b.group && a.exchange === b.exchange && sameLeafAttributes(a.leaf,b.leaf)
}

// A one-use handoff between debugger sessions in a single tab. The expiry
// travels with it, so a slow reattachment cannot extend the observation.
export class RecentEstimate {
  private value?: {origin:string; peer:Peer; at:number; axis:Axis}
  private timer:ReturnType<typeof setTimeout>

  constructor(origin:string, peer:Peer, at:number, axis:Axis) {
    this.value = {origin,peer,at,axis:{...axis}}
    this.timer = setTimeout(()=>this.clear(),30000)
  }

  clear() {
    clearTimeout(this.timer)
    this.value = undefined
  }

  consume(origin:string, current:Peer, at:number) {
    const prior = this.value
    this.clear()
    if (prior && prior.origin === origin && prior.at <= at && Date.now()-prior.at < 30000 &&
        samePeer(prior.peer,current)) return prior.axis
  }
}

// CDP returns canonical base64 DER, in path order. Keep both short-lived
// results private, including when the second command finishes first.
export class ChainProbe {
  private read: () => Promise<string[]>
  private details: LeafDetails
  private publish: (chain: Chain, bothEmpty?:boolean) => void
  private failed = false
  private captured: () => void
  private response?: string[]
  private navigation?: string[]
  private committed: boolean
  private web?: Chain
  private reason?: string
  private overlap?: 'parallelLeaf' | 'cachedLeaf'
  private closed = false
  private cancelled = false
  private timeout: ReturnType<typeof setTimeout>

  constructor(read: () => Promise<string[]>, details: LeafDetails, late: boolean, publish: (chain: Chain, bothEmpty?:boolean) => void,
      captured: () => void) {
    this.read = read
    this.captured = captured
    this.details = details
    this.publish = publish
    this.committed = late
    if (late) {
      this.navigation = []
      this.reason = 'lateCapture'
    }
    this.timeout = setTimeout(() => this.finish(true),3000)
    void this.capture('response')
  }

  commit() {
    if (this.closed || this.committed) return
    this.committed = true
    void this.capture('navigation')
  }

  conflict(other?: Protocol.Network.Response, cached = false) {
    const usable = other && !other.fromServiceWorker && other.securityState === 'secure' &&
      (cached || other.connectionId > 0)
    this.compare(usable ? other.securityDetails : undefined,cached)
  }

  compare(other?:LeafDetails, cached = false) {
    if (this.closed || (this.response && this.navigation)) return
    // Never use a subresource to supply missing TLS details. It can only
    // restrict the two matching captures to a server-key-only estimate.
    if (!other || !sameLeafAttributes(this.details,other)) {
      this.reason ??= 'connectionConflict'
      return
    }
    if (!cached || !this.overlap) this.overlap = cached ? 'cachedLeaf' : 'parallelLeaf'
  }

  matched(chain: Chain, secure: boolean) {
    if (!secure || chain.reason === 'ambiguous') this.reason ??= 'ambiguous'
    this.web = chain
    this.finish()
  }

  cancel() {
    clearTimeout(this.timeout)
    this.cancelled = this.closed = true
    this.response = this.navigation = undefined
  }

  private async capture(phase: 'response' | 'navigation') {
    let values: string[] = []
    try {
      const data = await this.read()
      if (data.length <= 12 && data.every(v => typeof v === 'string' && v.length > 0 && v.length <= 180000)) values = data
      else this.failed = true
    } catch { this.failed = true }
    if (this.closed) return
    this[phase] = values
    // Do not hold the favicon while waiting for webRequest or parsing DER.
    if (this.response && this.navigation) this.captured()
    this.finish()
  }

  private finish(expired = false) {
    if (this.closed || (!expired && (!this.response || !this.navigation || !this.web))) return
    this.closed = true
    clearTimeout(this.timeout)
    if (expired && (!this.response || !this.navigation)) this.captured()
    const first = this.response ?? []
    const second = this.navigation ?? []
    this.response = this.navigation = undefined
    if (!first.length && !second.length) return this.publish(noChain(this.reason ?? (expired ? 'readTimeout' : 'noCapture')),
      !expired && !this.failed && !this.reason && !this.overlap)
    if (expired || !first.length || !second.length) this.reason ??= 'incompleteChain'
    else if (first.length !== second.length || first.some((v,i) => v !== second[i])) this.reason ??= 'chainChanged'
    void candidateChain(first.length ? first : second,this.details,this.web ?? noChain(),this.reason,this.overlap)
      .then(c => { if (!this.cancelled) this.publish(c) })
  }
}
