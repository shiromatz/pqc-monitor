import { certificateFingerprint, mtcSignerIds } from './certificates.ts'
import type { Observation } from './page.ts'

// The optional import runs only in the extension's local report page.
// No URLs, certificates, or raw event parameters leave this module.
export interface Target {
  origin: string
  at: number
  connectionId: number
  fingerprint: string
}

export function mtcTarget(item?: Observation): Target | undefined {
  if (item?.role !== 'main' || item.context.evidence !== 'network' || !item.context.secure ||
      item.context.broken || !item.connectionId || !item.origin.startsWith('https://')) return
  const response = item.chain.certs[0]
  if (response && !response.mtc && response.key.reason !== 'noDer') return
  const leaf = response?.mtc ? response : item.candidate?.certs[0]
  if (!leaf?.mtc || leaf.mtc.format === 'unrecognized') return
  const fingerprint = leaf.fingerprint?.replaceAll(':','').toLowerCase()
  if (!fingerprint || !/^[0-9a-f]{64}$/.test(fingerprint)) return
  if (response && response.fingerprint?.replaceAll(':','').toLowerCase() !== fingerprint) return
  return {origin:item.origin, at:item.at, connectionId:item.connectionId, fingerprint}
}

export const maxLogBytes = 32 * 1024 * 1024
type Signer = {id: string; status: 'mirrorAccepted' | 'sameOperator' | 'mirrorOther' | 'mirrorUnchecked'}
export type Report = {error:'logInvalid' | 'logMismatch' | 'logNoPolicy'} |
  {decision:'mirrorSatisfied' | 'mirrorBypassed' | 'privateAnchor'; caVerified:boolean; caId:string; signers:Signer[]}

type Params = Record<string,unknown>
interface Event {
  type: number
  time: string
  phase: number
  source: {id:number;type:number}
  params?: Params
}
type Codes = Record<string,number>
interface Log {
  constants: {timeTickOffset:number|string; logEventTypes:Codes; logSourceType:Codes}
  events: Event[]
}

function unique<T>(list:T[]) {
  return list.length === 1 ? list[0] : undefined
}

function leafPem(params?: Params) {
  const certs = params?.certificates
  if (!Array.isArray(certs) || typeof certs[0] !== 'string' || certs[0].length > 190000) return
  return /^-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\r\n]+)-----END CERTIFICATE-----\s*$/
    .exec(certs[0])?.[1].replace(/[\r\n]/g,'')
}

function policyResult(params: Params, caVerified: boolean, {caId,entries}: NonNullable<ReturnType<typeof mtcSignerIds>>): Report {
  const missing = {error:'logNoPolicy'} as const
  if (params.is_valid !== true || (caVerified && !entries.has(caId))) return missing
  if (params.reason === 'locally trusted anchor')
    return {decision:'privateAnchor',caVerified,caId,signers:[]}
  if (!Array.isArray(params.verified_cosigners) || params.verified_cosigners.length > 128) return missing
  const signers: Signer[] = []
  for (const value of params.verified_cosigners) {
    const id = value?.id
    if (!entries.has(id) || id === caId || signers.some(s => s.id === id)) return missing
    const status = value.status === 'satisfies policy' ? 'mirrorAccepted'
      : value.status === 'same operator as CA' ? 'sameOperator'
      : value.status === 'mirror data missing' || value.status === 'mirror not usable at cert time' ? 'mirrorOther'
      : value.status === undefined ? 'mirrorUnchecked' : undefined
    if (!status) return missing
    signers.push({id,status})
  }
  // A true is_valid can also indicate a bypass on stale signer data.
  if (params.reason === 'mirror policy satisfied' && signers.filter(s => s.status === 'mirrorAccepted').length === 1)
    return {decision:'mirrorSatisfied',caVerified,caId,signers}
  if ((params.reason === 'kill switch' || params.reason === 'old SignerSet') &&
      signers.every(s => s.status === 'mirrorUnchecked')) return {decision:'mirrorBypassed',caVerified,caId,signers}
  return missing
}

