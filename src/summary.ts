import { noChain } from './certificates.ts'
import type { Observation } from './page.ts'

// Allowlist only the main assessment. Do not copy the observation, either
// certificate set, the connection ID, the origin or other traffic into storage.
export function summarize(documentId:string, main:Observation) {
  const {at,axes,context,auth,overall,protocol,transport,keyExchange,mac,reused,responseOnly,missingTls} = main
  return {documentId,at,axes,context,auth,overall,protocol,transport,keyExchange,mac,reused,responseOnly,
    missingTls,recovery:main.recovery,reason:main.chain.reason}
}

export type Summary = ReturnType<typeof summarize>

// This bounded history belongs to one tab, independent of debugger lifetime.
export class DocumentHistory {
  private entries = new Map<string,Summary>()
  private changed?: (summaries:Summary[])=>void

  constructor(saved:Summary[] = [], changed?:(summaries:Summary[])=>void) {
    this.changed = changed
    for (const item of saved.slice(-3)) this.entries.set(item.documentId,item)
  }

  remember(documentId:string, main:Observation) {
    if (main.context.evidence !== 'network') return
    this.entries.delete(documentId)
    this.entries.set(documentId,summarize(documentId,main))
    if (this.entries.size > 3) this.entries.delete(this.entries.keys().next().value!)
    this.changed?.([...this.entries.values()])
  }

  take(documentId:string) {
    const entry = this.entries.get(documentId)
    if (this.entries.delete(documentId)) this.changed?.([...this.entries.values()])
    return entry
  }
}

export function fromSummary(saved:Summary, origin:string):Observation {
  const {documentId,reason,...assessment} = saved
  return {...assessment,role:'main',origin,chain:noChain(reason)}
}
