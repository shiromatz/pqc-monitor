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
export type Evidence = 'network' | 'cache' | 'prefetch' | 'worker' | 'unobserved'
export interface CryptoDetails {
  keyExchangeGroup?: string
  keyExchange?: string
  serverSignatureAlgorithm?: number
  cipher?: string
  protocol?: string
  mac?: string
}
export const absent = (name?: string, reason = name ? 'unlisted' : 'missing'): Axis =>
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

const classic = new Map([
  [0x0201, 'RSA PKCS#1 SHA-1'], [0x0203, 'ECDSA SHA-1'],
  [0x0401, 'RSA PKCS#1 SHA-256'], [0x0501, 'RSA PKCS#1 SHA-384'], [0x0601, 'RSA PKCS#1 SHA-512'],
  [0x0403, 'ECDSA P-256 SHA-256'], [0x0503, 'ECDSA P-384 SHA-384'], [0x0603, 'ECDSA P-521 SHA-512'],
  [0x0804, 'RSA-PSS RSAE SHA-256'], [0x0805, 'RSA-PSS RSAE SHA-384'], [0x0806, 'RSA-PSS RSAE SHA-512'],
  [0x0807, 'Ed25519'], [0x0808, 'Ed448'],
  [0x0809, 'RSA-PSS PSS SHA-256'], [0x080a, 'RSA-PSS PSS SHA-384'], [0x080b, 'RSA-PSS PSS SHA-512']
])
export const ml = ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87']
export const slh = ['SHA2', 'SHAKE'].flatMap(hash =>
  ['128s', '128f', '192s', '192f', '256s', '256f'].map(size => `SLH-DSA-${hash}-${size}`))

export function signature(code?: number): Axis {
  if (!code || !Number.isInteger(code) || code < 0 || code > 65535) return absent(undefined, 'noSignature')
  const hex = `0x${code.toString(16).padStart(4, '0')}`
  const label = classic.get(code)
  if (label) return { status: 'classical', name: `${label} · ${hex}`, reason: 'classical' }
  // Registered SignatureScheme values do not imply a final TLS specification.
  const candidate = ml[code - 0x0904] ?? slh[code - 0x0911]
  if (candidate) return {
    status: 'pqc', name: `${candidate} · ${hex}`, reason: 'pqAlgorithm',
    tlsSpec: ml[code - 0x0904] ? 'rfcQueue' : 'draft'
  }
  return absent(hex)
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
export function verdict(a: Axes, c: Context): Verdict {
  if (c.evidence !== 'network') return 'yellow'
  const auth = authentication(a, c)
  if (c.plain || auth === 'red' || fails(a.group) || fails(a.cipher)) return 'red'
  const exchangeReady = a.group.status === 'hybrid' || (a.group.status === 'pqc' && a.group.tlsSpec === 'published')
  return auth === 'green' && exchangeReady
    && ['strong', 'adequate'].includes(a.cipher.status) ? 'green' : 'yellow'
}
