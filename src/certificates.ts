import { AsnParser } from '@peculiar/asn1-schema'
import { Certificate, AlgorithmIdentifier, SubjectAlternativeName } from '@peculiar/asn1-x509'
import type { Protocol } from 'devtools-protocol'
import { RsaSaPssParams, id_RSASSA_PSS, id_mgf1 } from '@peculiar/asn1-rsa'
import { absent, ml, slh, type Axis } from './assessment.ts'

export interface Cert {
  role: 'leaf' | 'intermediate' | 'anchor' | 'unspecified'
  key: Axis
  signature: Axis
  fingerprint?: string
}
export interface Chain {
  source: 'web' | 'reference' | 'none'
  scope: 'verified' | 'partial' | 'leafOnly' | 'unavailable'
  certs: Cert[]
  reason?: string
  estimate?: Axis['status']
}
export function noChain(reason = 'noInfo'): Chain {
  return { source: 'none', scope: 'unavailable', certs: [], reason }
}

const pq = new Map([...ml, ...slh].map((name, i) => [`2.16.840.1.101.3.4.3.${17+i}`, name]))
const ed = [['1.3.101.112', 'Ed25519'], ['1.3.101.113', 'Ed448']] as const
const keys = new Map<string, string>([...ed, ['1.2.840.113549.1.1.1', 'RSA'], ['1.2.840.10045.2.1', 'EC']])
const signatures = new Map<string, string>([...ed,
  ['1.2.840.113549.1.1.5', 'RSA SHA-1'], ['1.2.840.113549.1.1.11', 'RSA SHA-256'],
  ['1.2.840.113549.1.1.12', 'RSA SHA-384'], ['1.2.840.113549.1.1.13', 'RSA SHA-512'],
  ['1.2.840.10045.4.1', 'ECDSA SHA-1'], ['1.2.840.10045.4.3.2', 'ECDSA SHA-256'],
  ['1.2.840.10045.4.3.3', 'ECDSA SHA-384'], ['1.2.840.10045.4.3.4', 'ECDSA SHA-512']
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
export function algorithm(id: AlgorithmIdentifier, key: boolean): Axis {
  const oid = id.algorithm
  try {
    const name = pq.get(oid)
    if (name) return id.parameters === undefined
      ? { status: 'pqc', name, reason: 'pqAlgorithm' } : absent(oid, 'badParams')
    if (ed.some(([o]) => o === oid) && id.parameters !== undefined) return absent(oid, 'badParams')
    const label = oid === id_RSASSA_PSS ? pss(id.parameters, key) : (key ? keys : signatures).get(oid)
    if (label) return { status: 'classical', name: label, reason: 'classical' }
    return absent(oid, oid === id_RSASSA_PSS ? 'badParams' : 'unlisted')
  } catch { return absent(oid, 'badParams') }
}

export function parseDer(der: ArrayBuffer | undefined, role: Cert['role'], fingerprint?: string): Cert {
  try {
    if (!der || der.byteLength > 131072) throw Error()
    const cert = AsnParser.parse(der, Certificate)
    const tbs = cert.tbsCertificate
    const key = algorithm(tbs.subjectPublicKeyInfo.algorithm, true)
    const signature = tbs.signature.isEqual(cert.signatureAlgorithm)
      ? algorithm(cert.signatureAlgorithm, false) : absent(undefined, 'badParams')
    return { role, fingerprint, key, signature }
  } catch {
    const error = absent(undefined, der ? 'invalidDer' : 'noDer')
    return { role, fingerprint, key: error, signature: error }
  }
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

export function referenceChain(encoded: string[]): Chain {
  const certs = encoded.slice(0, 12).map(data => {
    try { return parseDer(decode(data), 'unspecified') }
    catch { return parseDer(undefined, 'unspecified') }
  })
  return { source: 'reference', scope: 'partial', certs }
}

export type LeafDetails = Pick<Protocol.Network.SecurityDetails,
  'subjectName' | 'issuer' | 'validFrom' | 'validTo' | 'sanList'>

function matchesLeaf(der: ArrayBuffer, details: LeafDetails) {
  const tbs = AsnParser.parse(der, Certificate).tbsCertificate
  const cn = (name: typeof tbs.subject) => name.flat().find(a => a.type === '2.5.4.3')?.value.toString() ?? ''
  const ext = tbs.extensions?.find(e => e.extnID === '2.5.29.17')
  const names = ext ? AsnParser.parse(ext.extnValue.buffer,SubjectAlternativeName)
    .map(n => n.dNSName ?? n.iPAddress).filter(Boolean).sort() : []
  const expected = [...details.sanList].sort()
  return !!details.issuer && !!(details.subjectName || expected.length)
    && cn(tbs.subject) === details.subjectName && cn(tbs.issuer) === details.issuer
    && tbs.validity.notBefore.getTime().getTime() === details.validFrom * 1000
    && tbs.validity.notAfter.getTime().getTime() === details.validTo * 1000
    && names.length === expected.length && names.every((n,i) => n === expected[i])
}

// Evaluate a possible leaf-to-anchor ordering separately. Even an exact leaf
// fingerprint cannot identify which of two cross-signed paths Chrome selected.
export async function candidateChain(encoded: string[], details: LeafDetails, web: Chain, reason?: string) {
  const chain = referenceChain(encoded)
  const reject = (reason: string) => ({...chain,reason})
  if (reason) return reject(reason)
  if (encoded.length < 2 || encoded.length > 12 || new Set(encoded).size !== encoded.length ||
    chain.certs.some(c => ['invalidDer','noDer'].includes(c.key.reason))) return reject('incompleteChain')
  try {
    const der = decode(encoded[0])
    if (!matchesLeaf(der,details)) return reject('leafMismatch')
    if (web.source === 'web') {
      const hash = await crypto.subtle.digest('SHA-256',der)
      const hex = Array.from(new Uint8Array(hash),n => n.toString(16).padStart(2,'0')).join('')
      if (hex !== web.certs[0]?.fingerprint?.replaceAll(':','').toLowerCase()) return reject('leafMismatch')
    }
  } catch { return reject('leafMismatch') }
  const path = chain.certs.map((c,i): Cert => ({...c,
    role: i === 0 ? 'leaf' : i === encoded.length-1 ? 'anchor' : 'intermediate'}))
  chain.estimate = evaluatePath(path).status
  return chain
}

// Only a provider that attests the actual ordered path may set "verified".
// Neither Chrome adapter currently supplies this guarantee.
export function chainAxis(chain: Chain): Axis {
  if (chain.source !== 'web') return absent(undefined, chain.reason ?? 'referenceOnly')
  const [leaf] = chain.certs
  if (leaf?.role !== 'leaf') return absent(undefined, 'pathUnknown')
  if (leaf.key.status === 'classical') return { status: 'classical', name: leaf.key.name, reason: 'classicLeaf' }
  if (chain.scope !== 'verified') return absent(undefined, leaf.key.status === 'unknown' ? leaf.key.reason : 'pathUnknown')
  return evaluatePath(chain.certs)
}

function evaluatePath(certs: Cert[]): Axis {
  const issuers = certs.slice(1)
  const required = certs.flatMap(c => c.role === 'anchor' ? [c.key] : [c.key, c.signature])
  if (required.some(a => a.status === 'classical')) return { status: 'classical', reason: 'classicPath' }
  if (issuers.at(-1)?.role !== 'anchor' || issuers.slice(0,-1).some(c => c.role !== 'intermediate')
    || required.some(a => a.status !== 'pqc')
    || issuers.some((ca,i) => !ca.key.name || ca.key.name !== certs[i].signature.name))
    return absent(undefined, 'pathUnknown')
  return { status: 'pqc', reason: 'verified' }
}
