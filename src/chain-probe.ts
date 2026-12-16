import { candidateChain, noChain, type Chain, type LeafDetails } from './certificates.ts'

export type ReadCertificates = (origin: string) => Promise<string[]>

// CDP returns canonical base64 DER, in path order. Keep both short-lived
// results private, including when the second command finishes first.
export class ChainProbe {
  private read: () => Promise<string[]>
  private details: LeafDetails
  private publish: (chain?: Chain) => void
  private response?: string[]
  private navigation?: string[]
  private committed: boolean
  private web?: Chain
  private reason?: string
  private closed = false
  private cancelled = false
  private timeout: ReturnType<typeof setTimeout>

  constructor(read: () => Promise<string[]>, details: LeafDetails, late: boolean, publish: (chain?: Chain) => void) {
    this.read = read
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

  conflict() {
    if (!this.response || !this.navigation) this.reason ??= 'connectionConflict'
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
    this.finish()
  }

  private finish(expired = false) {
    if (this.closed || (!expired && (!this.response || !this.navigation || !this.web))) return
    this.closed = true
    clearTimeout(this.timeout)
    const first = this.response ?? []
    const second = this.navigation ?? []
    this.response = this.navigation = undefined
    if (!first.length && !second.length) return this.publish()
    if (expired || !first.length || !second.length) this.reason ??= 'incompleteChain'
    else if (first.length !== second.length || first.some((v,i) => v !== second[i])) this.reason ??= 'chainChanged'
    void candidateChain(first.length ? first : second,this.details,this.web ?? noChain(),this.reason)
      .then(c => { if (!this.cancelled) this.publish(c) })
  }
}
