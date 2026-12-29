import { AsnParser, AsnSerializer } from '@peculiar/asn1-schema'
import { BasicConstraints, Certificate, AlgorithmIdentifier, SubjectAlternativeName, id_ce_basicConstraints } from '@peculiar/asn1-x509'
import type { Protocol } from 'devtools-protocol'
import { RsaSaPssParams, id_RSASSA_PSS, id_mgf1 } from '@peculiar/asn1-rsa'
import { absent, pqByOid, signingKey, type Axis, type SigningKey } from './assessment.ts'
import { inspectMtc, mtcIssuerId, type Mtc } from './mtc.ts'
import { verifyMtc, type Signers } from './mtc-verify.ts'

interface CertificateAlgorithm extends Axis { keyType?: SigningKey }
export interface Cert {
  role: 'leaf' | 'intermediate' | 'anchor' | 'unspecified'
  key: CertificateAlgorithm
  signature: CertificateAlgorithm
  mtc?: Mtc
  fingerprint?: string
}

type Overlap = 'parallelLeaf' | 'cachedLeaf'
type PathStatus = 'classical' | 'pqc' | 'unknown'
type NoEstimate = {estimate?:never; eligible?:never; leafEstimate?:never}
type Unmatched = NoEstimate & {match?:never; reason?:string}
type Reference = {source:'reference'; scope:'partial' | 'leafOnly'; certs:Cert[]}
type Matched = Reference & {match:'attributes' | 'fingerprint'}

// A match can identify just the leaf. A rejected path keeps its classification
// for diagnostics, but only an eligible path may supply a cell result.
type LeafEstimate = Matched & {
  scope:'leafOnly'; leafEstimate:'partialLeaf' | Overlap; estimate?:never; eligible?:never; reason?:never
}
type PathEstimate = Matched & {estimate:PathStatus; leafEstimate?:never} & (
  | {eligible:true; reason?:never}
  | {eligible:false; reason:string}
)
type Candidate = Readonly<
  | (Reference & Unmatched)
  | (Matched & NoEstimate & {reason?:never})
  | LeafEstimate
  | PathEstimate
>
export type Chain = Candidate
  | Readonly<{source:'none'; scope:'unavailable'; certs:Cert[]; reason:string} & Unmatched>
  | Readonly<{source:'web'; scope:'verified' | 'partial' | 'leafOnly'; certs:Cert[]} & Unmatched>
export function noChain(reason = 'noInfo'): Chain {
  return { source: 'none', scope: 'unavailable', certs: [], reason }
}

const ed = [['1.3.101.112', 'ed25519', 'Ed25519'], ['1.3.101.113', 'ed448', 'Ed448']] as const
function classical(entries: readonly (readonly [string, SigningKey, string])[]) {
  return new Map(entries.map(([oid,keyType,name]) => [oid,{keyType,name}]))
}
const keys = classical([...ed, ['1.2.840.113549.1.1.1', 'rsa', 'RSA'], ['1.2.840.10045.2.1', 'ec', 'EC']])
const signatures = classical([...ed,
  ['1.2.840.113549.1.1.5', 'rsa', 'RSA SHA-1'], ['1.2.840.113549.1.1.11', 'rsa', 'RSA SHA-256'],
  ['1.2.840.113549.1.1.12', 'rsa', 'RSA SHA-384'], ['1.2.840.113549.1.1.13', 'rsa', 'RSA SHA-512'],
  ['1.2.840.10045.4.1', 'ec', 'ECDSA SHA-1'], ['1.2.840.10045.4.3.2', 'ec', 'ECDSA SHA-256'],
  ['1.2.840.10045.4.3.3', 'ec', 'ECDSA SHA-384'], ['1.2.840.10045.4.3.4', 'ec', 'ECDSA SHA-512']
])
const hashes = new Map([['1.3.14.3.2.26','SHA-1'], ['2.16.840.1.101.3.4.2.1','SHA-256'],
  ['2.16.840.1.101.3.4.2.2','SHA-384'], ['2.16.840.1.101.3.4.2.3','SHA-512']])

