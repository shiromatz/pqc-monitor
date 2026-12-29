import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AsnParser, AsnSerializer, OctetString } from '@peculiar/asn1-schema'
import { AlgorithmIdentifier, Certificate, Extension, Extensions } from '@peculiar/asn1-x509'
import type { Protocol } from 'devtools-protocol'
import { ChainProbe } from '../src/chain-probe.ts'
import { iconFor } from '../src/presentation.ts'
import { mtcTarget, readMtcLog } from '../src/netlog.ts'
import type { Observation } from '../src/page.ts'
import { algorithm, candidateChain, chainAxis, noChain, parseDer, type Cert, type Chain } from '../src/certificates.ts'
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

test('static RSA requires the TLS 1.2 exchange field and AES-CBC stays unconfirmed', () => {
  assert.deepEqual(exchange(undefined,'RSA','TLS 1.2'),{status:'classical',name:'RSA',reason:'staticRsa'})
  for (const value of ['ECDHE_RSA','DHE_RSA','RSA_PSK','rsa','RSA-PSS',undefined])
    assert.equal(exchange(undefined,value,'TLS 1.2').status,'unknown')
  for (const protocol of ['TLS 1.3','QUIC',undefined])
    assert.equal(exchange(undefined,'RSA',protocol).status,'unknown')
  assert.equal(exchange('unlisted','RSA','TLS 1.2').reason,'unlisted')
  assert.equal(exchange('X25519','ECDHE_RSA','TLS 1.2').name,'X25519')
  for (const name of ['AES_128_CBC','AES-128-CBC','AES_256_CBC','AES-256-CBC'])
    assert.deepEqual(symmetric(name),{status:'unknown',reason:'aesCbc',name})
  assert.equal(symmetric('AES_128_CBC_SHA256').reason,'unlisted')
  assert.equal(symmetric('3DES_EDE_CBC').status,'weak')
})

const pq: Axis = {status:'pqc', name:'ML-DSA-44', reason:'pqAlgorithm'}
const old = exchange('X25519')
const context = {evidence:'network', secure:true, verifiedPath:true, broken:false, plain:false} as const
const axes = {group:exchange('X25519MLKEM768'), handshake:{...pq,tlsSpec:'published' as const}, chain:pq, cipher:symmetric('AES_128_GCM')}
test('standalone ML-KEM requires exact TLS 1.3 or QUIC names and publication for overall green',()=>{
  for (const name of ['MLKEM512','MLKEM768','MLKEM1024']) {
    const group = exchange(name,undefined,'TLS 1.3')
    assert.deepEqual(group,{name,status:'pqc',reason:'pqAlgorithm',tlsSpec:'rfcQueue'})
    assert.deepEqual(exchange(name,undefined,'QUIC'),group)
    assert.equal(iconFor({axes:{...axes,group},context}),'gggg')
    assert.equal(verdict({...axes,group},context),'yellow')
    assert.equal(verdict({...axes,group:{...group,tlsSpec:'published'}},context),'green')
    assert.equal(verdict({...axes,group,handshake:old},context),'red')
    for (const protocol of ['TLS 1.2','h3','quic',undefined])
      assert.equal(exchange(name,undefined,protocol).status,'unknown')
  }
  for (const name of ['mlkem768','MLKEM768X25519','MLKEM256','ML-KEM-512'])
    for (const protocol of ['QUIC','TLS 1.3']) assert.equal(exchange(name,undefined,protocol).status,'unknown')
})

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
  assert.equal(authentication({...axes,chain:{...pq,estimated:true}},context),'yellow')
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
  const leaf = parseDer(fixture('ml-dsa-44'),'leaf')
  const ca: Cert = {...leaf, role:'intermediate'}
  const root: Cert = {role:'anchor', key:leaf.key, signature:old}
  const mlDsa87 = algorithm(new AlgorithmIdentifier({algorithm:'2.16.840.1.101.3.4.3.19'}),true)
  const path = (...certs: Cert[]) => chainAxis({source:'web',scope:'verified',certs}).status
  assert.equal(path(leaf,ca,root),'pqc')
  assert.equal(path(leaf,{...ca,key:old},root),'classical')
  assert.equal(path(leaf,ca,{...root,key:old}),'classical')
  assert.equal(path(leaf,{...ca,signature:old},root),'classical')
  assert.equal(path(leaf,{...ca,key:mlDsa87},root),'unknown')
  assert.equal(path(leaf,ca),'unknown')
  assert.equal(path(leaf,{...ca,role:'unspecified',key:old},root),'unknown')
  assert.equal(chainAxis({source:'web',scope:'partial',certs:[leaf,{...ca,key:old}]}).status,'unknown')
  assert.equal(chainAxis({source:'web',scope:'leafOnly',certs:[{...leaf,key:old}]}).status,'classical')
  const ref:Chain = {source:'reference',scope:'partial',certs:[parseDer(fixture('rsa'),'unspecified')]}
  assert.equal(ref.certs[0].key.status,'classical')
  assert.equal(chainAxis(ref).status,'unknown')
})

