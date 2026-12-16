import { noChain } from './certificates.ts'
import type { Observation } from './page.ts'

// Allowlist only the main assessment. Do not copy the observation, either
// certificate set, the connection ID, the origin or other traffic into storage.
export function summarize(documentId:string, main:Observation) {
  const {at,axes,context,auth,overall,protocol,transport,keyExchange,mac,reused,responseOnly,missingTls} = main
  return {documentId,at,axes,context,auth,overall,protocol,transport,keyExchange,mac,reused,responseOnly,
    missingTls,reason:main.chain.reason}
}

export type Summary = ReturnType<typeof summarize>

export function fromSummary(saved:Summary, origin:string):Observation {
  const {documentId,reason,...assessment} = saved
  return {...assessment,role:'main',origin,chain:noChain(reason)}
}
