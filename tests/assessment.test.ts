import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AlgorithmIdentifier } from '@peculiar/asn1-x509'
import { iconFor } from '../src/presentation.ts'
import { algorithm, chainAxis, parseDer, referenceChain, type Cert } from '../src/certificates.ts'
import { absent, authentication, exchange, signature, symmetric, verdict, type Axis } from '../src/assessment.ts'

test('classify exact group names, TLS codes and explicit AEAD modes only', () => {
  assert.deepEqual(['X25519MLKEM768','X25519','P-256','X25519Kyber768Draft00','fakeMLKEM',undefined]
    .map(n => exchange(n).status), ['hybrid','classical','classical','draft','unknown','unknown'])
  assert.deepEqual([0x403,0x804,0x807,0x808,0x904,0x91c,0x91d,0x907,0,undefined].map(n => signature(n).status),
    ['classical','classical','classical','classical','pqc','pqc','unknown','unknown','unknown','unknown'])
  assert.match(signature(0x905).name!, /ML-DSA-65.*0x0905/)
  assert.deepEqual(['AES_128_GCM','AES-256-GCM','CHACHA20_POLY1305','RC4','3DES','NULL','AES',undefined]
    .map(n => symmetric(n).status), ['adequate','strong','strong','weak','weak','clear','unknown','unknown'])
  assert.equal(symmetric('CHACHA20_POLY1305').reason, 'chacha')
})

const pq: Axis = {status:'pqc', name:'ML-DSA-44', reason:'pqAlgorithm'}
const old = exchange('X25519')
const context = {evidence:'network', secure:true, verifiedPath:true, broken:false, plain:false} as const
const axes = {group:exchange('X25519MLKEM768'), handshake:{...pq,tlsSpec:'published' as const}, chain:pq, cipher:symmetric('AES_128_GCM')}
test('post-quantum handshake cell is independent of the TLS specification and verified path', () => {
  for (const [start,count,spec] of [[0x904,3,'rfcQueue'],[0x911,12,'draft']] as const) {
    for (let code = start; code < start+count; code++) {
      const handshake = signature(code)
      assert.equal(handshake.tlsSpec,spec)
      assert.equal(iconFor({axes:{...axes,handshake,chain:absent()},context}),'ggyg')
      assert.equal(authentication({...axes,handshake},context),'yellow')
      assert.equal(verdict({...axes,handshake},context),'yellow')
    }
    assert.equal(signature(start-1).status,'unknown')
    assert.equal(signature(start+count).status,'unknown')
  }
  assert.equal(authentication({...axes,handshake:pq},context),'yellow')
})
test('all combinations of successful, negative and incomplete observations, with provenance', () => {
  for (const group of [axes.group,old,absent(),exchange('X25519Kyber768Draft00')])
    for (const handshake of [axes.handshake,old,absent(),signature(0x904)])
      for (const chain of [pq,old,absent()])
        for (const cipher of [axes.cipher,symmetric('AES_256_GCM'),symmetric('RC4'),absent()]) {
          const a = {group, handshake, chain, cipher}
          const statuses = Object.values(a).map(x => x.status)
          const expected = statuses.some(s => s === 'classical' || s === 'weak') ? 'red'
            : statuses.some(s => s === 'unknown' || s === 'draft') || handshake.tlsSpec !== 'published' ? 'yellow' : 'green'
          assert.equal(verdict(a,context), expected)
          assert.equal(verdict(a,{...context,evidence:'cache'}), 'yellow')
        }
  assert.equal(verdict(axes,{...context,verifiedPath:false}), 'yellow')
  assert.equal(verdict(axes,{...context,secure:false}), 'yellow')
  assert.equal(verdict(axes,{...context,broken:true}), 'red')
  assert.equal(verdict(axes,{...context,plain:true}), 'red')
  assert.equal(authentication({...axes,handshake:old},context), 'red')
  assert.equal(authentication({...axes,handshake:signature()},context), 'yellow')
})

const fixture = (name: string) => Uint8Array.from(readFileSync(`tests/fixtures/${name}.der`)).buffer
test('DER: key and signature, PSS parameters, unknown OID and invalid DER', () => {
  const ec = parseDer(fixture('ec'),'leaf')
  assert.equal(ec.key.name, 'EC')
  assert.equal(ec.signature.name, 'ECDSA SHA-256')
  assert.equal(parseDer(fixture('rsa'),'leaf').key.name, 'RSA')
  assert.match(parseDer(fixture('pss'),'leaf').signature.name!, /RSA-PSS SHA-256.*MGF1 SHA-256.*32/)
  const ml = parseDer(fixture('ml-dsa-44'),'leaf')
  assert.equal(ml.key.name, pq.name)
  assert.equal(ml.signature.status, 'pqc')
  assert.equal(algorithm(new AlgorithmIdentifier({algorithm:'1.2.3.4'}),true).status, 'unknown')
  assert.equal(algorithm(new AlgorithmIdentifier({algorithm:'2.16.840.1.101.3.4.3.17',parameters:null}),true).reason,'badParams')
  assert.equal(parseDer(new ArrayBuffer(8),'leaf').key.reason,'invalidDer')
  assert.equal(parseDer(undefined,'leaf').key.reason,'noDer')
})

test('require response binding, verified issuer keys and matching signatures, excluding root self-signature', () => {
  const leaf: Cert = {role:'leaf', key:pq, signature:pq}
  const ca: Cert = {role:'intermediate', key:pq, signature:pq}
  const root: Cert = {role:'anchor', key:pq, signature:old}
  const path = (...certs: Cert[]) => chainAxis({source:'web',scope:'verified',certs}).status
  assert.equal(path(leaf,ca,root),'pqc')
  assert.equal(path(leaf,{...ca,key:old},root),'classical')
  assert.equal(path(leaf,ca,{...root,key:old}),'classical')
  assert.equal(path(leaf,{...ca,signature:old},root),'classical')
  assert.equal(path(leaf,{...ca,key:{...pq,name:'ML-DSA-87'}},root),'unknown')
  assert.equal(path(leaf,ca),'unknown')
  assert.equal(chainAxis({source:'web',scope:'partial',certs:[leaf,{...ca,key:old}]}).status,'unknown')
  assert.equal(chainAxis({source:'web',scope:'leafOnly',certs:[{...leaf,key:old}]}).status,'classical')
  const ref = referenceChain([Buffer.from(fixture('rsa')).toString('base64')])
  assert.equal(ref.certs[0].key.status,'classical')
  assert.equal(chainAxis(ref).status,'unknown')
})
