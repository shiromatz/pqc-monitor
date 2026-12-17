import { candidateChain, noChain, type Chain, type LeafDetails } from './certificates.ts'
import type { Protocol } from 'devtools-protocol'

export type ReadCertificates = (origin: string) => Promise<string[]>

export function sameLeafAttributes(a:LeafDetails, b:LeafDetails) {
  return !!a.sanList?.length && !!a.serverSignatureAlgorithm && a.subjectName === b.subjectName &&
    a.issuer === b.issuer && a.validFrom === b.validFrom && a.validTo === b.validTo &&
    a.serverSignatureAlgorithm === b.serverSignatureAlgorithm && a.sanList.length === b.sanList?.length &&
    JSON.stringify([...a.sanList].sort()) === JSON.stringify([...b.sanList].sort())
}

// CDP returns canonical base64 DER, in path order. Keep both short-lived
// results private, including when the second command finishes first.
export class ChainProbe {
  private read: () => Promise<string[]>
  private details: LeafDetails
  private publish: (chain?: Chain) => void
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

  constructor(read: () => Promise<string[]>, details: LeafDetails, late: boolean, publish: (chain?: Chain) => void,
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
      if (data.length <= 12 && data.every(v => v.length > 0 && v.length <= 180000)) values = data
    } catch { /* A failed lookup can never be upgraded by a later one. */ }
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
    if (!first.length && !second.length) return this.publish(noChain(this.reason ?? (expired ? 'readTimeout' : 'noCapture')))
    if (expired || !first.length || !second.length) this.reason ??= 'incompleteChain'
    else if (first.length !== second.length || first.some((v,i) => v !== second[i])) this.reason ??= 'chainChanged'
    void candidateChain(first.length ? first : second,this.details,this.web ?? noChain(),this.reason,this.overlap)
      .then(c => { if (!this.cancelled) this.publish(c) })
  }
}
