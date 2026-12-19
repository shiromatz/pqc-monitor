import { AsnParser } from '@peculiar/asn1-schema'
import { Certificate } from '@peculiar/asn1-x509'
import { readProof, type MtcEvidence, type Proof } from './mtc.ts'
import bundled from './mtc-signers.json' with { type: 'json' }

// Public ML-DSA-44 keys from Chrome's root store, kept current with
// `npm run update:signers`. A signer missing here stays unconfirmed.
interface Signer { operators: string[]; from: number; key: string }
export interface Signers { issuers: Record<string,Signer>; mirrors: Record<string,Signer> }

const bytes = (text: string) => new TextEncoder().encode(text)
function join(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n,p) => n + p.length,0))
  let offset = 0
  for (const part of parts) {
    out.set(part,offset)
    offset += part.length
  }
  return out
}
async function sha256(...parts: Uint8Array[]) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256',join(...parts)))
}
function uint(value: number, size: number) {
  const out = new Uint8Array(size)
  for (let i = size-1; i >= 0; i--) {
    out[i] = value % 256
    value = Math.floor(value / 256)
  }
  return out
}

// Split one DER constructed value. readProof has already matched these bytes
// against a canonical re-encoding, so this only needs to find the boundaries.
function children(data: Uint8Array) {
  const header = (at: number) => {
    const count = data[at+1] < 128 ? 0 : data[at+1] & 127
    let length = count ? 0 : data[at+1]
    for (let i = 0; i < count; i++) length = length * 256 + data[at+2+i]
    return {content:at+2+count,end:at+2+count+length}
  }
  const outer = header(0)
  if (outer.end !== data.length) throw Error()
  const items: Uint8Array[] = []
  for (let at = outer.content; at < outer.end;) {
    const {end} = header(at)
    if (!(end <= outer.end)) throw Error()
    items.push(data.subarray(at,end))
    at = end
  }
  return items
}

// draft-ietf-plants-merkle-tree-certs-09 section 7.2. The log entry replaces
// the public key with its hash and omits the serial number and signature field.
async function entryHash(der: Uint8Array, extensions: Uint8Array) {
  const fields = children(children(der)[0])
  const versioned = fields[0][0] === 0xa0 ? 1 : 0
  const [issuer,validity,subject,spki,...rest] = fields.slice(versioned+2)
  return sha256(uint(0,1),uint(extensions.length,2),extensions,uint(1,2),
    ...fields.slice(0,versioned),issuer,validity,subject,children(spki)[0],
    Uint8Array.of(4,32),await sha256(spki),...rest)
}

// readProof has checked the bounds and the number of sibling hashes.
async function subtreeHash(entry: Uint8Array, {index,start,end,path}: Proof) {
  let hash = entry
  let position = index - start
  let size = end - start
  let offset = 0
  while (size > 1) {
    if (position % 2 || position + 1 < size) {
      const sibling = path.subarray(offset,offset += 32)
      hash = position % 2 ? await sha256(uint(1,1),sibling,hash) : await sha256(uint(1,1),hash,sibling)
    }
    position = Math.floor(position / 2)
    size = Math.ceil(size / 2)
  }
  return hash
}

async function signed(key: string, signature: Uint8Array, message: Uint8Array<ArrayBuffer>) {
  const spki = Uint8Array.from(atob(key),c => c.charCodeAt(0))
  const imported = await crypto.subtle.importKey('spki',spki,'ML-DSA-44',false,['verify'])
  return crypto.subtle.verify('ML-DSA-44',imported,new Uint8Array(signature),message)
}

// Returns the basis for calling the issuer signatures post-quantum:
// - cosigned: the CA and a mirror run by another operator both signed the
//   subtree that contains this certificate.
// - landmark: the certificate carries no signatures. The caller must rely on
//   Chrome having accepted it. Its CA is listed with a post-quantum key.
// Anything else, including a browser without ML-DSA, returns undefined.
export async function verifyMtc(der: ArrayBuffer, {issuers,mirrors}: Signers = bundled): Promise<MtcEvidence | undefined> {
  try {
    const cert = AsnParser.parse(der,Certificate)
    const proof = readProof(cert,der)
    const ca = Object.hasOwn(issuers,proof.issuer) && issuers[proof.issuer]
    if (proof.format !== 'current' || !ca) return
    if (!proof.entries.length) return 'landmark'
    const hash = await subtreeHash(await entryHash(new Uint8Array(der),proof.extensions),proof)
    const name = (id: string) => {
      const text = bytes('oid/1.3.6.1.4.1.'+id)
      return join(uint(text.length,1),text)
    }
    const check = (id: string, signature: Uint8Array, signer: Signer) => signed(signer.key,signature,
      join(bytes('subtree/v1\n\0'),name(id),uint(0,8),name(`${proof.issuer}.0.${proof.log}`),
        uint(proof.start,8),uint(proof.end,8),hash))
    const own = proof.entries.find(e => e.id === proof.issuer)
    if (!own || !await check(own.id,own.signature,ca)) return
    const issued = cert.tbsCertificate.validity.notBefore.getTime().getTime()
    for (const {id,signature} of proof.entries) {
      const mirror = Object.hasOwn(mirrors,id) && mirrors[id]
      if (mirror && mirror.from <= issued && !mirror.operators.some(o => ca.operators.includes(o)) &&
          await check(id,signature,mirror)) return 'cosigned'
    }
  } catch { /* Unsupported algorithm or malformed input: leave it unconfirmed. */ }
}