test('estimates require a coherent path or matching evidence of a classical server key', async () => {
  for (const [fixtureName,scheme,color] of [['ml-dsa-44',0x904,'gggg'],['ec',0x403,'ggrr']] as const) {
    const leaf = AsnParser.parse(fixture(fixtureName),Certificate)
    const root = AsnParser.parse(fixture(fixtureName),Certificate)
    const encoded = (c:Certificate) => Buffer.from(AsnSerializer.serialize(c)).toString('base64')
    const extension = (extnID:string,hex:string) =>
      new Extension({extnID,extnValue:new OctetString(Uint8Array.from(Buffer.from(hex,'hex')).buffer)})
    leaf.tbsCertificate.extensions = new Extensions([extension('2.5.29.17','3011820f666978747572652e696e76616c6964')])
    const tbs = leaf.tbsCertificate
    const details = {subjectName:'fixture.invalid',issuer:'fixture.invalid',sanList:['fixture.invalid'],
      validFrom:tbs.validity.notBefore.getTime().getTime()/1000,validTo:tbs.validity.notAfter.getTime().getTime()/1000,
      serverSignatureAlgorithm:scheme}
    const inspect = async (code:number) => chainAxis(noChain(),await candidateChain(
      [encoded(leaf),encoded(root)],{...details,serverSignatureAlgorithm:code},noChain()))
    assert.equal((await inspect(scheme)).status,'unknown')
    root.tbsCertificate.extensions = new Extensions([extension('2.5.29.19','30030101ff')])
    const chain = await inspect(scheme)
    const item = {axes:{...axes,chain,handshake:signature(scheme)},context:{...context,verifiedPath:false}}
    assert.equal(chain.estimated,true)
    assert.equal(iconFor(item),color)
    assert.equal(authentication({...axes,chain},item.context),'yellow')
    for (const code of [0,0x905]) assert.equal((await inspect(code)).status,'unknown')
    const overlap = async (id:number, cached:boolean, sanList = details.sanList) => {
      const result = Promise.withResolvers<Chain | undefined>()
      const probe = new ChainProbe(async () => [encoded(leaf),encoded(root)],details,false,result.resolve,() => {})
      const other = {connectionId:id,securityState:'secure',securityDetails:{...details,sanList}}
      probe.conflict(other as unknown as Protocol.Network.Response,cached)
      probe.commit()
      probe.matched(noChain(),true)
      return result.promise
    }
    for (const [id,cached,reason] of [[2,false,'parallelLeaf'],[0,true,'cachedLeaf']] as const) {
      const candidate = await overlap(id,cached)
      const axis = chainAxis(noChain(),candidate)
      assert.equal(candidate?.estimate,undefined)
      assert.equal(axis.status,fixtureName === 'ec' ? 'classical' : 'unknown')
      assert.equal(axis.reason,fixtureName === 'ec' ? reason : 'connectionConflict')
      if (fixtureName === 'ec') {
        assert.equal(axis.estimated,true)
        assert.equal(candidate?.scope,'leafOnly')
        assert.equal(candidate?.certs.length,1)
      }
      assert.equal((await overlap(id,cached,['wrong.invalid']))?.reason,'connectionConflict')
    }
    assert.equal((await overlap(0,false))?.reason,'connectionConflict')
    const one = await candidateChain([encoded(leaf)],details,noChain())
    assert.equal(chainAxis(noChain(),one).reason,fixtureName === 'ec' ? 'partialLeaf' : 'partialPath')
    root.tbsCertificate.issuer[0][0].value.utf8String = 'other.invalid'
    const partial = await inspect(scheme)
    assert.equal(partial.status,fixtureName === 'ec' ? 'classical' : 'unknown')
    assert.equal(partial.reason,fixtureName === 'ec' ? 'partialLeaf' : 'partialPath')
    assert.equal((await inspect(0)).status,'unknown')
  }
})