function pss(params: AlgorithmIdentifier['parameters'], key: boolean): string | undefined {
  if (key && params === undefined) return 'RSA-PSS'
  if (!params) return
  const p = AsnParser.parse(params, RsaSaPssParams)
  const mgf = p.maskGenAlgorithm
  if (mgf.algorithm !== id_mgf1 || !mgf.parameters || p.saltLength < 0 || p.trailerField !== 1) return
  const digest = hashes.get(p.hashAlgorithm.algorithm)
  const mask = hashes.get(AsnParser.parse(mgf.parameters, AlgorithmIdentifier).algorithm)
  if (digest && mask) return `RSA-PSS ${digest} · MGF1 ${mask} · salt ${p.saltLength}`
}
export function algorithm(id: AlgorithmIdentifier, key: boolean): CertificateAlgorithm {
  const oid = id.algorithm
  try {
    const scheme = pqByOid.get(oid)
    if (scheme) return id.parameters === undefined
      ? {status:'pqc', keyType:scheme.keyType, name:scheme.name, reason:'pqAlgorithm'} : absent(oid, 'badParams')
    if (ed.some(([o]) => o === oid) && id.parameters !== undefined) return absent(oid, 'badParams')
    if (oid === id_RSASSA_PSS) {
      const name = pss(id.parameters,key)
      return name ? {status:'classical', keyType:'rsa', name, reason:'classical'} : absent(oid,'badParams')
    }
    const entry = (key ? keys : signatures).get(oid)
    return entry ? {status:'classical', ...entry, reason:'classical'} : absent(oid,'unlisted')
  } catch { return absent(oid, 'badParams') }
}

function inspectDer(der: ArrayBuffer | undefined, role: Cert['role'], fingerprint?: string):
    { summary: Cert; tbs?: Certificate['tbsCertificate'] } {
  try {
    if (!der || der.byteLength > 131072) throw Error()
    const cert = AsnParser.parse(der, Certificate)
    const tbs = cert.tbsCertificate
    const key = algorithm(tbs.subjectPublicKeyInfo.algorithm, true)
    const mtc = inspectMtc(cert,der)
    if (mtc) {
      const signature = mtc.format === 'unrecognized'
        ? absent(undefined,'mtcMalformed') : absent('id-alg-mtcProof','mtcUnverified')
      return { tbs, summary:{role,fingerprint,key,signature,mtc} }
    }
    const signature = tbs.signature.isEqual(cert.signatureAlgorithm)
      ? algorithm(cert.signatureAlgorithm, false) : absent(undefined, 'badParams')
    return { tbs, summary:{role,fingerprint,key,signature} }
  } catch {
    const error = absent(undefined, der ? 'invalidDer' : 'noDer')
    return { summary:{role,fingerprint,key:error,signature:error} }
  }
}

export function parseDer(der: ArrayBuffer | undefined, role: Cert['role'], fingerprint?: string): Cert {
  return inspectDer(der,role,fingerprint).summary
}

export function fromWeb(info: chrome.webRequest.SecurityInfo): Chain {
  const certs = info.certificates.slice(0, 12).map((c, i) =>
    parseDer(c.rawDER, i === 0 ? 'leaf' : 'unspecified', c.fingerprint?.sha256))
  if (!certs.length) return noChain('noDer')
  return { source: 'web', scope: certs.length === 1 ? 'leafOnly' : 'partial', certs }
}

function decode(data: string) {
  if (data.length > 180000) throw Error()
  return Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer
}

export async function certificateFingerprint(encoded: string) {
  const hash = await crypto.subtle.digest('SHA-256',decode(encoded))
  return Array.from(new Uint8Array(hash),n => n.toString(16).padStart(2,'0')).join('')
}

// Only the report needs the IDs. Do not retain these with ordinary observations.
export function mtcSignerIds(encoded: string) {
  const der = decode(encoded)
  const cert = AsnParser.parse(der,Certificate)
  const entries = new Set<string>()
  const proof = inspectMtc(cert,der,entries)
  const caId = mtcIssuerId(cert)
  if (proof && proof.format !== 'unrecognized' && caId) return {caId,entries}
}

function readReference(encoded: string[]) {
  return encoded.slice(0, 12).map(data => {
    try { return inspectDer(decode(data), 'unspecified') }
    catch { return inspectDer(undefined, 'unspecified') }
  })
}