// Follow the NetLog dependency graph. Matching a host or a repeated leaf
// alone would mix connections, retries, and alternate verification attempts.
export async function readMtcLog(json: string, target: Target): Promise<Report> {
  const invalid = {error:'logInvalid'} as const
  const mismatch = {error:'logMismatch'} as const
  const missing = {error:'logNoPolicy'} as const
  try {
    if (json.length > maxLogBytes) return invalid
    const {constants,events}: Log = JSON.parse(json)
    const {logEventTypes:e,logSourceType:s} = constants
    const offset = Number(constants.timeTickOffset)
    if (!e || !s || !Number.isSafeInteger(offset) || !Array.isArray(events)) return invalid
    const graph = new Map<number,Event[]>()
    for (const event of events) {
      const id = event.source.id
      if (!Number.isSafeInteger(id) || !Number.isInteger(event.type) || !Number.isInteger(event.source.type))
        return invalid
      const group = graph.get(id)
      if (group) group.push(event)
      else graph.set(id,[event])
    }
    const select = (group:Event[], type:number, phase = 0) =>
      unique(group.filter(v => v.type === type && v.phase === phase))
    const linked = (group:Event[], type:number, sourceType:number) => {
      const dep = select(group,type)?.params?.source_dependency as Event['source'] | undefined
      if (!dep || dep.type !== sourceType) return
      const result = graph.get(dep.id)
      return result?.every(v => v.source.type === sourceType) ? result : undefined
    }
    const socket = graph.get(target.connectionId)
    if (!socket?.every(v => v.source.type === s.SOCKET)) return mismatch
    const requests = [...graph.values()].filter(group => {
      if (!group.every(v => v.source.type === s.URL_REQUEST)) return false
      const req = select(group,e.URL_REQUEST_START_JOB,1)?.params
      const headers = select(group,e.HTTP_TRANSACTION_READ_RESPONSE_HEADERS)
      if (!headers || req?.request_type !== 'main frame' || typeof req.url !== 'string' ||
          !(Math.abs(offset + Number(headers.time) - target.at) <= 150)) return false
      const stream = linked(group,e.HTTP_STREAM_REQUEST_BOUND_TO_JOB,s.HTTP_STREAM_JOB)
      return stream && linked(stream,e.SOCKET_POOL_BOUND_TO_SOCKET,s.SOCKET) === socket &&
        new URL(req.url).origin === target.origin
    })
    if (!unique(requests)) return mismatch
    const job = linked(socket,e.CERT_VERIFIER_REQUEST_BOUND_TO_JOB,s.CERT_VERIFIER_JOB)
    const task = job && linked(job,e.CERT_VERIFIER_TASK_BOUND,s.CERT_VERIFIER_TASK)
    if (!job || !task) return missing
    const start = select(task,e.CERT_VERIFY_PROC,1)?.params
    const end = select(task,e.CERT_VERIFY_PROC,2)?.params
    const path = select(task,e.CERT_VERIFY_PROC_PATH_BUILT,2)?.params
    const policy = select(task,e.CERT_MTC_COSIGNER_POLICY_CHECKED)?.params
    if (!policy || !start || !end || end.cert_status !== 0 || end.net_error ||
        !path || path.is_valid !== true) return missing
    const leaf = leafPem(start)
    if (start.host !== new URL(target.origin).hostname || !leaf ||
        leaf !== leafPem(select(socket,e.SSL_CERTIFICATES_RECEIVED)?.params) ||
        leaf !== leafPem(path) || leaf !== leafPem(end.verified_cert as Params) ||
        await certificateFingerprint(leaf) !== target.fingerprint) return mismatch
    const caVerified = task.some(v => v.type === e.CERT_VERIFY_PROC_PATH_BUILDER_DEBUG &&
      v.params?.debug === 'VerifyMTC: CA signature valid')
    const ids = mtcSignerIds(leaf)
    return ids ? policyResult(policy,caVerified,ids) : mismatch
  } catch { return invalid }
}