// Synthetic encoding only. No signature or trust assertion is needed.
const mtcOid = '1.3.6.1.5.5.7.6.67'
const oldMtcOid = '1.3.6.1.4.1.44363.47.0'
const subtree = '0000' + '000000000000' + '000000000001' + '0000'
function mtcDer(proof: string, legacy = false, edit?: (c: Certificate) => void) {
  const c = AsnParser.parse(fixture('ml-dsa-44'),Certificate)
  const tbs = c.tbsCertificate
  const algorithm = legacy ? oldMtcOid : mtcOid
  c.signatureAlgorithm = new AlgorithmIdentifier({algorithm})
  tbs.signature = new AlgorithmIdentifier({algorithm})
  tbs.serialNumber = Uint8Array.of(1,0,0,0,0,0,0).buffer
  const issuer = tbs.issuer[0][0]
  issuer.type = legacy ? '1.3.6.1.4.1.44363.47.1' : '1.3.6.1.5.5.7.25.3'
  issuer.value.utf8String = legacy ? '32473.1' : undefined
  issuer.value.anyValue = legacy ? undefined : Uint8Array.of(13,4,129,253,89,1).buffer
  c.signatureValue = Uint8Array.from(Buffer.from(proof,'hex')).buffer
  edit?.(c)
  return AsnSerializer.serialize(c)
}

test('MTC proof formats are independent of the leaf algorithm, verified path and signature schemes', async () => {
  const der = mtcDer(subtree+'000000')
  const leaf = parseDer(der,'leaf')
  assert.deepEqual(leaf.mtc,{format:'current',nodes:0,cosignatures:0})
  assert.equal(leaf.key.status,'pqc')
  assert.equal(leaf.signature.status,'unknown')
  const one = parseDer(mtcDer(subtree+'00000501010001ab'),'leaf')
  assert.deepEqual(one.mtc,{format:'current',nodes:0,cosignatures:1})
  const legacy = parseDer(mtcDer(subtree+'000501010001ab',true),'leaf')
  assert.deepEqual(legacy.mtc,{format:'experimental',nodes:0,cosignatures:1})
  const anchor: Cert = {role:'anchor',key:old,signature:old}
  const chain: Chain = {source:'web',scope:'verified',certs:[leaf,anchor]}
  assert.equal(chainAxis(chain).reason,'mtcUnverified')
  assert.equal(chainAxis({...chain,certs:[{...leaf,key:old}]}).reason,'classicLeaf')
  assert.equal(iconFor({axes:{...axes,chain:chainAxis(chain)},context}),'ggyg')
  const c = AsnParser.parse(der,Certificate).tbsCertificate
  const details = {subjectName:'fixture.invalid',issuer:'',sanList:[],
    validFrom:c.validity.notBefore.getTime().getTime()/1000,validTo:c.validity.notAfter.getTime().getTime()/1000}
  const encoded = [Buffer.from(der).toString('base64')]
  const reference = await candidateChain(encoded,details,noChain())
  assert.equal(reference.reason,'leafMismatch')
  assert.equal(reference.certs[0].mtc?.format,'current')
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256',der)).toString('hex')
  const matched = await candidateChain(encoded,details,{source:'web',scope:'leafOnly',certs:[{...leaf,fingerprint:hash}]})
  assert.equal(matched.match,'fingerprint')
  assert.equal(matched.estimate,undefined)
  assert.equal(chainAxis(matched).status,'unknown')
  const classic = {...leaf,key:old}
  const mtc: Chain = {source:matched.source,scope:matched.scope,match:matched.match,
    certs:[classic],estimate:'classical',eligible:true}
  assert.equal(chainAxis(noChain(),mtc).reason,'mtcClassicEstimate')
  // @ts-expect-error Deliberately omit the rejection reason to exercise the runtime guard.
  assert.equal(chainAxis(noChain(),{...mtc,eligible:false}).status,'unknown')
  assert.equal(chainAxis(noChain('ambiguous'),mtc).status,'unknown')
  // @ts-expect-error A rejection must override a contradictory eligibility flag at runtime.
  assert.equal(chainAxis(noChain(),{...mtc,reason:'chainChanged'}).status,'unknown')
})