export type LeafDetails = Pick<Protocol.Network.SecurityDetails,
  'subjectName' | 'issuer' | 'validFrom' | 'validTo' | 'sanList' | 'serverSignatureAlgorithm'>

function matchesLeaf(tbs: Certificate['tbsCertificate'], details: LeafDetails, allowEmptyIssuer: boolean) {
  const cn = (name: typeof tbs.subject) => name.flat().find(a => a.type === '2.5.4.3')?.value.toString() ?? ''
  const ext = tbs.extensions?.find(e => e.extnID === '2.5.29.17')
  const names = ext ? AsnParser.parse(ext.extnValue.buffer,SubjectAlternativeName)
    .map(n => n.dNSName ?? n.iPAddress).filter(Boolean).sort() : []
  const expected = [...details.sanList].sort()
  return (!!details.issuer || allowEmptyIssuer) && !!(details.subjectName || expected.length)
    && cn(tbs.subject) === details.subjectName && cn(tbs.issuer) === details.issuer
    && tbs.validity.notBefore.getTime().getTime() === details.validFrom * 1000
    && tbs.validity.notAfter.getTime().getTime() === details.validTo * 1000
    && names.length === expected.length && names.every((n,i) => n === expected[i])
}

// A conservative check for gaps in a candidate path. Name continuity alone
// cannot establish trust, verify a signature or identify a cross-signed path.
function sameName(a: Certificate['tbsCertificate']['issuer'], b: Certificate['tbsCertificate']['subject']) {
  if (!a.length || !b.length) return false
  const left = new Uint8Array(AsnSerializer.serialize(a))
  const right = new Uint8Array(AsnSerializer.serialize(b))
  return left.length === right.length && left.every((v,i) => v === right[i])
}
function orderedNames(parsed: ReturnType<typeof readReference>) {
  for (let i = 1; i < parsed.length; i++) {
    const prev = parsed[i-1].tbs, next = parsed[i].tbs
    if (!prev || !next || !sameName(prev.issuer,next.subject)) return false
  }
  return true
}

function fitsKey(key: CertificateAlgorithm, expected?: SigningKey) {
  return expected !== undefined && key.keyType === expected
}

// Validate every available issuer even when the root is absent.
function validIssuers(parsed: ReturnType<typeof readReference>) {
  return parsed.slice(1).every(({tbs,summary},i) => {
    const bc = tbs?.extensions?.find(e => e.extnID === id_ce_basicConstraints)
    if (!bc || !fitsKey(summary.key,parsed[i].summary.signature.keyType)) return false
    const constraints = AsnParser.parse(bc.extnValue.buffer,BasicConstraints)
    return constraints.cA && (constraints.pathLenConstraint === undefined || constraints.pathLenConstraint >= i)
  })
}

type AttributeIssue = 'missingNames' | 'noSignature'

function rejectCandidate(chain: Reference, reason: string): Candidate {
  return {source:'reference',scope:chain.scope,certs:chain.certs,match:undefined,reason}
}

// A well-formed proof alone does not attest the algorithms used by its cosigners.
async function mtcCandidate(chain: Matched, encodedLeaf: string, signers?: Signers): Promise<Candidate> {
  const first = chain.certs[0]
  if (!first.mtc) return chain
  if (first.key.status === 'classical') return {...chain,estimate:'classical',eligible:true}
  if (first.mtc.format !== 'current' || first.key.status !== 'pqc') return chain
  const evidence = await verifyMtc(decode(encodedLeaf),signers)
  if (!evidence) return chain
  chain.certs[0] = {...first,mtc:{...first.mtc,evidence}}
  return {...chain,estimate:'pqc',eligible:true}
}

