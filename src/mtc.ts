import { AsnSerializer } from '@peculiar/asn1-schema'
import type { Certificate } from '@peculiar/asn1-x509'

// draft-ietf-plants-merkle-tree-certs section 6.2. Draft -05 used a temporary
// algorithm OID and a shorter length field for the cosignature list.
const current = '1.3.6.1.5.5.7.6.67'
const experimental = '1.3.6.1.4.1.44363.47.0'
export type Mtc = { format: 'current' | 'experimental'; nodes: number; cosignatures: number }
  | { format: 'unrecognized' }

// TLS vectors embedded in the X.509 signatureValue BIT STRING.
class Reader {
  private data: Uint8Array
  private offset = 0
  constructor(data: Uint8Array) { this.data = data }
  get remaining() { return this.data.length - this.offset }

  uint(bytes: number) {
    if (bytes > this.remaining) throw Error()
    let n = 0
    for (let i = 0; i < bytes; i++) n = n * 256 + this.data[this.offset++]
    return n
  }

  vector(bytes: number) {
    const length = this.uint(bytes)
    if (length > this.remaining) throw Error()
    const start = this.offset
    this.offset += length
    return this.data.subarray(start,this.offset)
  }
}

function follows(id: Uint8Array, previous: Uint8Array) {
  if (id.length !== previous.length) return id.length > previous.length
  for (let i = 0; i < id.length; i++) if (id[i] !== previous[i]) return id[i] > previous[i]
  return false
}

// Trust Anchor IDs are the contents of a DER RELATIVE-OID. A component
// cannot start with the redundant base-128 group 0x80 or end mid-group.
function validId(id: Uint8Array) {
  return id.length > 0 && id.length <= 32 && id[id.length-1] < 128 &&
    !id.some((v,i) => v === 128 && (!i || id[i-1] < 128))
}

// Chrome writes RELATIVE-OID identifiers as decimal components in NetLog.
function decimalId(id: Uint8Array) {
  const parts: bigint[] = []
  let n = 0n
  for (const byte of id) {
    n = n * 128n + BigInt(byte & 127)
    if (byte < 128) {
      parts.push(n)
      n = 0n
    }
  }
  return parts.join('.')
}

export function mtcIssuerId(cert: Certificate) {
  const {issuer} = cert.tbsCertificate
  if (issuer.length !== 1 || issuer[0].length !== 1) return
  const {type,value} = issuer[0][0]
  if (cert.signatureAlgorithm.algorithm === experimental && type === '1.3.6.1.4.1.44363.47.1') {
    const id = value.utf8String ?? ''
    return id.length <= 255 && /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))*$/.test(id) ? id : undefined
  }
  if (type !== '1.3.6.1.5.5.7.25.3' || !value.anyValue) return
  const oid = new Uint8Array(value.anyValue)
  if (oid[0] === 0x0d && oid[1] === oid.length-2 && validId(oid.subarray(2)))
    return decimalId(oid.subarray(2))
}

// Count the siblings on the path in a possibly unbalanced subtree (section 4.3).
// The 48-bit values must not go through JavaScript's 32-bit bitwise operators.
function proofNodes(serialNumber: ArrayBuffer, start: number, end: number) {
  const serial = new Uint8Array(serialNumber)
  if (serial.length < 7 || serial.length > 9 || serial[0] >= 128 || (serial.length === 7 && !serial[0]) ||
      (serial[0] === 0 && serial[1] < 128) || (serial.length === 9 && serial[0] !== 0)) throw Error()
  const index = new Reader(serial.subarray(-6)).uint(6)
  if (index < start || index >= end) throw Error()
  let size = end - start
  let alignment = 1
  while (alignment < size) alignment *= 2
  if (start % alignment) throw Error()
  let nodes = 0
  let position = index - start
  while (size > 1) {
    if (position % 2 || position + 1 < size) nodes++
    position = Math.floor(position / 2)
    size = Math.ceil(size / 2)
  }
  return nodes
}

// This recognizes the encoding only. It does not authenticate a subtree,
// validate a cosigner, or infer the signature scheme from the proof size.
export function inspectMtc(cert: Certificate, der: ArrayBuffer, signedBy?: Set<string>): Mtc | undefined {
  const inner = cert.tbsCertificate.signature
  const outer = cert.signatureAlgorithm
  const known = (oid: string) => oid === current || oid === experimental
  if (!known(inner.algorithm) && !known(outer.algorithm)) return
  try {
    if (inner.algorithm !== outer.algorithm || inner.parameters !== undefined ||
        outer.parameters !== undefined || !mtcIssuerId(cert)) throw Error()
    // Re-encoding also catches unused BIT STRING bits discarded by the X.509 converter.
    const encoded = new Uint8Array(AsnSerializer.serialize(cert))
    const original = new Uint8Array(der)
    if (encoded.length !== original.length || encoded.some((v,i) => v !== original[i])) throw Error()
    const proof = new Reader(new Uint8Array(cert.signatureValue))
    const extensions = new Reader(proof.vector(2))
    let lastType = -1
    while (extensions.remaining) {
      const type = extensions.uint(2)
      if (type <= lastType) throw Error()
      lastType = type
      extensions.vector(2)
    }
    const nodes = proofNodes(cert.tbsCertificate.serialNumber,proof.uint(6),proof.uint(6))
    if (proof.vector(2).length !== nodes * 32) throw Error() // SHA-256 profile
    const format = outer.algorithm === current ? 'current' : 'experimental'
    const entries = new Reader(proof.vector(format === 'current' ? 3 : 2))
    if (proof.remaining) throw Error()
    let previous: Uint8Array = new Uint8Array()
    let cosignatures = 0
    while (entries.remaining) {
      const id = entries.vector(1)
      if (!validId(id) || !follows(id,previous)) throw Error()
      previous = id
      const signature = entries.vector(2)
      if (signedBy && signature.length) signedBy.add(decimalId(id))
      cosignatures++
    }
    return {format,nodes,cosignatures}
  } catch {
    return {format:'unrecognized'}
  }
}
