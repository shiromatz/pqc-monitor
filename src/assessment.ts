export type Status = 'hybrid' | 'pqc' | 'classical' | 'draft' | 'weak' | 'clear' |
  'adequate' | 'strong' | 'unknown'
export interface Axis {
  status: Status
  name?: string
  reason: string
  estimated?: boolean
  tlsSpec?: 'rfcQueue' | 'draft' | 'published'
}
export type Verdict = 'red' | 'yellow' | 'green'
type Evidence = 'network' | 'cache' | 'prefetch' | 'worker' | 'unobserved'
export const absent = (name?: string, reason = name ? 'unlisted' : 'missing'): Axis & {status:'unknown'} =>
  ({ status: 'unknown', name, reason })

export function exchange(name?: string, keyExchange?: string, protocol?: string): Axis {
  if (!name && protocol === 'TLS 1.2' && keyExchange === 'RSA')
    return {status:'classical',name:keyExchange,reason:'staticRsa'}
  if (!name) return absent()
  if ((protocol === 'TLS 1.3' || protocol === 'QUIC') && ['MLKEM512','MLKEM768','MLKEM1024'].includes(name))
    return {status:'pqc',name,reason:'pqAlgorithm',tlsSpec:'rfcQueue'}
  if (['X25519MLKEM768', 'SecP256r1MLKEM768', 'SecP384r1MLKEM1024'].includes(name))
    return { status: 'hybrid', name, reason: 'hybrid' }
  if (name === 'X25519Kyber768Draft00') return { status: 'draft', name, reason: 'legacy' }
  if (['X25519', 'X448', 'P-256', 'P-384', 'P-521', 'secp256r1', 'secp384r1', 'secp521r1'].includes(name))
    return { status: 'classical', name, reason: 'classical' }
  return absent(name)
}

// Match RSA and EC by family, EdDSA by variant and PQ keys by exact algorithm OID.
const classic = [
  [0x0201,'rsa','RSA PKCS#1 SHA-1'], [0x0203,'ec','ECDSA SHA-1'],
  [0x0401,'rsa','RSA PKCS#1 SHA-256'], [0x0501,'rsa','RSA PKCS#1 SHA-384'], [0x0601,'rsa','RSA PKCS#1 SHA-512'],
  [0x0403,'ec','ECDSA P-256 SHA-256'], [0x0503,'ec','ECDSA P-384 SHA-384'], [0x0603,'ec','ECDSA P-521 SHA-512'],
  [0x0804,'rsa','RSA-PSS RSAE SHA-256'], [0x0805,'rsa','RSA-PSS RSAE SHA-384'], [0x0806,'rsa','RSA-PSS RSAE SHA-512'],
  [0x0807,'ed25519','Ed25519'], [0x0808,'ed448','Ed448'],
  [0x0809,'rsa','RSA-PSS PSS SHA-256'], [0x080a,'rsa','RSA-PSS PSS SHA-384'], [0x080b,'rsa','RSA-PSS PSS SHA-512']
] as const
const ml = ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87']
const slh = ['SHA2', 'SHAKE'].flatMap(hash =>
  ['128s', '128f', '192s', '192f', '256s', '256f'].map(size => `SLH-DSA-${hash}-${size}`))

function pqSchemes(names: string[], code: number, oid: number, tlsSpec: NonNullable<Axis['tlsSpec']>) {
  return names.map((name,i) => ({
    code:code+i, keyType:`2.16.840.1.101.3.4.3.${oid+i}` as const, name, tlsSpec
  }))
}
const pq = [...pqSchemes(ml,0x0904,17,'rfcQueue'), ...pqSchemes(slh,0x0911,20,'draft')]
export type SigningKey = typeof classic[number][1] | typeof pq[number]['keyType']
export const pqByOid = new Map<string,typeof pq[number]>(pq.map(a => [a.keyType,a]))
type Scheme = {status:'classical'; keyType:SigningKey; name:string} | ({status:'pqc'} & typeof pq[number])
const schemes = new Map<number,Scheme>()
for (const [code,keyType,name] of classic) schemes.set(code,{status:'classical',keyType,name})
for (const scheme of pq) schemes.set(scheme.code,{status:'pqc',...scheme})

export function signingKey(code?: number) {
  return code ? schemes.get(code)?.keyType : undefined
}

export function signature(code?: number, group?: Axis): Axis {
  if (!code && group?.reason === 'staticRsa') return {status:'unknown',reason:'staticRsaSignature'}
  if (!code || !Number.isInteger(code) || code < 0 || code > 65535) return absent(undefined, 'noSignature')
  const hex = `0x${code.toString(16).padStart(4, '0')}`
  const scheme = schemes.get(code)
  if (!scheme) return absent(hex)
  const name = `${scheme.name} · ${hex}`
  // Registered SignatureScheme values do not imply a final TLS specification.
  if (scheme.status === 'pqc') return {status:'pqc',name,reason:'pqAlgorithm',tlsSpec:scheme.tlsSpec}
  return {status:'classical',name,reason:'classical'}
}

export function symmetric(name?: string): Axis {
  switch (name) {
    case 'AES_128_GCM': case 'AES-128-GCM': return { status: 'adequate', name, reason: 'aes128' }
    case 'AES_256_GCM': case 'AES-256-GCM': return { status: 'strong', name, reason: 'aes256' }
    case 'CHACHA20_POLY1305': case 'ChaCha20-Poly1305': case 'CHACHA20-POLY1305':
      return { status: 'strong', name, reason: 'chacha' }
    case 'AES_128_CBC': case 'AES-128-CBC': case 'AES_256_CBC': case 'AES-256-CBC':
      return absent(name,'aesCbc')
    case 'RC4': case 'RC4_128': case '3DES': case '3DES_EDE_CBC':
      return { status: 'weak', name, reason: 'weak' }
    case 'NULL': return { status: 'clear', name, reason: 'noCipher' }
    default: return absent(name)
  }
}

export interface Axes { group: Axis; handshake: Axis; chain: Axis; cipher: Axis }
export interface Context {
  evidence: Evidence
  secure: boolean
  broken: boolean
  plain: boolean
  verifiedPath: boolean
}
const fails = (a: Axis) => ['classical', 'weak', 'clear'].includes(a.status)
export function authentication(a: Axes, c: Context): Verdict {
  if (c.evidence !== 'network') return 'yellow'
  if (c.broken || fails(a.handshake) || (!a.chain.estimated && fails(a.chain))) return 'red'
  return c.secure && c.verifiedPath && !a.chain.estimated && a.handshake.status === 'pqc' &&
    a.handshake.tlsSpec === 'published' && a.chain.status === 'pqc'
    ? 'green' : 'yellow'
}
function overallVerdict(a: Axes, c: Context, auth: Verdict): Verdict {
  if (c.evidence !== 'network') return 'yellow'
  if (c.plain || auth === 'red' || fails(a.group) || fails(a.cipher)) return 'red'
  const exchangeReady = a.group.status === 'hybrid' || (a.group.status === 'pqc' && a.group.tlsSpec === 'published')
  return auth === 'green' && exchangeReady
    && ['strong', 'adequate'].includes(a.cipher.status) ? 'green' : 'yellow'
}

export function verdicts(axes: Axes, context: Context) {
  const auth = authentication(axes,context)
  return {overall:overallVerdict(axes,context,auth), auth}
}

export function verdict(axes: Axes, context: Context): Verdict {
  return verdicts(axes,context).overall
}