// Even an exact leaf fingerprint cannot identify which of two cross-signed
// paths Chrome selected. Keep the path classification separate from eligibility.
function x509Candidate(chain: Matched, parsed: ReturnType<typeof readReference>,
    issue?: AttributeIssue, overlap?: Overlap): Candidate {
  const first = chain.certs[0]
  const last = parsed.at(-1)!.tbs!
  const complete = parsed.length > 1 && sameName(last.issuer,last.subject)
  const issuers = validIssuers(parsed)
  if ((overlap || !complete) && issuers && !issue && first.key.status === 'classical') {
    const leafEstimate = overlap ?? 'partialLeaf'
    return {...chain,certs:[{...first,role:'leaf'}],scope:'leafOnly',leafEstimate}
  }
  if (overlap) return rejectCandidate(chain,'connectionConflict')
  if (parsed.length < 2)
    return chain.match === 'fingerprint' ? chain : rejectCandidate(chain,'partialPath')

  let reason: string | undefined
  if (!issuers) reason = 'invalidIssuer'
  else if (!complete) reason = 'partialPath'
  else if (chain.match !== 'fingerprint') reason = issue
  const path = chain.certs.map((c,i): Cert => ({...c,
    role: i === 0 ? 'leaf' : i === parsed.length-1 ? 'anchor' : 'intermediate'}))
  const estimate = evaluatePath(path).status
  return reason ? {...chain,reason,eligible:false,estimate} : {...chain,eligible:true,estimate}
}

export async function candidateChain(encoded: string[], details: LeafDetails, web: Chain, reason?: string,
    overlap?: Overlap, signers?: Signers): Promise<Candidate> {
  const parsed = readReference(encoded)
  const chain: Reference = {source:'reference',scope:'partial',certs:parsed.map(c => c.summary)}
  const reject = (reason: string) => rejectCandidate(chain,reason)
  if (reason) return reject(reason)
  const leaf = parsed[0]?.tbs
  if (!leaf || encoded.length > 12 || new Set(encoded).size !== encoded.length ||
    (!chain.certs[0].mtc && parsed.some(c => !c.tbs))) return reject('incompleteChain')
  if (chain.certs.some(c => c.mtc?.format === 'unrecognized')) return reject('mtcMalformed')
  try {
    // Chrome can append an MTC anchor placeholder with no X.509 key or
    // signature. Only the actual leaf is needed for the NetLog comparison.
    const first = chain.certs[0]
    if (first.mtc) {
      first.fingerprint = await certificateFingerprint(encoded[0])
      if (parsed.length === 2 && !parsed[1].tbs) {
        chain.certs = [first]
        chain.scope = 'leafOnly'
      }
    }
    // MTC issuers use CA IDs. The browser may report an empty issuer name.
    const compatible = fitsKey(first.key,signingKey(details.serverSignatureAlgorithm))
    const issue = !details.sanList?.length ? 'missingNames' : !compatible ? 'noSignature' : undefined
    if (!matchesLeaf(leaf,details,!!first.mtc && (web.source === 'web' || !issue))) return reject('leafMismatch')
    if (web.source === 'web') {
      const hex = first.fingerprint ?? await certificateFingerprint(encoded[0])
      if (hex !== web.certs[0]?.fingerprint?.replaceAll(':','').toLowerCase()) return reject('leafMismatch')
      chain.certs[0].fingerprint = web.certs[0].fingerprint
    }
    const mtc = chain.certs.some(c => c.mtc)
    if (!mtc && encoded.length < 2 && web.source !== 'web' && issue) return reject('incompleteChain')
    if (!mtc && !orderedNames(parsed)) return reject('issuerMismatch')
    if (details.serverSignatureAlgorithm && !compatible) return reject('leafMismatch')
    if (web.reason === 'ambiguous') return reject('ambiguous')
    const matched: Matched = {...chain,match:web.source === 'web' ? 'fingerprint' : 'attributes'}
    // A competing response can disqualify the entire path, even when every
    // observed response agrees on the attributes of a classical server key.
    if (overlap && (mtc || issue || first.key.status !== 'classical')) return reject('connectionConflict')
    if (mtc) return issue ? matched : await mtcCandidate(matched,encoded[0],signers)
    return x509Candidate(matched,parsed,issue,overlap)
  } catch { return reject('leafMismatch') }
}

export const mtcReasons = {cosigned:'mtcCosigned',landmark:'mtcLandmark'} as const

// Direct evidence takes precedence over estimates. A verified path is final
// even if its algorithms are unknown.
export function chainAxis(chain: Chain, candidate?: Chain): Axis {
  const response = responseLeaf(chain,candidate)
  const direct = directAxis(chain,response)
  if (direct) return direct

  const estimate = permittedEstimate(chain,candidate)
  if (estimate?.leafEstimate) {
    const leaf = estimate.certs[0]
    if (estimate.scope === 'leafOnly' && !leaf?.mtc && leaf?.key.status === 'classical')
      return {status:'classical',estimated:true,name:leaf.key.name,reason:estimate.leafEstimate}
  }
  if (estimate?.eligible) {
    const path = estimatedPathAxis(estimate)
    if (path) return path
  }
  return absent(undefined,unconfirmedReason(chain,response,candidate))
}