test('NetLog targets require an observed secure response and a consistent MTC fingerprint', async () => {
  const der = mtcDer(subtree+'000000')
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256',der)).toString('hex')
  const leaf = parseDer(der,'leaf',hash.match(/../g)!.join(':').toUpperCase())
  const item: Observation = {role:'main',origin:'https://fixture.invalid',at:1200,connectionId:31,axes,
    context:{...context,verifiedPath:false},chain:{source:'web',scope:'leafOnly',certs:[leaf]},
    overall:'yellow',auth:'yellow'}
  assert.equal(mtcTarget(item)?.fingerprint,hash)
  assert.equal(mtcTarget({...item,role:'resource'}),undefined)
  assert.equal(mtcTarget({...item,context:{...context,evidence:'cache'}}),undefined)
  assert.equal(mtcTarget({...item,connectionId:undefined}),undefined)
  const candidate: Chain = {source:'reference',scope:'leafOnly',certs:[leaf]}
  assert.deepEqual(mtcTarget({...item,chain:noChain(),candidate}),mtcTarget(item))
  const other = parseDer(undefined,'leaf','0'.repeat(64))
  assert.equal(mtcTarget({...item,chain:{...item.chain,certs:[other]},candidate}),undefined)
})

test('NetLog follows the exact socket and verified path and separates valid from qualifying signers', async () => {
  const der = mtcDer(subtree+'00001201010001ab01020001cd0481fd59010001ef')
  const fingerprint = Buffer.from(await crypto.subtle.digest('SHA-256',der)).toString('hex')
  const cert = {certificates:['-----BEGIN CERTIFICATE-----\n'+Buffer.from(der).toString('base64')+'\n-----END CERTIFICATE-----']}
  const target = {origin:'https://fixture.invalid',at:1200,connectionId:31,fingerprint}
  const source = (id:number,type:number) => ({id,type})
  const req = source(20,1), stream = source(25,2), socket = source(31,3), job = source(40,4), task = source(-5,5)
  const logSourceType = {URL_REQUEST:1,HTTP_STREAM_JOB:2,SOCKET:3,CERT_VERIFIER_JOB:4,CERT_VERIFIER_TASK:5}
  const logEventTypes: Record<string,number> = {}
  const entry = (src:typeof req,name:string,params:object,phase = 0) => ({
    source:src,type:logEventTypes[name] ??= Object.keys(logEventTypes).length,phase,time:'200',params})
  const events = [
    entry(req,'URL_REQUEST_START_JOB',{request_type:'main frame',url:target.origin+'/'},1),
    entry(req,'HTTP_STREAM_REQUEST_BOUND_TO_JOB',{source_dependency:stream}),
    entry(stream,'SOCKET_POOL_BOUND_TO_SOCKET',{source_dependency:socket}),
    entry(socket,'SSL_CERTIFICATES_RECEIVED',cert),
    entry(socket,'CERT_VERIFIER_REQUEST_BOUND_TO_JOB',{source_dependency:job}),
    entry(job,'CERT_VERIFIER_TASK_BOUND',{source_dependency:task}),
    entry(task,'CERT_VERIFY_PROC',{...cert,host:'fixture.invalid'},1),
    entry(task,'CERT_VERIFY_PROC_PATH_BUILDER_DEBUG',{debug:'VerifyMTC: CA signature valid'}),
    entry(task,'CERT_VERIFY_PROC_PATH_BUILT',{...cert,is_valid:true},2),
    entry(task,'CERT_VERIFY_PROC',{cert_status:0,verified_cert:cert},2),
    entry(req,'HTTP_TRANSACTION_READ_RESPONSE_HEADERS',{})
  ]
  const verified_cosigners = [{id:'1',status:'same operator as CA'},{id:'2',status:'satisfies policy'}]
  const policy = (reason:string,signers = verified_cosigners) => entry(task,'CERT_MTC_COSIGNER_POLICY_CHECKED',
    {is_valid:true,reason,verified_cosigners:signers})
  const good = policy('mirror policy satisfied')
  const log = (...extra:typeof events) => JSON.stringify({
    constants:{timeTickOffset:'1000',logEventTypes,logSourceType},events:[...events,...extra]})
  assert.deepEqual(await readMtcLog(log(good),target),{decision:'mirrorSatisfied',caVerified:true,caId:'32473.1',
    signers:[{id:'1',status:'sameOperator'},{id:'2',status:'mirrorAccepted'}]})
  assert.deepEqual(await readMtcLog(log(policy('old SignerSet',[])),target),
    {decision:'mirrorBypassed',caVerified:true,caId:'32473.1',signers:[]})
  for (const missing of [log(),log(good,good),log({...good,source:source(-6,5)}),
    log(policy('mirror policy satisfied',[])),log(good,events[8]),
    log(policy('mirror policy satisfied',[{id:'3',status:'satisfies policy'}]))])
    assert.deepEqual(await readMtcLog(missing,target),{error:'logNoPolicy'})
  for (const change of [{origin:'https://other.invalid'},{at:1400},{connectionId:32},{fingerprint:'0'.repeat(64)}])
    assert.deepEqual(await readMtcLog(log(good),{...target,...change}),{error:'logMismatch'})
  assert.deepEqual(await readMtcLog('{',target),{error:'logInvalid'})
})

