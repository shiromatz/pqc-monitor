import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { AsnParser, AsnSerializer, OctetString } from '@peculiar/asn1-schema'
import { AlgorithmIdentifier, Certificate, Extension, Extensions, GeneralName, SubjectAlternativeName } from '@peculiar/asn1-x509'
import { candidateChain, chainAxis, noChain, parseDer, type LeafDetails } from '../src/certificates.ts'
import { verifyMtc, type Signers } from '../src/mtc-verify.ts'
import bundled from '../src/mtc-signers.json' with { type: 'json' }
import { iconFor } from '../src/presentation.ts'
import { authentication, exchange, signature, symmetric, verdict } from '../src/assessment.ts'

const read = (name: string) => readFileSync(`tests/fixtures/${name}`)
const buffer = (b: Uint8Array) => Uint8Array.from(b).buffer
const hash = (...parts: Uint8Array[]) => createHash('sha256').update(Buffer.concat(parts)).digest()
const u = (n: number, size: number) => { const b = Buffer.alloc(size); b.writeUIntBE(n,size-Math.min(size,6),Math.min(size,6)); return b }
const vector = (b: Uint8Array, size: number) => Buffer.concat([u(b.length,size),b])

// The tree is built from the recursive definitions, unlike the iterative
// evaluation in the extension.
const split = (n: number) => { let k = 1; while (k * 2 < n) k *= 2; return k }
function root(leaves: Buffer[]): Buffer {
  if (leaves.length === 1) return leaves[0]
  const k = split(leaves.length)
  return hash(u(1,1),root(leaves.slice(0,k)),root(leaves.slice(k)))
}
function path(leaves: Buffer[], i: number): Buffer[] {
  if (leaves.length === 1) return []
  const k = split(leaves.length)
  return i < k ? [...path(leaves.slice(0,k),i),root(leaves.slice(k))] : [...path(leaves.slice(k),i-k),root(leaves.slice(0,k))]
}

const ids = {ca:'32473.1',mirror:'32473.2',sibling:'32473.3'}
const pairs = Object.fromEntries(Object.values(ids).map(id => [id,generateKeyPairSync('ml-dsa-44')]))
const signer = (id: string, operators: string[], from = 0) =>
  ({operators,from,key:pairs[id].publicKey.export({type:'spki',format:'der'}).toString('base64')})
const signers: Signers = {issuers:{[ids.ca]:signer(ids.ca,['A'])},
  mirrors:{[ids.mirror]:signer(ids.mirror,['B']),[ids.sibling]:signer(ids.sibling,['A'])}}

type Options = {start?: number; size?: number; at?: number; by?: string[]; base?: string; extensions?: Buffer; wrongHash?: boolean; wrongLog?: boolean}
function issue({start = 0,size = 1,at = 0,by = [ids.ca,ids.mirror],base = 'ml-dsa-44.der',extensions = Buffer.alloc(0),wrongHash,wrongLog}: Options = {}) {
  const c = AsnParser.parse(read(base),Certificate)
  const tbs = c.tbsCertificate
  c.signatureAlgorithm = tbs.signature = new AlgorithmIdentifier({algorithm:'1.3.6.1.5.5.7.6.67'})
  tbs.serialNumber = buffer(Buffer.concat([u(3,1),u(start+at,6)]))
  const issuer = tbs.issuer[0][0]
  issuer.type = '1.3.6.1.5.5.7.25.3'
  issuer.value.utf8String = undefined
  issuer.value.anyValue = Uint8Array.of(13,4,129,253,89,1).buffer
  tbs.extensions = new Extensions([new Extension({extnID:'2.5.29.17',
    extnValue:new OctetString(AsnSerializer.serialize(new SubjectAlternativeName([new GeneralName({dNSName:'fixture.invalid'})])))})])
  const der = (value: unknown) => Buffer.from(AsnSerializer.serialize(value))
  const explicit = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag,body.length]),body])
  const spki = tbs.subjectPublicKeyInfo
  const entry = hash(u(0,1),vector(extensions,2),u(1,2),explicit(0xa0,Buffer.from([2,1,2])),der(tbs.issuer),der(tbs.validity),
    der(tbs.subject),der(spki.algorithm),Buffer.from([4,32]),hash(der(spki)),explicit(0xa3,der(tbs.extensions)))
  const leaves = Array.from({length:size},(_,i) => i === at ? entry : hash(u(i,4)))
  const tree = wrongHash ? hash(root(leaves)) : root(leaves)
  const name = (id: string) => vector(Buffer.from('oid/1.3.6.1.4.1.'+id),1)
  const cosign = (id: string) => sign(null,Buffer.concat([Buffer.from('subtree/v1\n\0'),name(id),u(0,8),
    name(`${ids.ca}.0.${wrongLog ? 4 : 3}`),u(start,8),u(start+size,8),tree]),pairs[id].privateKey)
  const entries = by.map(id => Buffer.concat([vector(Buffer.from([129,253,89,Number(id.split('.')[1])]),1),vector(cosign(id),2)]))
  c.signatureValue = buffer(Buffer.concat([vector(extensions,2),u(start,6),u(start+size,6),
    vector(Buffer.concat(path(leaves,at)),2),vector(Buffer.concat(entries),3)]))
  return AsnSerializer.serialize(c)
}
const detailsOf = (der: ArrayBuffer, scheme: number): LeafDetails => {
  const tbs = AsnParser.parse(der,Certificate).tbsCertificate
  const san = tbs.extensions!.find(e => e.extnID === '2.5.29.17')!
  return {subjectName:tbs.subject.flat().find(a => a.type === '2.5.4.3')?.value.toString() ?? '',issuer:'',serverSignatureAlgorithm:scheme,
    sanList:AsnParser.parse(san.extnValue.buffer,SubjectAlternativeName).map(n => n.dNSName!),
    validFrom:tbs.validity.notBefore.getTime().getTime()/1000,validTo:tbs.validity.notAfter.getTime().getTime()/1000}
}
const inspect = (der: ArrayBuffer, scheme = 0x904, list = signers) =>
  candidateChain([Buffer.from(der).toString('base64')],detailsOf(der,scheme),noChain(),undefined,undefined,list)