interface ResponseLeaf { cert: Cert; recovered: boolean }

function responseLeaf(chain: Chain, candidate?: Chain): ResponseLeaf | undefined {
  if (chain.source !== 'web') return
  const [leaf] = chain.certs
  if (leaf?.role !== 'leaf') return
  // A matching fingerprint can supply the missing server key, never its issuers.
  if (leaf.key.reason === 'noDer' && leaf.fingerprint && candidate?.match === 'fingerprint' &&
      leaf.fingerprint === candidate.certs[0]?.fingerprint) {
    const matched = candidate.certs[0]
    if (matched.mtc || matched.key.status === 'classical' || matched.key.status === 'pqc')
      return {cert:matched,recovered:true}
  }
  return {cert:leaf,recovered:false}
}

function directAxis(chain: Chain, response?: ResponseLeaf): Axis | undefined {
  if (!response) return
  const {cert,recovered} = response
  if (cert.key.status === 'classical')
    return {status:'classical',name:cert.key.name,reason:recovered ? 'classicFingerprint' : 'classicLeaf'}
  if (!recovered && !cert.mtc && chain.scope === 'verified') return evaluatePath(chain.certs)
}

function permittedEstimate(chain: Chain, candidate?: Chain) {
  // Neither Chrome adapter can currently attest the actual verified path.
  if (chain.scope === 'verified' || chain.reason === 'ambiguous') return
  if (!candidate?.match || candidate.reason) return
  if (chain.source === 'web' && candidate.match !== 'fingerprint') return
  // Leaf-only estimates do not require an eligible path.
  if (candidate.leafEstimate || candidate.eligible) return candidate
}

function estimatedPathAxis(candidate: PathEstimate & {eligible:true}): Axis | undefined {
  const leaf = candidate.certs[0]
  if (leaf?.mtc) {
    if (leaf.mtc.format === 'unrecognized') return
    if (leaf.key.status === 'classical') return {status:'classical',estimated:true,reason:'mtcClassicEstimate'}
    if (leaf.key.status === 'pqc' && leaf.mtc.evidence)
      return {status:'pqc',estimated:true,reason:mtcReasons[leaf.mtc.evidence]}
    return
  }
  if (candidate.estimate === 'pqc' || candidate.estimate === 'classical')
    return {status:candidate.estimate,estimated:true,reason:'estimatedPath'}
}

function unconfirmedReason(chain: Chain, response?: ResponseLeaf, candidate?: Chain): string {
  if (chain.source !== 'web') {
    if (candidate?.reason) return candidate.reason
    if (candidate?.estimate) return 'estimatedPath'
    if (candidate?.match && candidate.certs.some(c => c.mtc)) return 'mtcReference'
    return chain.reason ?? 'referenceOnly'
  }
  if (!response) return 'pathUnknown'
  const {cert,recovered} = response
  if (cert.mtc) return recovered ? 'mtcUnverified' : cert.signature.reason
  if (cert.key.status === 'unknown') return cert.key.reason
  return cert.key.status === 'pqc' ? 'pqLeafOnly' : 'pathUnknown'
}

function evaluatePath(certs: Cert[]): Axis & {status:PathStatus} {
  const issuers = certs.slice(1)
  if (issuers.at(-1)?.role !== 'anchor' || issuers.slice(0,-1).some(c => c.role !== 'intermediate'))
    return absent(undefined,'pathUnknown')
  if (certs.some(c => c.mtc)) return absent(undefined,'mtcUnverified')
  const required = certs.flatMap(c => c.role === 'anchor' ? [c.key] : [c.key, c.signature])
  if (required.some(a => a.status === 'classical')) return { status: 'classical', reason: 'classicPath' }
  if (required.some(a => a.status !== 'pqc')
    || issuers.some((ca,i) => !fitsKey(ca.key,certs[i].signature.keyType)))
    return absent(undefined, 'pathUnknown')
  return { status: 'pqc', reason: 'verified' }
}