test('MTC structure rejects bad framing, ordering and identifier mismatches without dropping the key', () => {
  const valid = subtree+'000000'
  const malformed = [
    mtcDer(valid+'00'),mtcDer(valid.slice(0,-2)),mtcDer(valid,true),
    mtcDer(subtree+'0000080101000001010000'),mtcDer(subtree+'0000080102000001010000'),
    mtcDer(subtree+'00000401800000'),mtcDer(subtree+'000003000000'),
    mtcDer('00080001000000010000'+valid.slice(4)),
    mtcDer(valid,false,c => { c.signatureAlgorithm.parameters = null }),
    mtcDer(valid,false,c => { c.tbsCertificate.signature.algorithm = oldMtcOid }),
    mtcDer(valid,false,c => { c.tbsCertificate.issuer[0][0].type = '2.5.4.3' }),
    mtcDer(valid,false,c => { c.tbsCertificate.serialNumber = Uint8Array.of(0,128,0,0,0,0,0).buffer }),
    mtcDer(valid,false,c => { c.tbsCertificate.serialNumber = Uint8Array.of(1,0,0,0,0,0,1).buffer })
  ]
  for (const der of malformed) {
    const leaf = parseDer(der,'leaf')
    assert.equal(leaf.mtc?.format,'unrecognized')
    assert.equal(leaf.signature.reason,'mtcMalformed')
    assert.equal(leaf.key.status,'pqc')
    assert.equal(chainAxis({source:'web',scope:'leafOnly',certs:[leaf]}).status,'unknown')
  }
  // The rightmost leaf of a three-entry subtree has only one sibling.
  const proof = '00000000000000000000000000030020'+'00'.repeat(32)+'000000'
  const right = mtcDer(proof,false,c => { c.tbsCertificate.serialNumber = Uint8Array.of(1,0,0,0,0,0,2).buffer })
  assert.deepEqual(parseDer(right,'leaf').mtc,{format:'current',nodes:1,cosignatures:0})
})