test('cosignatures of every position in aligned subtrees verify against an independent tree', async () => {
  for (const [start,size] of [[0,1],[0,2],[0,3],[0,5],[0,7],[8,6],[8,8]])
    for (let at = 0; at < size; at++)
      assert.equal(await verifyMtc(issue({start,size,at}),signers),'cosigned',`${start}+${size} at ${at}`)
  // Large positions exceed JavaScript's 32-bit operators.
  assert.equal(await verifyMtc(issue({start:2**40,size:5,at:4}),signers),'cosigned')
  assert.equal(await verifyMtc(issue({extensions:Buffer.from('00070001ab','hex')}),signers),'cosigned')
})

test('cosigned evidence needs the listed CA and a usable mirror from another operator', async () => {
  const good = issue({size:3,at:1})
  assert.equal(await verifyMtc(good,signers),'cosigned')
  for (const by of [[ids.ca],[ids.mirror],[ids.ca,ids.sibling]])
    assert.equal(await verifyMtc(issue({by}),signers),undefined,by.join())
  for (const list of [
    {...signers,issuers:{}}, {...signers,mirrors:{}},
    {...signers,issuers:{[ids.ca]:signer(ids.mirror,['A'])}},
    {...signers,mirrors:{[ids.mirror]:signer(ids.ca,['B'])}},
    {...signers,mirrors:{[ids.mirror]:signer(ids.mirror,['C','A'])}},
    {...signers,mirrors:{[ids.mirror]:signer(ids.mirror,['B'],Date.UTC(2100,0))}}
  ]) assert.equal(await verifyMtc(good,list),undefined)
  assert.equal(await verifyMtc(issue({wrongHash:true}),signers),undefined)
  assert.equal(await verifyMtc(issue({wrongLog:true}),signers),undefined)
  // Change the validity, the proof and the signature without breaking the encoding.
  const edits: ((c: Certificate) => void)[] = [
    c => { c.tbsCertificate.validity.notAfter.utcTime = new Date(Date.UTC(2049,0)) },
    c => { c.tbsCertificate.subjectPublicKeyInfo.subjectPublicKey = buffer(new Uint8Array(1312)) },
    c => { const b = new Uint8Array(c.signatureValue); b[20] ^= 1; c.signatureValue = buffer(b) },
    c => { const b = new Uint8Array(c.signatureValue); b[b.length-100] ^= 1; c.signatureValue = buffer(b) }
  ]
  for (const edit of edits) {
    const c = AsnParser.parse(good,Certificate)
    edit(c)
    const der = AsnSerializer.serialize(c)
    assert.equal(parseDer(der,'leaf').mtc?.format,'current')
    assert.equal(await verifyMtc(der,signers),undefined)
  }
  assert.equal(await verifyMtc(new ArrayBuffer(4),signers),undefined)
})

