import { fromWeb, noChain, type Chain } from './certificates.ts'

export interface RequestKey {
  url: string
  start: number
  step: number
  main: boolean
  ambiguous?: boolean
}
interface WebEntry extends RequestKey {
  documentId?: string
  headersAt?: number
  status?: number
  info?: { chain: Chain; state: string }
}
export const lifetime = 30_000
export const limit = 256
const tolerance = 150
function sameRequest(w:WebEntry, key:RequestKey) {
  return w.main === key.main && w.url === key.url && w.step === key.step &&
    Math.abs(w.start - key.start) <= tolerance
}

// One instance per tab & navigation. IDs are only compared within their own API.
export class Collector {
  entries = new Map<string, WebEntry>()
  overflow = false

  begin(id: string, url: string, start: number, main: boolean, documentId?: string) {
    const previous = this.entries.get(id)
    if (!previous && this.entries.size >= limit) { this.overflow = true; return }
    const step = (previous?.step ?? -1) + 1
    const item: WebEntry = {url, start, step, main, documentId}
    for (const other of this.entries.values()) {
      if (other !== previous && other.url === url && other.main === main && (!other.headersAt || other.headersAt >= start - tolerance))
        item.ambiguous = other.ambiguous = true
    }
    this.entries.set(id, item)
  }

  headers(id: string, url: string, time: number, status: number, info?: chrome.webRequest.SecurityInfo) {
    const item = this.entries.get(id)
    if (!item || item.url !== url || time < item.start) return
    if (item.headersAt) item.ambiguous = true
    item.headersAt = time
    item.status = status
    if (info) item.info = {chain:fromWeb(info), state:info.state}
  }

  match(key: RequestKey, time: number, status: number, doc?: string) {
    const missing = (reason: string) => ({chain:noChain(reason), state:''})
    if (this.overflow || key.ambiguous) return missing('ambiguous')
    const candidates = [...this.entries].filter(([,w]) => sameRequest(w,key))
    if (candidates.length !== 1) return missing(candidates.length ? 'ambiguous' : 'noInfo')
    const [id, w] = candidates[0]
    if (w.ambiguous || (!w.main && (!doc || doc !== w.documentId))) return missing('ambiguous')
    this.entries.delete(id)
    if (!w.info) return missing('noInfo')
    if (w.status !== status || !w.headersAt || Math.abs(w.headersAt-time) > tolerance)
      return missing('ambiguous')
    return w.info
  }

  expire(now: number, main?:RequestKey) {
    for (const [id,w] of this.entries) {
      // Keep the optional webRequest match for a slow main document. After
      // headers arrive the comparison still has its normal short deadline.
      if (w.main && (w.headersAt ? now - w.headersAt <= 3000 :
          main && !w.ambiguous && sameRequest(w,main))) continue
      if (now - w.start > lifetime || (w.headersAt && now - w.headersAt > 3000)) this.entries.delete(id)
    }
  }
}