test('a verified or landmark MTC gives an estimated green cell but never green authentication', async () => {
  const context = {evidence:'network' as const,secure:true,broken:false,plain:false,verifiedPath:false}
  const axes = {group:exchange('X25519MLKEM768'),handshake:signature(0x904),cipher:symmetric('AES_256_GCM')}
  for (const [der,reason,evidence] of [[issue(),'mtcCosigned','cosigned'],[issue({by:[]}),'mtcLandmark','landmark']] as const) {
    const candidate = await inspect(der)
    assert.equal(candidate.certs[0].mtc?.format !== 'unrecognized' && candidate.certs[0].mtc?.evidence,evidence)
    const chain = chainAxis(noChain(),candidate)
    assert.deepEqual(chain,{status:'pqc',estimated:true,reason})
    const all = {...axes,chain}
    assert.equal(iconFor({axes:all,context}),'gggg')
    assert.equal(authentication(all,context),'yellow')
    assert.equal(verdict(all,context),'yellow')
    // The landmark case depends on Chrome having accepted the connection.
    assert.equal(iconFor({axes:all,context:{...context,secure:false}}),'ggyg')
    assert.equal(chainAxis(noChain('ambiguous'),candidate).status,'unknown')
    // @ts-expect-error Exercise rejection of an inconsistent candidate even with valid proof evidence.
    assert.equal(chainAxis(noChain(),{...candidate,reason:'chainChanged'}).status,'unknown')
  }
})

test('an unlisted signer, conflicting connection or missing ML-DSA support leaves a post-quantum MTC yellow', async t => {
  const der = issue()
  const unknown = async (chain: Awaited<ReturnType<typeof inspect>>, reason = 'mtcReference') =>
    assert.deepEqual([chainAxis(noChain(),chain).status,chainAxis(noChain(),chain).reason],['unknown',reason])
  await unknown(await inspect(der,0x904,{issuers:{},mirrors:{}}))
  await unknown(await inspect(issue({by:[]}),0x904,{issuers:{},mirrors:{}}))
  await unknown(await inspect(der,0x403),'leafMismatch')
  await unknown(await candidateChain([Buffer.from(der).toString('base64')],detailsOf(der,0x904),noChain(),
    undefined,'parallelLeaf',signers),'connectionConflict')
  t.mock.method(crypto.subtle,'importKey',async () => { throw new DOMException('Unrecognized name','NotSupportedError') })
  await unknown(await inspect(der))
})

// Public certificates served by the CAs' test sites on 2026-12-19. They check
// the implementation against signatures it did not produce.
test('certificates issued by two public test CAs verify with their published keys', async () => {
  const published: Signers = JSON.parse(read('mtc-signers.json').toString())
  const mldsa = buffer(read('mtc-mldsa.der')), ec = buffer(read('mtc-ec.der'))
  assert.deepEqual(parseDer(mldsa,'leaf').mtc,{format:'current',nodes:0,cosignatures:2})
  assert.deepEqual(parseDer(ec,'leaf').mtc,{format:'current',nodes:7,cosignatures:4})
  assert.equal(await verifyMtc(mldsa,published),'cosigned')
  assert.equal(await verifyMtc(ec,published),'cosigned')
  const own = {'52580.200109.3.1500':published.mirrors['52580.200109.3.1500']}
  assert.equal(await verifyMtc(ec,{...published,mirrors:own}),undefined)
  assert.equal(chainAxis(noChain(),await inspect(mldsa,0x904,published)).reason,'mtcCosigned')
  // Valid post-quantum issuer signatures cannot offset a classical server key.
  assert.deepEqual(chainAxis(noChain(),await inspect(ec,0x503,published)),
    {status:'classical',estimated:true,reason:'mtcClassicEstimate'})
})

test('the bundled list contains only complete ML-DSA-44 signer entries', () => {
  assert.match(bundled.version,/^\d+\.\d+\.\d+$/)
  for (const list of [bundled.issuers,bundled.mirrors]) {
    const entries = Object.entries(list as Signers['issuers'])
    assert.ok(entries.length)
    for (const [id,s] of entries) {
      assert.match(id,/^\d+(\.\d+)+$/)
      assert.ok(s.operators.length && s.operators.every(Boolean) && Number.isSafeInteger(s.from))
      const key = Buffer.from(s.key,'base64')
      assert.equal(key.length,1334)
      assert.equal(key.subarray(0,22).toString('hex'),'30820532300b06096086480165030403110382052100')
    }
  }
})
