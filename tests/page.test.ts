import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { X509Certificate } from 'node:crypto'
import { AsnParser, AsnSerializer } from '@peculiar/asn1-schema'
import { Certificate } from '@peculiar/asn1-x509'
import { setImmediate } from 'node:timers/promises'
import type { Protocol } from 'devtools-protocol'
import { Page } from '../src/page.ts'
import { peer, RecentEstimate } from '../src/chain-probe.ts'
import { FaviconHold } from '../src/favicon.ts'
import { Collector, limit } from '../src/collector.ts'
import { candidateChain, chainAxis, noChain, parseDer, type Chain } from '../src/certificates.ts'
import { Sessions, type Driver } from '../src/sessions.ts'
import type { RetryState } from '../src/retry-policy.ts'
import { DocumentHistory, summarize, type Summary } from '../src/summary.ts'

const url = 'https://example.org/a?token=private'
const frame = (loaderId: string) => ({id:'root',loaderId,url} as Protocol.Page.Frame)
const request = (loaderId: string, requestId='1', type='Document') => ({
  requestId, loaderId, type, frameId:'root', wallTime:Date.now()/1000,
  request:{url,postData:'secret',headers:{Authorization:'secret'}}
} as unknown as Protocol.Network.RequestWillBeSentEvent)
const response = (loaderId: string, requestId='1', group='X25519MLKEM768') => ({
  requestId, loaderId, type:'Document', frameId:'root',
  response:{url,status:200,securityState:'secure',protocol:'h3',headers:{Cookie:'secret'},
    securityDetails:{keyExchangeGroup:group,cipher:'AES_128_GCM',protocol:'TLS 1.3'}}
} as unknown as Protocol.Network.ResponseReceivedEvent)
function page(securityInfo=false) {
  const p = new Page(() => {},securityInfo)
  p.commit(frame('a'))
  return p
}

test('main response before or after commit, stale loader, BFCache, subframes and child ID reuse', () => {
  const p = page()
  try {
    p.request('',request('b'))
    p.response('',response('b'))
    assert.equal(p.snapshot.main,undefined)
    p.commit(frame('b'))
    const main = () => p.snapshot.main!
    assert.equal(main().overall,'yellow')
    p.children.add('child')
    p.request('child',request('b','2'))
    p.request('',request('b','2','Fetch'))
    p.response('child',response('b','2','X25519'))
    p.response('',response('b','2'))
    p.frames.set('sub','f')
    p.request('',{...request('f','3'),frameId:'sub'})
    p.response('',{...response('f','3','X25519'),frameId:'sub'})
    assert.deepEqual(p.snapshot.rows.map(r=>r.item.role),['frame','resource'])
    assert.equal(p.snapshot.rows[0].count,2)
    assert.equal(main().overall,'yellow')
    main().overall = 'green'
    p.start('c',Date.now())
    p.beforeNavigate(Date.now()+2)
    assert.equal(p.loader,'c')
    assert.equal(p.snapshot.main,undefined)
    assert.equal(p.snapshot.rows.length,0)
    p.request('',request('c'))
    p.commit(frame('c'))
    p.commit(frame('b'))
    p.response('',response('c','1','P-256'))
    assert.equal(main().overall,'red')
    p.commit(frame('b'),true)
    assert.equal(p.snapshot.main,undefined)
    assert.equal(p.missingReason,'restored')
    p.response('',liveResponse('b'))
    assert.equal(p.snapshot.main,undefined)
  } finally { p.cancelTimers() }
})

function liveResponse(loader: string) {
  const event = response(loader)
  event.response.responseTime = Date.now()
  event.response.connectionId = 5
  return event
}

test('history requires an exact document ID and a BFCache signal in either order',()=>{
  for (const first of [true,false]) {
    const p = new Page(()=>{},false,new DocumentHistory())
    try {
      p.commit(frame('a'))
      p.documentId = 'first'
      p.request('',request('a'))
      p.response('',liveResponse('a'))
      const initial = p.snapshot.main!
      p.start('b',Date.now())
      p.commit(frame('b'))
      p.documentId = 'second'
      assert.equal(p.snapshot.main,undefined)
      if (first) p.documentId = 'first'
      p.commit(frame('a'),true)
      if (!first) {
        assert.equal(p.snapshot.main,undefined)
        p.documentId = 'first'
      }
      const result = p.displayed
      assert.equal(result.restored,true)
      assert.equal(result.main?.at,initial.at)
      assert.deepEqual(result.main?.axes,initial.axes)
      assert.equal(result.main?.connectionId,undefined)
      p.commit(frame('c'),true)
      p.documentId = 'same-url-different-document'
      assert.equal(p.snapshot.main,undefined)
    } finally { p.cancelTimers() }
  }
})

test('session history stays bounded and isolated by tab and committed document',async()=>{
  const store = new Map<number,Summary[]>()
  const s = new Sessions({attach:async()=>{},detach:async()=>{},configure:async()=>{},icon:async()=>{},
    save:async()=>{},saveHistory:async(id,items)=>{store.set(id,items)}})
  await s.set(true)
  const p = page()
  p.request('',request('a'))
  p.response('',liveResponse('a'))
  for (const doc of ['old','one','two','three']) s.history(1).remember(doc,p.snapshot.main!)
  await s.watch(1)
  assert.deepEqual(store.get(1)?.map(item=>item.documentId),['one','two','three'])
  assert.doesNotMatch(JSON.stringify(store.get(1)),/origin|example.org|connectionId|certs|rows|private/)
  await s.suspend(1)
  await s.watch(2)
  s.committed(2,'two','https://example.org')
  assert.equal(s.slots.get(2)?.retained,undefined)
  await s.watch(1)
  s.committed(1,'new','https://example.org')
  assert.equal(s.slots.get(1)?.retained,undefined)
  await s.suspend(1)
  s.restoreProblem(1,'disconnected')
  s.committed(1,'two','https://example.org')
  await s.watch(1)
  assert.equal(s.slots.get(1)?.retained?.historical,true)
  await s.suspend(1)
  await s.set(true,true)
  assert.deepEqual(store.get(1),[])
  p.cancelTimers()
})

test('an uncommitted download, no-content response or cancellation preserves the live document', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const p = page()
  p.request('',request('a'))
  p.response('',response('a'))
  p.documentId = 'visible'
  p.children.add('worker')
  p.frames.set('sub','iframe')
  const original = p.snapshot
  const oldWeb = p.webRequest().web
  let reads = 0
  p.readCertificates = async () => { reads++; return path }
  for (const [index,status] of [200,204,205,0].entries()) {
    const loader = 'cancel'+index
    p.request('',request('a','pending','Fetch'))
    p.beforeNavigate(Date.now()+1)
    p.navigating('root',loader,Date.now())
    assert.equal(p.displayed,original)
    p.request('',request(loader))
    if (status) {
      const r = liveResponse(loader)
      r.response.status = status
      p.response('',r)
    }
    assert.equal(p.webRequest('visible').web,oldWeb)
    p.response('',response('a','pending'))
    p.failed('','1')
    assert.equal(p.snapshot,original)
    assert.equal(p.loader,'a')
    assert.equal(p.documentId,'visible')
    assert.equal(p.frames.get('sub'),'iframe')
    assert.ok(p.hasChild('worker'))
    assert.equal(p.snapshot.issue,undefined)
    p.request('',request('a','later','Fetch'))
    p.response('',response('a','later'))
    p.commit(frame(loader))
    t.mock.timers.tick(350)
    await setImmediate()
    assert.equal(p.snapshot.rows[0].count,2*(index+1))
    assert.equal(p.snapshot.main?.candidate,undefined)
  }
  assert.equal(reads,3)
  p.finish()
})

test('superseded failures cannot restore a different document or mask a committed error', () => {
  const p = page()
  try {
    p.request('',request('a'))
    p.response('',response('a'))
    const old = p.snapshot
    p.request('',request('b','second'))
    p.request('',request('c','third'))
    p.failed('','second')
    assert.equal(p.loader,'c')
    assert.equal(p.displayed,old)
    p.response('',response('c','third','P-256'))
    p.commit(frame('c'))
    p.failed('','third')
    p.response('',response('b','second'))
    assert.equal(p.snapshot.main?.axes.group.name,'P-256')
    p.request('',request('d','error'))
    p.failed('','error',false)
    p.commit({...frame('d'),unreachableUrl:url})
    assert.equal(p.displayed.main,undefined)
    assert.equal(p.snapshot.issue,'failed')
  } finally { p.finish() }
})

test('only the active main request survives a slow response, including optional webRequest matching', t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1e12})
  const wait = (seconds:number) => {
    for (let n=0;n<seconds;n++) t.mock.timers.tick(1000)
  }
  for (const seconds of [20,40]) {
    const p = page(true)
    p.request('',request('b'))
    p.webRequest().web.begin('main',url,Date.now(),true)
    p.request('',request('b','asset','Fetch'))
    p.frames.set('child','sub')
    p.request('',{...request('sub','child'),frameId:'child'})
    wait(seconds)
    assert.equal(p.snapshot.omitted,seconds===40)
    p.webRequest().web.headers('main',url,Date.now(),200,{certificates:[],state:'broken'})
    if (seconds===40) p.commit(frame('b'))
    p.response('',liveResponse('b'))
    if (seconds===20) p.commit(frame('b'))
    t.mock.timers.tick(250)
    assert.equal(p.snapshot.main?.context.evidence,'network')
    assert.equal(p.snapshot.main?.context.broken,true)
    assert.ok(!p.snapshot.main?.responseOnly)
    p.response('',response('b','asset'))
    p.response('',{...response('sub','child'),frameId:'child'})
    assert.equal(p.snapshot.rows.length,seconds===20 ? 2 : 0)
    p.finish()
  }
})

test('a cancelled or superseded slow navigation cannot replace the live assessment', t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1e12})
  const p = page()
  navigation(p)
  p.commit(frame('b'))
  const visible = p.snapshot.main
  p.request('',request('c','cancelled'))
  t.mock.timers.tick(40_000)
  p.failed('','cancelled')
  assert.equal(p.snapshot.main,visible)
  p.request('',request('d','first'))
  t.mock.timers.tick(40_000)
  p.request('',request('e','next'))
  p.response('',response('d','first'))
  p.response('',response('c','cancelled'))
  assert.equal(p.displayed.main,visible)
  p.response('',response('e','next','P-256'))
  p.commit(frame('e'))
  assert.equal(p.snapshot.main?.axes.group.name,'P-256')
  assert.equal(p.snapshot.omitted,false)
  p.finish()
})

test('a delayed main request can still match its current loader but not a retired document', () => {
  const p = page()
  try {
    p.start('b',Date.now())
    const delayed = {...request('b'),wallTime:Date.now()/1000 - 1}
    p.request('',delayed)
    assert.equal(p.missingReason,'requestOnly')
    p.response('',{...liveResponse('b'),requestId:'other'})
    assert.equal(p.settled,false)
    p.response('',response('b'))
    p.commit(frame('b'))
    const actual = p.snapshot.main
    assert.equal(actual?.context.evidence,'network')
    p.request('',request('a'))
    p.response('',response('a','1','X25519'))
    assert.equal(p.snapshot.main,actual)
    p.start('c',Date.now())
    p.response('',liveResponse('b'))
    p.response('child',liveResponse('c'))
    p.response('',{...liveResponse('c'),frameId:'sub'})
    p.response('',{...liveResponse('c'),type:'Fetch'})
    p.commit(frame('c'))
    assert.equal(p.snapshot.main,undefined)
    p.response('',liveResponse('c'))
    const recovered = () => p.snapshot.main
    assert.equal(recovered()?.responseOnly,true)
    assert.equal(recovered()?.axes.group.status,'hybrid')
    assert.equal(recovered()?.axes.chain.status,'unknown')
    assert.equal(recovered()?.context.verifiedPath,false)
    assert.doesNotMatch(JSON.stringify(p.snapshot),/private|secret|headers|Cookie|token/)
    p.start('d',Date.now())
    p.response('',liveResponse('d'))
    p.commit({...frame('d'),url:'https://example.org/other'})
    assert.equal(recovered(),undefined)
    assert.equal(p.missingReason,'unmatchedResponse')
    p.start('e',Date.now())
    p.response('',response('e'))
    p.commit(frame('e'))
    assert.equal(recovered(),undefined)
    p.start('f',Date.now())
    p.response('',liveResponse('f'))
    p.reset()
    p.commit(frame('g'))
    assert.equal(recovered(),undefined)
  } finally { p.cancelTimers() }
})

test('redirects, cache, worker responses, mixed algorithms and privacy', () => {
  const p = page()
  try {
    p.request('',request('b'))
    p.request('',{...request('b'),redirectResponse:response('b','1','X25519').response})
    p.commit(frame('b'))
    p.response('',response('b'))
    assert.equal(p.snapshot.rows[0].item.role,'redirect')
    assert.equal(p.snapshot.main?.overall,'yellow')
    for (const group of ['X25519','X25519MLKEM768','unknown','X25519']) {
      p.request('',request('b','2','Fetch'))
      p.response('',response('b','2',group))
    }
    assert.deepEqual(p.snapshot.rows.map(r=>r.count),[1,2,1,1])
    assert.doesNotMatch(JSON.stringify(p.snapshot),/private|secret|headers|Cookie|token/)
    for (const kind of ['fromDiskCache','fromServiceWorker'] as const) {
      p.request('',request(p.loader))
      const r = response(p.loader,'1','X25519')
      r.response[kind] = true
      let restored = false
      p.restoreWorker = () => { restored = true; p.restoreWorker = undefined }
      if (kind === 'fromServiceWorker') r.response.serviceWorkerResponseSource = 'network'
      p.response('',r)
      assert.equal(restored,true)
      assert.equal(p.snapshot.main?.overall,'yellow')
      assert.equal(p.snapshot.main?.context.evidence,kind==='fromDiskCache'?'cache':'worker')
      if (kind === 'fromServiceWorker') {
        assert.equal(p.snapshot.main?.axes.chain.reason,'workerNetwork')
        assert.equal(p.snapshot.main?.protocol,undefined)
        assert.equal(p.snapshot.main?.axes.group.name,undefined)
        assert.equal(p.snapshot.main?.axes.cipher.name,undefined)
      }
      p.start(kind,Date.now())
      const orphan = liveResponse(kind)
      orphan.response[kind] = true
      if (kind === 'fromServiceWorker') orphan.response.serviceWorkerResponseSource = 'cache-storage'
      p.response('',orphan)
      p.commit(frame(kind))
      if (kind === 'fromServiceWorker') assert.equal(p.snapshot.main?.axes.chain.reason,'workerCache')
      assert.equal(p.snapshot.main?.context.evidence,kind==='fromDiskCache'?'cache':'worker')
      assert.equal(p.snapshot.main?.overall,'yellow')
    }
    p.start('cached',Date.now())
    p.cached('','1')
    p.response('',liveResponse('cached'))
    p.commit(frame('cached'))
    assert.equal(p.snapshot.main?.context.evidence,'cache')
  } finally { p.cancelTimers() }
})

test('prefetch is explicit, cannot supply fresh TLS evidence and ends on a network reload', () => {
  const p = page()
  let reads = 0
  p.readCertificates = async () => { reads++; return [] }
  try {
    for (const loader of ['prefetched','response-only']) {
      p.start(loader,Date.now())
      if (loader==='prefetched') p.request('',request(loader))
      p.cached('','1')
      const r = liveResponse(loader)
      r.response.fromPrefetchCache = true
      r.response.fromDiskCache = true
      p.response('',r)
      p.commit(frame(loader))
      const item = p.snapshot.main!
      assert.equal(item.context.evidence,'prefetch')
      assert.equal(item.axes.group.name,'X25519MLKEM768')
      assert.equal(item.axes.chain.reason,'prefetch')
      assert.equal(item.connectionId,undefined)
      assert.equal(item.candidate,undefined)
      assert.equal(item.auth,'yellow')
      assert.equal(item.overall,'yellow')
      assert.equal(reads,0)
      const saved = summarize('doc',item)
      assert.equal(saved.context.evidence,'prefetch')
      assert.equal(saved.reason,'prefetch')
    }
    for (const [loader,flags,expected] of [
      ['disk',{fromDiskCache:true,fromPrefetchCache:false},'cache'],
      ['validated',{status:304},'cache'],
      ['controlled',{fromServiceWorker:true,fromPrefetchCache:true},'worker'],
      ['direct',{fromPrefetchCache:false},'network']
    ] as const) {
      p.request('',request(loader))
      const r = liveResponse(loader)
      Object.assign(r.response,flags)
      p.response('',r)
      p.commit(frame(loader))
      assert.equal(p.snapshot.main?.context.evidence,expected)
    }
    assert.equal(p.snapshot.main?.connectionId,5)
  } finally { p.finish() }
})

test('static RSA classifies only key exchange and never upgrades cached or worker responses', () => {
  for (const source of ['network','cache','worker']) {
    const p = page()
    try {
      p.request('',request('a'))
      const r = response('a')
      Object.assign(r.response.securityDetails!,{
        protocol:'TLS 1.2',keyExchange:'RSA',keyExchangeGroup:undefined,cipher:'AES_128_CBC'
      })
      r.response.fromDiskCache = source==='cache'
      r.response.fromServiceWorker = source==='worker'
      p.response('',r)
      const item = p.snapshot.main!
      assert.equal(item.overall,source==='network'?'red':'yellow')
      assert.equal(item.axes.handshake.status,'unknown')
      if (source==='network') {
        assert.equal(item.axes.group.reason,'staticRsa')
        assert.equal(item.axes.handshake.reason,'staticRsaSignature')
        assert.equal(item.axes.cipher.reason,'aesCbc')
      }
    } finally { p.finish() }
  }
})

test('standalone ML-KEM on h3 uses the reported QUIC security protocol',()=>{
  for (const name of ['MLKEM512','MLKEM768','MLKEM1024']) {
    const p = page()
    p.request('',request('b'))
    const event = liveResponse('b')
    Object.assign(event.response.securityDetails!,{protocol:'QUIC',keyExchangeGroup:name})
    p.response('',event)
    p.commit(frame('b'))
    assert.equal(p.snapshot.main?.transport,'h3')
    assert.equal(p.snapshot.main?.protocol,'QUIC')
    assert.equal(p.snapshot.main?.axes.group.status,'pqc')
    assert.equal(p.snapshot.main?.axes.group.tlsSpec,'rfcQueue')
    assert.equal(p.snapshot.main?.overall,'yellow')
    p.finish()
  }
})

test('only observed cleartext counts, no inference from h3, TLS version or cipher', () => {
  const p = page()
  try {
    p.request('',request('a'))
    const r = response('a')
    delete r.response.securityDetails!.keyExchangeGroup
    p.response('',r)
    assert.equal(p.snapshot.main?.overall,'yellow')
    const plain = 'http://local.test/'
    const q = request('a')
    q.request.url = plain
    p.request('',q)
    p.failed('','1')
    assert.equal(p.snapshot.issue,'failed')
    p.request('',q)
    delete r.response.securityDetails
    r.response.url = plain
    r.response.remoteIPAddress = '127.0.0.1'
    p.response('',r)
    assert.equal(p.snapshot.main?.overall,'red')
  } finally { p.cancelTimers() }
})

test('certificate matching rejects collisions, missing data, redirects, different documents and late events', () => {
  const web = new Collector()
  const info = {certificates:[],state:'broken'}
  const key = {url,start:100,step:0,main:false}
  web.begin('other',url,100,false,'doc')
  web.headers('other',url,120,200,info)
  assert.equal(web.match(key,120,200,'new').state,'')
  assert.equal(web.match({...key,step:1},120,200,'doc').state,'')
  assert.equal(web.match(key,120,200,'doc').state,'broken')
  assert.equal(web.match(key,120,200,'doc').state,'')
  web.begin('a',url,100,false,'doc')
  web.begin('b',url,101,false,'doc')
  web.headers('a',url,120,200,info)
  assert.equal(web.match(key,120,200,'doc').chain.reason,'ambiguous')
  web.expire(50000)
  assert.equal(web.entries.size,0)
})

test('redirect hops reuse one request ID but independent simultaneous requests stay ambiguous', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  for (const routes of [[url,url],[url,url,url],[url,url+'/hop',url]]) {
    const p = page(true)
    try {
      p.readCertificates = async () => path
      const now = Date.now()
      for (const [step,location] of routes.entries()) {
        const q = request('b')
        q.request.url = location
        q.wallTime = (now+step)/1000
        if (step) q.redirectResponse = {...liveResponse('b').response,status:302,url:routes[step-1]}
        p.request('',q)
        p.webRequest().web.begin('web',location,now+step,true)
        p.webRequest().web.headers('web',location,now+step,step+1 === routes.length ? 200 : 302,{certificates:[],state:'secure'})
      }
      const r = liveResponse('b')
      Object.assign(r.response.securityDetails!,meta)
      p.response('',r)
      p.commit(frame('b'))
      t.mock.timers.tick(250)
      await setImmediate()
      assert.equal(p.snapshot.main?.candidate?.match,'attributes')
      assert.equal(p.snapshot.rows[0].count,routes.length-1)
    } finally { p.finish() }
  }
  const p = page()
  try {
    p.readCertificates = async () => path
    p.request('',request('b','other'))
    navigation(p)
    p.commit(frame('b'))
    t.mock.timers.tick(250)
    await setImmediate()
    assert.equal(p.snapshot.main?.candidate?.reason,'ambiguous')
  } finally { p.finish() }
  const web = new Collector()
  for (let i=0;i<limit;i++) web.begin(String(i),url+i,100,true)
  web.begin('0',url+'0',101,true)
  assert.equal(web.overflow,false)
  assert.equal(web.entries.get('0')?.step,1)
})

test('response before certificate, navigation invalidates pending associations', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const p = page(true)
  for (const loader of ['a','b']) {
    const q = request(loader)
    const r = response(loader)
    const time = Date.now()
    r.response.responseTime = time
    p.request('',q)
    p.webRequest().web.begin('web',url,q.wallTime*1000,true)
    p.response('',r)
    p.webRequest().web.headers('web',url,time,200,{certificates:[],state:'broken'})
    if (loader==='b') p.reset('c')
    t.mock.timers.tick(300)
    assert.equal(p.snapshot.main?.overall,loader==='a'?'red':undefined)
  }
  p.cancelTimers()
})

const leaf = new X509Certificate(readFileSync('tests/fixtures/ec.der'))
const path = [leaf.raw.toString('base64'),readFileSync('tests/fixtures/rsa.der','base64')]
const meta = {issuer:'fixture.invalid',subjectName:'fixture.invalid',sanList:[] as string[],
  validFrom:leaf.validFromDate.getTime()/1000,validTo:leaf.validToDate.getTime()/1000}
function navigation(p: Page, late = false) {
  const r = response('b')
  r.response.responseTime = Date.now()
  r.response.connectionId = 5
  Object.assign(r.response.securityDetails!,meta)
  p.request('',request('b'))
  if (late) p.commit(frame('b'))
  p.response('',r)
}
function otherConnection(p: Page, connectionId = 6) {
  p.request('',request('b','2','Fetch'))
  const r = response('b','2')
  r.response.connectionId = connectionId
  p.response('',r)
}

test('reattachment binds a response-only certificate probe to the exact pending page',async()=>{
  for (const mode of ['known','missing','frame','loader','url','changed','empty','cached','worker','cancel','conflict']) {
    const p = new Page(()=>{})
    try {
      p.resumeNavigation('root','a','original')
      if (mode!=='missing') p.start('b',Date.now())
      let reads = 0
      p.readCertificates = async()=>{
        reads++
        if (mode==='empty') return []
        if (mode==='changed' && reads===2) return path.slice(0,1)
        return path
      }
      const event = liveResponse('b')
      Object.assign(event.response.securityDetails!,meta)
      if (mode==='frame') event.frameId='child'
      if (mode==='loader') event.loaderId='stale'
      if (mode==='cached') event.response.fromDiskCache=true
      if (mode==='worker') event.response.fromServiceWorker=true
      p.response('',event)
      assert.equal(p.snapshot.main,undefined)
      assert.equal(reads,['frame','loader','cached','worker'].includes(mode)?0:1,mode)
      if (mode==='conflict') otherConnection(p)
      if (mode==='cancel') p.failedNavigation()
      else p.commit({...frame('b'),url:mode==='url'?url+'/different':url+'#anchor'},false,true)
      await setImmediate()
      const main = p.displayed.main
      if (['frame','loader','url','cancel'].includes(mode)) {
        assert.equal(main,undefined,mode)
      } else if (['cached','worker'].includes(mode)) {
        assert.equal(reads,0)
        assert.equal(main?.candidate,undefined)
      } else {
        assert.equal(reads,2,mode)
        assert.equal(main?.responseOnly,true)
        assert.equal(main?.context.verifiedPath,false)
        if (mode==='known'||mode==='missing') assert.equal(main?.candidate?.match,'attributes')
        else {
          assert.equal(main?.candidate?.estimate,undefined)
          assert.equal(main?.candidate?.reason,mode==='empty'?'noCapture':mode==='changed'?'chainChanged':'connectionConflict')
        }
      }
    } finally { p.cancelTimers() }
  }
})

function matchingResponse() {
  const event = liveResponse('b')
  Object.assign(event.response.securityDetails!,meta,{sanList:['example.org'],serverSignatureAlgorithm:0x0403})
  event.response.connectionReused = true
  return event
}

test('a previous assessment is single-use, short-lived and bound to an exact reused connection',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for (const mode of ['same','expired','stale','otherOrigin','otherConnection','notReused','changed',
      'cache','worker','permission','oneEmpty','failedRead','cancelled']) {
    const p = new Page(()=>{})
    const event = matchingResponse()
    const identity = peer(event.response)!
    const origin = new URL(url).origin
    const hint = new RecentEstimate(mode==='otherOrigin'?origin+':444':origin,identity,
      event.response.responseTime!-(mode==='stale'?31000:10),{status:'classical',estimated:true,reason:'partialLeaf'})
    try {
      p.resumeNavigation('root','a','original',hint)
      p.start('b',Date.now())
      if (mode==='expired') t.mock.timers.tick(30000)
      if (mode==='otherConnection') event.response.connectionId++
      if (mode==='notReused') event.response.connectionReused=false
      if (mode==='changed') event.response.securityDetails!.issuer='Other issuer'
      if (mode==='cache') event.response.fromDiskCache=true
      if (mode==='worker') event.response.fromServiceWorker=true
      let reads = 0
      p.readCertificates = async()=>{
        if (mode==='failedRead') throw Error('unavailable')
        return mode==='oneEmpty' && ++reads===2 ? path : []
      }
      p.response('',event)
      if (mode==='permission') p.cancelRecovery()
      if (mode==='cancelled') p.failedNavigation()
      else p.commit(frame('b'))
      await setImmediate()
      const main = p.snapshot.main
      assert.equal(main?.recovery,mode==='same'?'previous':undefined,mode)
      if (mode==='same') {
        assert.equal(main?.axes.chain.estimated,true)
        assert.equal(main?.context.verifiedPath,false)
        assert.equal(hint.consume(origin,identity,Date.now()),undefined)
      }
    } finally { p.finish() }
  }
})

test('resource recovery requires both empty reads and one complete, uncontested top-frame request',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for (const mode of ['resource','ambiguous','redirect','child','cache','prefetch','worker','differentPeer',
      'noReuse','wrongFrame','otherOrigin','failedRead','expired','cancelled','permission','navigation','conflict']) {
    const p = new Page(()=>{})
    try {
      let calls = 0
      p.readCertificates = async()=>{
        calls++
        if (mode==='failedRead') throw Error('CDP command failed')
        return calls<=2 ? [] : path
      }
      p.resumeNavigation('root','a','original')
      p.response('',matchingResponse())
      p.commit(frame('b'))
      await setImmediate()
      assert.equal(p.recovering,mode!=='failedRead')
      if (mode==='expired') t.mock.timers.tick(10000)
      const req = request('b','sub','Fetch')
      const event = {...matchingResponse(),requestId:'sub',type:'Fetch' as const}
      const r = event.response
      if (mode==='child') {
        p.attachFrame('child','root')
        req.frameId=event.frameId='child'
      }
      if (mode==='ambiguous') p.request('',request('b','other','Fetch'))
      if (mode==='redirect') req.redirectResponse = {...r,status:302}
      if (mode==='cache') r.fromDiskCache=true
      if (mode==='prefetch') r.fromPrefetchCache=true
      if (mode==='worker') r.fromServiceWorker=true
      if (mode==='differentPeer') r.securityDetails!.serverSignatureAlgorithm=0x0804
      if (mode==='noReuse') r.connectionReused=false
      if (mode==='wrongFrame') event.frameId='child'
      if (mode==='otherOrigin') req.request.url=r.url='https://other.example/'
      p.request('',req)
      p.response('',event)
      p.loaded('unrelated')
      const started = ['resource','cancelled','permission','navigation','conflict'].includes(mode)
      assert.equal(calls,started?3:2,mode)
      if (mode==='cancelled') p.failed('','sub')
      if (mode==='permission') p.cancelRecovery()
      if (mode==='navigation') p.start('c',Date.now())
      if (mode==='conflict') otherConnection(p)
      p.loaded('sub')
      p.loaded('sub')
      await setImmediate()
      assert.equal(calls,mode==='resource'?4:started?3:2,mode)
      // The synthetic leaf does not contain the declared SAN.
      assert.equal(p.displayed.main?.axes.chain.status,'unknown',mode)
      assert.equal(p.displayed.main?.recovery,undefined)
    } finally { p.finish() }
  }
})

test('only the securityInfo build waits 250 ms for response matching', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  for (const securityInfo of [false,true]) {
    const p = page(securityInfo)
    try {
      let reads = 0
      p.readCertificates = async () => { reads++; return path }
      navigation(p)
      p.commit(frame('b'))
      await setImmediate()
      assert.equal(reads,2)
      p.request('',request('b','res','Fetch'))
      p.response('',{...liveResponse('b'),requestId:'res',type:'Fetch'})
      assert.equal(p.snapshot.rows.length,securityInfo?0:1)
      assert.equal(p.settled,!securityInfo)
      t.mock.timers.tick(249)
      assert.equal(p.settled,!securityInfo)
      t.mock.timers.tick(1)
      await setImmediate()
      assert.equal(p.snapshot.rows.length,1)
      assert.equal(p.settled,true)
      assert.equal(p.snapshot.main?.candidate?.match,'attributes')
      assert.equal(p.snapshot.main?.context.verifiedPath,false)
    } finally { p.finish() }
  }
})

test('the favicon hold starts on the matching request and expires separately from the wait', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const sent:string[] = []
  const hold = () => new FaviconHold('https://example.org',async method => { sent.push(method) })
  const event = {requestId:'icon',resourceType:'Other',
    request:{url:'https://example.org/favicon.ico',method:'GET'}} as Protocol.Fetch.RequestPausedEvent
  for (const delay of [400,4999]) {
    const h = hold()
    await h.enable()
    t.mock.timers.tick(delay)
    assert.ok(h.pause(event))
    t.mock.timers.tick(199)
    assert.deepEqual(sent,['Fetch.enable'])
    t.mock.timers.tick(1)
    h.release()
    assert.deepEqual(sent.splice(0),['Fetch.enable','Fetch.continueRequest','Fetch.disable'])
  }
  const idle = hold()
  await idle.enable()
  t.mock.timers.tick(5000)
  assert.equal(idle.pause(event),false)
  assert.deepEqual(sent,['Fetch.enable','Fetch.disable'])
})

test('two snapshots can finish in reverse order, stay fixed and never attest the path', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const p = page()
  p.reset()
  const commands: [string,object?][] = []
  p.favicon = new FaviconHold('https://example.org',async (method,args) => { commands.push([method,args]) })
  await p.favicon.enable()
  const icon = {requestId:'icon',resourceType:'Other',
    request:{method:'GET',url:'https://example.org/favicon.ico'}} as Protocol.Fetch.RequestPausedEvent
  assert.deepEqual(commands,[['Fetch.enable',{patterns:[{
    urlPattern:icon.request.url,resourceType:'Other',requestStage:'Request'
  }]}]])
  assert.equal(p.favicon.pause({...icon,resourceType:'Document'}),false)
  assert.equal(p.favicon.pause({...icon,request:{...icon.request,method:'POST'}}),false)
  for (const url of ['https://example.org/favicon.ico?v=1','https://elsewhere.org/favicon.ico','https://example.org/'])
    assert.equal(p.favicon.pause({...icon,request:{...icon.request,url}}),false)
  const first = Promise.withResolvers<string[]>()
  let calls = 0
  p.readCertificates = async origin => {
    assert.equal(origin,'https://example.org')
    return ++calls === 1 ? first.promise : path
  }
  navigation(p)
  assert.equal(calls,1)
  p.commit(frame('b'))
  assert.equal(calls,2)
  assert.equal(p.favicon.pause(icon),true)
  assert.equal(p.favicon.pause({...icon,requestId:'second'}),false)
  await setImmediate()
  assert.equal(commands.length,1)
  first.resolve(path)
  await setImmediate()
  await p.favicon.resume('late')
  assert.deepEqual(commands.slice(1),[['Fetch.continueRequest',{requestId:'icon'}],['Fetch.disable',undefined]])
  otherConnection(p)
  t.mock.timers.tick(250)
  await setImmediate()
  const main = p.snapshot.main!
  assert.equal(main.candidate?.estimate,'classical')
  assert.equal(main.candidate?.match,'attributes')
  assert.equal(main.axes.chain.reason,'invalidIssuer')
  assert.equal(main.context.verifiedPath,false)
  assert.equal(main.axes.chain.status,'unknown')
  assert.equal(main.overall,'yellow')
  assert.doesNotMatch(JSON.stringify(p.snapshot),/fixture\.invalid|MIIB|token/)
  p.commit(frame('b'))
  assert.equal(calls,2)
  p.cancelTimers()
  assert.equal(commands.length,3)

  const fallback = new FaviconHold('https://example.org',async (method,args) => {
    if (method === 'Fetch.disable') throw Error('disable failed')
    commands.push([method,args])
  })
  await fallback.enable()
  fallback.release()
  await fallback.resume('late')
  assert.deepEqual(commands.at(-1),['Fetch.continueRequest',{requestId:'late'}])

  const early = new Page(() => {})
  early.readCertificates = async () => path
  early.navigating('root','first',Date.now())
  early.commit({...frame('empty'),url:'about:blank'},false,true)
  const event = liveResponse('first')
  Object.assign(event.response.securityDetails!,meta)
  early.response('',event)
  assert.equal(early.snapshot.main,undefined)
  early.commit({...frame('first'),url:url+'#heading'})
  await setImmediate()
  const result = () => early.snapshot.main!
  assert.equal(result().responseOnly,true)
  assert.equal(result().candidate?.match,'attributes')
  assert.equal(result().context.verifiedPath,false)
  early.cancelTimers()

  const attaching = new Page(() => {})
  attaching.response('',liveResponse('boot'))
  attaching.commit(frame('boot'),false,true)
  assert.equal(attaching.snapshot.main?.responseOnly,true)
  attaching.reset()
  attaching.commit(frame('late'),false,true)
  assert.equal(attaching.missingReason,'lateStart')
  t.mock.timers.tick(31000)
  attaching.response('',liveResponse('late'))
  assert.equal(attaching.snapshot.main,undefined)
  attaching.cancelTimers()
})

test('connection timing, changed issuer, late response, failed lookup and timeout protect path estimates', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  for (const mode of ['connectionConflict','chainChanged','lateCapture','failure','timeout','reset']) {
    const p = page()
    p.reset()
    const sent:string[] = []
    p.favicon = new FaviconHold('https://example.org',async method => { sent.push(method) })
    await p.favicon.enable()
    const delayed = Promise.withResolvers<string[]>()
    let calls = 0
    p.readCertificates = async () => {
      if (++calls === 1) return path
      if (mode === 'failure') throw Error('no access')
      if (mode === 'timeout' || mode === 'reset') return delayed.promise
      return mode === 'chainChanged' ? [path[0],readFileSync('tests/fixtures/pss.der','base64')] : path
    }
    navigation(p,mode === 'lateCapture')
    if (mode === 'connectionConflict') otherConnection(p)
    if (mode !== 'lateCapture') p.commit(frame('b'))
    const main = p.snapshot.main!
    assert.equal(p.favicon.pause({requestId:'held',resourceType:'Other',
      request:{url:'https://example.org/favicon.ico',method:'GET'}} as Protocol.Fetch.RequestPausedEvent),true)
    await setImmediate()
    if (mode === 'timeout' || mode === 'reset') {
      t.mock.timers.tick(199)
      assert.deepEqual(sent,['Fetch.enable'])
    }
    if (mode === 'reset') p.reset('c')
    if (mode === 'timeout') t.mock.timers.tick(1)
    assert.deepEqual(sent,['Fetch.enable','Fetch.continueRequest','Fetch.disable'])
    t.mock.timers.tick(3100)
    delayed.resolve(path)
    await setImmediate()
    assert.equal(calls,mode === 'lateCapture' ? 1 : 2)
    if (mode === 'reset') assert.equal(main.candidate,undefined)
    else {
      assert.equal(main.candidate?.estimate,undefined)
      assert.equal(main.candidate?.reason,['failure','timeout'].includes(mode) ? 'incompleteChain' : mode)
      assert.equal(main.candidate?.certs[1].key.name,'RSA')
    }
    p.cancelTimers()
    assert.equal(sent.length,3)
  }

  // A favicon on a second connection can race one or both reads. Even
  // identical DERs cannot identify the path if a read was still outstanding.
  for (const mode of ['duringSecondRead','missingId','beforeCommit','beforeFirstRead']) {
    const p = page()
    const first = Promise.withResolvers<string[]>()
    const second = Promise.withResolvers<string[]>()
    let calls = 0
    p.readCertificates = () => ++calls === 1 ? first.promise : second.promise
    navigation(p)
    if (mode !== 'beforeFirstRead') first.resolve(path)
    await setImmediate()
    if (mode !== 'beforeCommit') p.commit(frame('b'))
    otherConnection(p,mode === 'missingId' ? 0 : 6)
    if (mode === 'beforeCommit') p.commit(frame('b'))
    first.resolve(path)
    second.resolve(path)
    await setImmediate()
    t.mock.timers.tick(250)
    await setImmediate()
    const main = p.snapshot.main!
    assert.equal(calls,2)
    assert.equal(main.context.verifiedPath,false)
    assert.equal(main.candidate?.estimate,undefined)
    assert.equal(main.candidate?.reason,'connectionConflict')
    p.cancelTimers()
  }
})

test('the chain estimate checks leaf details and an available webRequest fingerprint', async () => {
  const cert = parseDer(Uint8Array.from(leaf.raw).buffer,'leaf',leaf.fingerprint256)
  const web: Chain = {source:'web',scope:'leafOnly',certs:[cert]}
  const candidate = await candidateChain(path,meta,web)
  assert.equal(candidate.match,'fingerprint')
  assert.equal(candidate.estimate,'classical')
  assert.equal(chainAxis(candidate).status,'unknown')
  assert.equal(chainAxis(web).status,'classical')
  const fingerprintOnly: Chain = {source:'web',scope:'leafOnly',
    certs:[parseDer(undefined,'leaf',leaf.fingerprint256)]}
  const single = await candidateChain([path[0]],meta,fingerprintOnly)
  assert.equal(single.match,'fingerprint')
  assert.equal(single.estimate,undefined)
  assert.equal(chainAxis(fingerprintOnly,single).reason,'classicFingerprint')
  assert.equal(chainAxis(fingerprintOnly,candidate).status,'classical')
  assert.equal(chainAxis(fingerprintOnly,{...candidate,match:'attributes'}).status,'unknown')
  const conflict = await candidateChain(path,meta,fingerprintOnly,'connectionConflict')
  assert.equal(chainAxis(fingerprintOnly,conflict).status,'unknown')
  const other = AsnParser.parse(Buffer.from(path[1],'base64'),Certificate)
  other.tbsCertificate.subject[0][0].value.utf8String = 'unrelated.invalid'
  const unrelated = await candidateChain([path[0],Buffer.from(AsnSerializer.serialize(other)).toString('base64')],meta,web)
  assert.equal(unrelated.reason,'issuerMismatch')
  assert.equal(unrelated.estimate,undefined)
  assert.equal(unrelated.match,undefined)
  cert.fingerprint = 'FF'
  assert.equal((await candidateChain(path,meta,web)).reason,'leafMismatch')
  for (const change of [{issuer:'wrong'},{subjectName:'wrong'},{sanList:['wrong']},{validFrom:0},{validTo:0}])
    assert.equal((await candidateChain(path,{...meta,...change},noChain())).reason,'leafMismatch')
  for (const data of [[path[0]],[path[0],path[0]],[path[0],'AAAA']])
    assert.equal((await candidateChain(data,meta,noChain())).reason,'incompleteChain')
})

test('a response fingerprint without DER can identify a classical key and repaint after both reads', {timeout:3000}, async () => {
  const changed = Promise.withResolvers<void>()
  const p = new Page(() => {
    if (p.snapshot.main?.axes.chain.reason === 'classicFingerprint') changed.resolve()
  },true)
  try {
    p.commit(frame('a'))
    p.readCertificates = async () => path
    navigation(p)
    p.webRequest().web.begin('w',url,p.started,true)
    p.webRequest().web.headers('w',url,p.started,200,{state:'secure',certificates:[{fingerprint:{sha256:leaf.fingerprint256}}]})
    p.commit(frame('b'))
    assert.equal(p.snapshot.main?.overall,'yellow')
    await changed.promise
    assert.equal(p.snapshot.main?.overall,'red')
    assert.equal(p.snapshot.main?.context.verifiedPath,false)
    assert.equal(p.snapshot.main?.candidate?.match,'fingerprint')
  } finally { p.cancelTimers() }
})

test('stop during attach, restart, explicit cancellation and no automatic retry on conflict', async () => {
  const calls: string[] = []
  const attached = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const driver: Driver = {
    attach:async id => {calls.push('attach'+id); attached.resolve(); await finish.promise},
    detach:async id => {calls.push('detach'+id)},
    icon:async (id,icon) => {calls.push(icon+id)},
    configure:async id => {calls.push('configure'+id)},
    save:async enabled => {calls.push('save'+enabled)}
  }
  const s = new Sessions(driver)
  await s.set(true)
  const a = s.watch(1)
  await attached.promise
  const stop = s.set(false)
  finish.resolve()
  await Promise.all([a,stop])
  assert.ok(calls.includes('detach1') && calls.includes('neutral1') && !calls.includes('configure1'))
  await s.set(true)
  await Promise.all([s.watch(2),s.watch(2),s.watch(3)])
  assert.equal(calls.filter(x => x==='attach2').length,1)
  await s.detached(2,'canceled_by_user')
  await s.watch(4)
  assert.equal(s.enabled,false)
  assert.ok(calls.includes('detach3') && !calls.includes('attach4'))
  assert.equal(calls.filter(x=>x.startsWith('save')).at(-1),'savefalse')
  await s.set(true)
  driver.attach = async () => {throw Error()}
  await s.watch(5)
  assert.equal(s.slots.get(5)?.problem,'conflict')
  assert.equal(s.slots.get(5)?.icon,'yyyy')
})

test('retry is explicit, limited to one conflicted tab and respects cancellation', async () => {
  const attempts:number[] = []
  const released:number[] = []
  let busy = true
  const s = new Sessions({
    attach:async id=>{ attempts.push(id); if (id===1 && busy) throw Error('busy') },
    detach:async id=>{ released.push(id) },
    configure:async (_,p)=>p.commit(frame('a')), icon:async()=>{}, save:async()=>{}
  })
  await s.set(true)
  await s.watch(1)
  await s.watch(2)
  const other = s.slots.get(2)
  await s.watch(1)
  await s.retry(2)
  await s.retry(99)
  assert.deepEqual(attempts,[1,2])
  await s.retry(1)
  assert.equal(s.slots.get(1)?.problem,'conflict')
  busy = false
  await Promise.all([s.retry(1),s.retry(1)])
  assert.deepEqual(attempts,[1,2,1,1])
  assert.equal(s.slots.get(1)?.owned,true)
  assert.equal(s.slots.get(2),other)
  assert.deepEqual(released,[])
  await s.detached(1,'target_closed')
  await s.retry(1)
  assert.equal(s.slots.get(1)?.owned,true)
  await s.detached(1,'canceled_by_user')
  await s.retry(1)
  assert.equal(s.enabled,false)
  assert.deepEqual(attempts,[1,2,1,1,1])
  assert.deepEqual(released,[2])
})

test('a failed reconnect retries once per new commit, never at provisional start or on duplicate commits', async()=>{
  const attempts:number[] = []
  const changes:(string|undefined)[] = []
  let fail = false
  const driver:Driver = {
    attach:async id=>{ attempts.push(id); if (fail) throw Error('restricted') },
    configure:async(_,p)=>p.commit(frame('a')), detach:async()=>{}, icon:async()=>{},save:async()=>{},
    saveProblem:async(_,problem)=>{changes.push(problem)}
  }
  const s = new Sessions(driver)
  await s.set(true)
  await s.watch(1)
  await s.detached(1,'target_closed')
  s.committed(1,'same-navigation')
  await s.watch(1)
  assert.equal(s.slots.get(1)?.problem,'disconnected')
  assert.deepEqual(changes,['disconnected'])
  fail = true
  s.beforeNavigate(1,Date.now())
  s.beforeNavigate(1,Date.now())
  await s.watch(1)
  assert.deepEqual(attempts,[1,1])
  assert.equal(s.slots.get(1)?.problem,'disconnected')
  s.committed(1,'second')
  await Promise.all([s.watch(1),s.watch(1)])
  assert.equal(s.slots.get(1)?.problem,'reconnectFailed')
  s.beforeNavigate(1,Date.now())
  s.aborted(1)
  s.committed(1,'second')
  await s.watch(1)
  assert.deepEqual(attempts,[1,1,1])
  s.beforeNavigate(1,Date.now())
  s.committed(1,'third')
  s.committed(1,'third')
  await s.watch(1)
  assert.deepEqual(attempts,[1,1,1,1])
  assert.equal(changes.at(-1),'reconnectFailed')
  fail = false
  s.committed(1,'fourth')
  await s.watch(1)
  assert.equal(s.slots.get(1)?.owned,true)
  assert.equal(attempts.length,5)
  await s.detached(1,'target_closed')
  await s.set(false)
  s.committed(1,'after-stop')
  assert.equal(attempts.length,5)
  assert.equal(changes.at(-1),undefined)
})

test('a detach before the attach reply and a commit before rejection both allow one recovery',async()=>{
  for (const detach of [true,false]) {
    const gate = Promise.withResolvers<void>()
    let tries=0
    const s = new Sessions({
      attach:async()=>{if (++tries===1) await gate.promise},
      configure:async()=>{},detach:async()=>{},icon:async()=>{},save:async()=>{}
    })
    await s.set(true)
    s.restoreProblem(1,'reconnectFailed',{documentId:'a',attempts:[]})
    s.committed(1,'b')
    await setImmediate()
    assert.equal(tries,1)
    if (detach) {
      await s.detached(1,'target_closed')
      gate.resolve()
      await s.watch(1)
      assert.equal(s.slots.get(1)?.owned,false)
    }
    s.committed(1,'c')
    if (!detach) gate.reject(Error('refused'))
    await setImmediate()
    await s.watch(1)
    assert.equal(tries,2)
    assert.equal(s.slots.get(1)?.owned,true)
    await s.set(false)
  }
})

test('a stopped recovery cannot attach after its document reservation is saved',async()=>{
  const gate = Promise.withResolvers<void>()
  const saved:(string|undefined)[] = []
  let attempts=0
  const s = new Sessions({
    attach:async()=>{attempts++},configure:async()=>{},detach:async()=>{},icon:async()=>{},save:async()=>{},
    saveProblem:async(_,issue,state)=>{saved.push(state?.documentId); if (issue) await gate.promise}
  })
  await s.set(true)
  s.restoreProblem(1,'reconnectFailed',{documentId:'a',attempts:[]})
  s.committed(1,'b')
  await setImmediate()
  assert.deepEqual(saved,['b'])
  const stopped=s.set(false)
  gate.resolve()
  await stopped
  assert.equal(attempts,0)
  assert.deepEqual(saved,['b',undefined])
})

test('commit during an early attempt retries only a rejected attachment',async()=>{
  for (const reject of [false,true]) {
    const gate = Promise.withResolvers<void>()
    let attempts = 0
    const s = new Sessions({attach:async()=>{ if (++attempts===1) await gate.promise },
      configure:async()=>{},detach:async()=>{},icon:async()=>{},save:async()=>{}})
    await s.set(true)
    s.restoreProblem(1,'disconnected')
    s.beforeNavigate(1,Date.now())
    await setImmediate()
    s.committed(1,'next')
    if (reject) gate.reject(Error('denied'))
    else gate.resolve()
    await setImmediate()
    await s.watch(1)
    assert.equal(attempts,reject ? 2 : 1)
    assert.equal(s.slots.get(1)?.owned,true)
    await s.set(false)
  }
})

test('the navigation exception does not consume a timed retry or lose the original deadline',async t=>{
  t.mock.timers.enable({apis:['Date'],now:5000})
  for (const outcome of ['failed','aborted','committed','accepted','expired']) {
    const gate=Promise.withResolvers<void>()
    let count = 0
    let record:RetryState|undefined
    const attempts = [1000,2000,3000]
    const s = new Sessions({
      attach:async()=>{ if (++count===1) await gate.promise },
      detach:async()=>{},configure:async()=>{},icon:async()=>{},save:async()=>{},
      saveRetry:async(_,r)=>{record=r},saveProblem:async(_,_problem,r)=>{record=r}
    })
    t.mock.timers.setTime(5000)
    await s.set(true)
    s.restoreProblem(1,'retryLimited',{attempts,documentId:'a',due:61000})
    s.beforeNavigate(1,Date.now())
    s.beforeNavigate(1,Date.now())
    await setImmediate()
    assert.equal(count,1)
    assert.deepEqual(record?.attempts,attempts)
    assert.equal(record?.navigationUsed,true)
    assert.equal(record?.due,61000)
    if (outcome==='aborted') s.aborted(1)
    if (outcome==='committed') s.committed(1,'b')
    if (outcome==='expired') {
      t.mock.timers.tick(56000)
      await s.retry(1,'alarm')
      assert.equal(count,1)
    }
    if (outcome==='accepted') gate.resolve()
    else gate.reject(Error('busy'))
    await setImmediate()
    assert.equal(count,outcome==='committed'?2:1)
    if (outcome==='committed') {
      assert.equal(s.slots.get(1)?.owned,true)
      assert.equal(s.slots.get(1)?.tab.navigationUsed,undefined)
    } else if (outcome==='accepted') {
      assert.equal(record?.due,undefined)
      assert.deepEqual(record?.attempts,attempts)
      assert.equal(record?.navigationUsed,true)
      s.committed(1,'b')
      await setImmediate()
      assert.equal(record,undefined)
      assert.equal(count,1)
    } else {
      assert.equal(s.slots.get(1)?.problem,'retryLimited')
      assert.equal(record?.navigationUsed,true)
      assert.equal(record?.due,61000)
      assert.deepEqual(record?.attempts,attempts)
      s.aborted(1)
      s.beforeNavigate(1,Date.now())
      await setImmediate()
      assert.equal(count,1)
      if (outcome!=='expired') t.mock.timers.tick(56000)
      await s.retry(1,'alarm')
      assert.equal(count,2)
      assert.equal(s.slots.get(1)?.owned,true)
      assert.deepEqual(s.slots.get(1)?.tab.attempts,[2000,3000,61000])
    }
    await s.set(false)
  }
})

test('only a successful manual attach clears the saved exception and its deadline',async t=>{
  t.mock.timers.enable({apis:['Date'],now:5000})
  const original = {documentId:'a',attempts:[1000,2000,3000],due:61000,navigationUsed:true}
  let record:RetryState|undefined = original
  const gate = Promise.withResolvers<void>()
  const writes:string[] = []
  let attempts=0
  const s = new Sessions({
    attach:async()=>{ if (++attempts===1) throw Error('busy'); await gate.promise },
    configure:async()=>{},detach:async()=>{},icon:async()=>{},save:async()=>{},
    saveAttached:async(_,owned)=>{ if (owned) writes.push('owned') },
    saveRetry:async(_,state)=>{record=state; writes.push(state?'store':'clear')},
    saveProblem:async(_,problem,state)=>{record=state; writes.push(problem??'remove')}
  })
  await s.set(true)
  s.restoreProblem(1,'retryLimited',original)
  await s.retry(1)
  await setImmediate()
  assert.deepEqual(writes,['retryLimited'])
  assert.equal(record?.navigationUsed,true)
  assert.equal(record?.due,original.due)
  assert.deepEqual(record?.attempts,original.attempts)
  const retry = s.retry(1)
  await setImmediate()
  assert.equal(record?.navigationUsed,true)
  t.mock.timers.tick(56000)
  await s.retry(1,'alarm')
  gate.resolve()
  await retry
  await setImmediate()
  assert.equal(attempts,2)
  assert.deepEqual(writes,['retryLimited','owned','clear'])
  assert.equal(record,undefined)
  const tab=s.slots.get(1)!.tab
  assert.equal(tab.documentId,'a')
  assert.equal(tab.navigationUsed,undefined)
  assert.equal(tab.due,undefined)
  assert.deepEqual(tab.attempts,[])
  await s.set(false)
})

test('rolling external retry limit survives worker sleep and allows one automatic recovery per burst',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000})
  let attempts = 0
  const driver:Driver = {attach:async()=>{ attempts++ },configure:async()=>{},detach:async()=>{},
    icon:async()=>{},save:async()=>{}}
  let s = new Sessions(driver)
  await s.set(true)
  await s.watch(1)
  s.committed(1,'a')
  const external = async()=>{
    await s.detached(1,'target_closed',true)
    await s.retry(1,'external')
  }
  for (let i=0;i<4;i++) {await external(); t.mock.timers.tick(4000)}
  const {attempts:times,due} = s.slots.get(1)!.tab
  assert.equal(due,61000)
  s = new Sessions(driver)
  await s.set(true)
  s.restoreProblem(1,'retryLimited',{documentId:'a',attempts:times,due})
  t.mock.timers.tick(43999)
  await s.retry(1,'alarm')
  assert.equal(attempts,4)
  t.mock.timers.tick(1)
  await s.retry(1,'alarm')
  assert.equal(attempts,5)
  await external()
  assert.equal(s.slots.get(1)?.problem,'retryLimited')
  assert.equal(s.slots.get(1)?.tab.due,undefined)
  await s.retry(1)
  await external()
  assert.equal(attempts,7)
  t.mock.timers.tick(60000)
  await external()
  assert.equal(s.slots.get(1)?.tab.attempts.length,1)
  await s.set(false)
})

test('restoring a disconnected tab never reattaches on popup reads or after user cancellation', async()=>{
  const attempts:number[] = []
  const s = new Sessions({
    attach:async id=>{attempts.push(id)},detach:async()=>{},configure:async(_,p)=>p.commit(frame('a')),
    icon:async()=>{},save:async()=>{}
  })
  await s.set(true)
  s.restoreProblem(1,'disconnected')
  s.restoreProblem(2,'reconnectFailed',{documentId:'new',attempts:[]})
  s.restoreProblem(3,'conflict')
  await Promise.all([s.watch(1),s.watch(2),s.watch(3)])
  assert.deepEqual(attempts,[])
  for (const id of [1,2,3]) s.committed(id,'new')
  await s.watch(1)
  assert.deepEqual(attempts,[1])
  await s.detached(1,'target_closed')
  assert.equal(s.slots.get(1)?.problem,'reconnectFailed')
  await s.retry(1)
  await s.detached(1,'canceled_by_user')
  s.beforeNavigate(1,Date.now())
  s.committed(1,'later')
  assert.deepEqual(attempts,[1,1])
  assert.equal(s.enabled,false)
  await s.set(true,true)
  await s.inspect(4,async()=>{await s.detached(4,'target_closed')})
  assert.equal(s.slots.get(4)?.problem,'inspectionDisconnected')
  s.committed(4,'manual')
  await s.watch(4)
  assert.deepEqual(attempts,[1,1,4])
  await s.set(false)
})

test('unknown children are not inherited by the first committed document',()=>{
  const p = new Page(()=>{})
  assert.equal(p.attachChild('old',''),undefined)
  assert.equal(p.attachChild('old-frame','','sub'),undefined)
  p.commit(frame('a'))
  assert.equal(p.hasChild('old'),false)
  assert.equal(p.hasChild('old-frame'),false)
  assert.equal(p.attachChild('new',''),p.snapshot)
  p.finish()
})

test('initial child IDs survive an aborted move in either frame-tree order and register once',()=>{
  for (const abortFirst of [true,false]) {
    const p = new Page(()=>{})
    p.navigating('root','next',Date.now())
    p.attachChild('worker','')
    p.attachChild('worker','')
    p.attachChild('gone','')
    p.attachChild('sub','','frame')
    p.detachChild('gone')
    if (abortFirst) p.failedNavigation()
    p.commit(frame('old'),false,true)
    if (!abortFirst) {
      assert.equal(p.priorLoader,'old')
      p.failedNavigation()
    }
    assert.equal(p.loader,'old')
    assert.equal(p.hasChild('worker'),false)
    const registered:string[] = []
    p.resolveChildren(true,(id,frameId)=>{
      assert.equal(p.attachChild(id,'',frameId),p.snapshot)
      registered.push(id)
    })
    assert.deepEqual(registered,['worker','sub'])
    assert.equal(p.attachChild('worker',''),undefined)
    assert.equal(p.attachChild('nested','worker'),p.snapshot)
    assert.equal(p.snapshot.omitted,false)
    p.finish()
  }
})

test('unknown sessions expire or are discarded without transferring gaps across documents',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for (const action of ['expire','overflow','reject','reload','restore','stop']) {
    const p = new Page(()=>{})
    p.attachChild('first','')
    if (action==='expire') t.mock.timers.tick(30_000)
    if (action==='overflow') for (let i=0;i<256;i++) p.attachChild(String(i),'')
    p.commit(frame('a'),false,true)
    if (action==='stop') p.cancelTimers()
    if (action==='reload') p.commit(frame('b'))
    if (action==='restore') { p.commit(frame('b')); p.commit(frame('a'),true) }
    let count=0
    p.resolveChildren(action!=='reject',()=>count++)
    assert.equal(count,action==='overflow'?256:0)
    assert.equal(p.snapshot.omitted,['expire','overflow','reject'].includes(action))
    assert.equal(p.awaitingChildren,false)
    p.finish()
  }
})

test('resolving or canceling a frame check clears its timer and leaves the next check intact',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const p=new Page(()=>{})
  let calls=0
  for (const action of ['resolve','cancel','expire']) {
    p.beginFrames()
    p.attachChild(action,'')
    p.checkChildren=()=>{ calls++ }
    if (action==='resolve') p.resolveChildren(false,()=>assert.fail())
    if (action==='cancel') p.discardChildren()
    t.mock.timers.tick(30_000)
    assert.equal(calls,action==='expire'?1:0)
    assert.equal(p.awaitingChildren,action==='expire')
  }
  p.finish()
  assert.equal(p.checkChildren,undefined)
  assert.equal(p.awaitingChildren,false)
})

const nestedTree:Protocol.Page.FrameTree[] = [{
  frame:{...frame('b'),id:'direct',parentId:'root'},
  childFrames:[{frame:{...frame('c'),id:'nested',parentId:'direct'}}]
}]

test('initial frame membership honors live detach, swaps, loader changes and a newer document',()=>{
  for (const action of ['detach','change','parent','reparent','supersede','reject','overflow']) {
    const p=new Page(()=>{})
    p.beginFrames()
    if (action==='detach') p.detachFrame('direct')
    if (action==='change') p.commit({...frame('new'),id:'nested',parentId:'direct'})
    if (action==='reparent') p.attachFrame('nested','other')
    if (action==='overflow') for (let i=0;i<=limit;i++) p.attachFrame(String(i),'root')
    p.seedFrames(nestedTree)
    if (action==='parent') p.commit({...frame('updated'),id:'direct',parentId:'root'})
    p.commit(frame('a'),false,true)
    if (action==='supersede') p.commit(frame('next'))
    p.resolveChildren(action!=='reject',()=>assert.fail())
    assert.equal(p.frames.get('nested'),action==='change'?'new':undefined)
    assert.equal(p.frames.has('direct'),['change','parent','reparent'].includes(action))
    assert.equal(p.snapshot.omitted,action==='reject'||action==='overflow')
    p.finish()
  }
})

test('early frame resources need the matching loader, are bounded and never cross a commit',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for (const action of ['complete','pending','abort','supersede','expired','changed','failed','cached']) {
    const p=new Page(()=>{})
    p.beginFrames()
    if (action==='abort') p.navigating('root','next',Date.now())
    p.request('',{...request('c','test','Fetch'),frameId:'nested'})
    if (action==='cached') p.cached('','test')
    if (action==='failed') p.failed('','test')
    const reply={...response('c','test'),frameId:'nested',type:'Fetch' as const}
    if (action!=='pending') p.response('',reply)
    assert.equal(p.displayed.rows.length,0)
    if (action==='expired') t.mock.timers.tick(30_000)
    p.seedFrames(nestedTree)
    if (action==='changed') p.commit({...frame('other'),id:'nested',parentId:'direct'})
    p.commit(frame('a'),false,true)
    if (action==='abort') p.failedNavigation()
    if (action==='supersede') p.commit(frame('next'))
    p.resolveChildren(true,()=>assert.fail())
    if (action==='pending') p.response('',reply)
    const valid=['complete','pending','abort','cached'].includes(action)
    assert.equal(p.snapshot.rows.length,valid?1:0,action)
    assert.equal(p.snapshot.omitted,action==='expired'||action==='changed',action)
    if (action==='cached') assert.equal(p.snapshot.rows[0].item.context.evidence,'cache')
    assert.equal(p.snapshot.main,undefined)
    assert.doesNotMatch(JSON.stringify(p.snapshot),/secret/)
    p.finish()
  }
})

test('setup never holds the four attach permits, stop or a newer session hostage', async()=>{
  const setup = Promise.withResolvers<void>()
  const stored = new Set<number>()
  const detached:number[]=[]
  const s = new Sessions({
    attach:async()=>{},detach:async id=>{detached.push(id);stored.delete(id)},
    configure:()=>setup.promise,icon:async()=>{},save:async()=>{},
    saveAttached:async id=>{stored.add(id)}
  })
  await s.set(true)
  await Promise.all(Array.from({length:5},(_,i)=>s.watch(i)))
  await setImmediate()
  assert.equal(stored.size,5)
  const check = s.inspect(0,async()=>assert.fail('cancelled inspection'))
  await setImmediate()
  await s.set(false)
  await check
  assert.equal(stored.size,0)
  assert.equal(detached.length,5)
  await s.set(true)
  await s.watch(0)
  await s.suspend(0)
  assert.equal(stored.size,0)
  setup.reject(Error('detached'))
  await setImmediate()
  assert.equal(s.slots.size,0)
})

test('a live setup error disconnects and records conflict after clearing ownership',async()=>{
  const log:string[]=[]
  const setup=Promise.withResolvers<void>()
  const s=new Sessions({
    attach:async()=>{},detach:async()=>{log.push('detach')},configure:()=>setup.promise,
    saveAttached:async()=>{log.push('owned')},saveProblem:async(_,reason)=>{log.push(String(reason))},
    icon:async()=>{},save:async()=>{}
  })
  await s.set(true)
  await s.watch(1)
  setup.reject(Error('Network.enable'))
  await setImmediate()
  assert.deepEqual(log,['owned','detach','conflict'])
  assert.equal(s.slots.get(1)?.problem,'conflict')
  assert.equal(s.slots.get(1)?.owned,false)
  await s.set(false)
})

test('automatic mode returns after attach while explicit inspections wait for readiness', async () => {
  const configure = Promise.withResolvers<void>()
  const paint = Promise.withResolvers<void>()
  const calls:string[] = []
  const s = new Sessions({
    attach:async id => { calls.push('attach'+id) },
    detach:async id => { calls.push('detach'+id) },
    icon:async () => paint.promise, save:async () => {},
    configure:async (id,p) => { await configure.promise; p.commit(frame('a')); calls.push('ready'+id) }
  })
  await s.set(true,true)
  await s.set(true,false)
  const first = s.watch(1)
  const second = s.watch(2)
  const waitForTab = s.watch(1).then(() => calls.push('modeReady'))
  await setImmediate()
  assert.deepEqual(calls,['attach1','attach2','modeReady'])
  const inspect = s.inspect(2,async()=>{calls.push('reload')})
  await setImmediate()
  assert.ok(!calls.includes('reload'))
  configure.resolve()
  paint.resolve()
  await Promise.all([first,second,waitForTab,inspect])
  assert.ok(calls.indexOf('reload') > calls.indexOf('ready2'))
  const p = s.slots.get(1)!.page
  navigation(p)
  p.commit(frame('b'))
  assert.ok(p.snapshot.main)
  await s.inspect(1,async () => {
    assert.equal(p.snapshot.main,undefined)
    p.request('',request('c'))
    p.response('',response('c'))
    p.commit(frame('c'))
  })
  assert.equal(p.snapshot.main?.context.evidence,'network')
  assert.equal(s.manual,false)
  assert.ok(s.slots.get(1)?.owned && s.slots.get(2)?.owned)
  assert.equal(calls.filter(c=>c.startsWith('attach')).length,2)
  assert.equal(calls.filter(c=>c.startsWith('detach')).length,0)
  await s.set(false)
})

test('reload recovery waits for a decision and never rolls back a slow or superseding request', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const p = page()
  navigation(p)
  p.commit(frame('b'))
  const original = p.snapshot
  let resets = 0
  p.beginInspection()
  p.restoreWorker = () => { resets++ }
  p.waitForReload(async()=>true)
  p.beforeUnloadOpened('root')
  t.mock.timers.tick(10000)
  p.dialogClosed('other',false)
  assert.equal(p.navigatingAway,true)
  p.dialogClosed('root',false)
  assert.equal(p.snapshot,original)
  assert.equal(resets,1)

  p.beginInspection()
  p.waitForReload(async()=>true)
  t.mock.timers.tick(5000)
  await setImmediate()
  assert.equal(p.snapshot,original)
  assert.equal(p.navigatingAway,false)

  p.beginInspection()
  const delayed = Promise.withResolvers<boolean>()
  p.waitForReload(()=>delayed.promise)
  t.mock.timers.tick(5000)
  p.request('',request('c'))
  delayed.resolve(true)
  await setImmediate()
  t.mock.timers.tick(6000)
  assert.equal(p.navigatingAway,true)
  p.response('',liveResponse('c'))
  p.commit(frame('c'))
  assert.ok(p.snapshot.main)
  assert.notEqual(p.snapshot,original)

  p.beginInspection()
  p.waitForReload(async()=>true)
  p.beforeUnloadOpened('root')
  p.dialogClosed('root',true)
  p.request('',request('d'))
  p.request('',request('e'))
  t.mock.timers.tick(6000)
  await setImmediate()
  assert.equal(p.loader,'e')
  p.finish()
})

test('only the main assessment survives restart, bound to the tab and committed document', async () => {
  const store = new Map<number,Summary>()
  const driver:Driver = {
    attach:async()=>{}, detach:async()=>{}, configure:async(_,p)=>p.commit(frame('a')),
    icon:async()=>{}, save:async()=>{},
    saveSummary:async(id,summary)=>{ if (summary) store.set(id,summary); else store.delete(id) }
  }
  const s = new Sessions(driver)
  await s.set(true,true)
  for (const id of [1,2]) {
    await s.inspect(id,async()=>{
      const p = s.slots.get(id)!.page
      if (id===1) s.committed(id,'doc1')
      navigation(p)
      p.commit(frame('b'))
    })
    if (id===2) s.committed(id,'doc2')
  }
  await setImmediate()
  assert.equal(store.size,2)
  const main = s.slots.get(1)!.page.snapshot.main!
  const summary = summarize('doc1',{...main,candidate:{...noChain(),certs:[
    {role:'leaf',fingerprint:'private',key:main.axes.group,signature:main.axes.handshake}
  ]}})
  assert.deepEqual(store.get(1),summary)
  assert.doesNotMatch(JSON.stringify(summary),/example\.org|private|secret|connectionId|fingerprint|certs|rows/)
  const next = new Sessions(driver)
  await next.set(true,true)
  assert.equal(next.restore(1,main.origin,'new-document',summary),false)
  assert.equal(next.restore(1,main.origin,'doc1',summary),true)
  assert.equal(next.restore(2,main.origin,'doc2',store.get(2)!),true)
  const slot = next.slots.get(1)!
  assert.equal(slot.summaryOnly,true)
  assert.equal(slot.owned,false)
  assert.deepEqual(slot.page.snapshot.main?.axes,main.axes)
  assert.equal(slot.page.snapshot.main?.connectionId,undefined)
  next.committed(1,'doc1')
  assert.equal(next.slots.get(1),slot)
  next.committed(1,'different')
  await setImmediate()
  assert.equal(store.has(1),false)
  assert.equal(store.has(2),true)
  await next.set(true,false)
  assert.equal(store.size,0)
})

test('an unrelated error clears a finished check but a failed inspection stays visible',async()=>{
  const driver:Driver = {attach:async()=>{},configure:async()=>{},detach:async()=>{},icon:async()=>{},save:async()=>{}}
  const s = new Sessions(driver)
  await s.set(true,true)
  await s.inspect(1,async()=>{})
  s.errorDocument(1,'error')
  await s.watch(1,{once:true})
  assert.equal(s.slots.get(1)?.once,'finished')
  assert.equal(s.slots.get(1)?.problem,'failed')
  s.errorDocument(1,'error')
  assert.equal(s.slots.get(1)?.problem,'failed')
  s.beforeNavigate(1,Date.now())
  s.errorDocument(1,'different')
  assert.equal(s.slots.has(1),false)
  await s.set(false)
})

test('failed rechecks cannot restore a different or unverifiable document',async()=>{
  for (const current of ['different',undefined]) {
    const p = page()
    navigation(p)
    p.commit(frame('b'))
    const main = p.snapshot.main!
    const saved = summarize('original',main)
    let cleared = false
    const s = new Sessions({
      attach:async()=>{throw Error('busy')},detach:async()=>{},configure:async()=>{},icon:async()=>{},
      save:async()=>{},activeDocument:async()=>current,saveSummary:async(_,summary)=>{cleared=!summary}
    })
    await s.set(true,true)
    assert.ok(s.restore(1,main.origin,'original',saved))
    await s.inspect(1,async()=>assert.fail('a failed attachment cannot reload'))
    const slot = s.slots.get(1)!
    await slot.recovering
    assert.equal(slot.problem,'conflict')
    assert.equal(slot.page.snapshot.main,undefined)
    assert.equal(cleared,true)
    p.finish()
  }
})

test('only a new automatic tab can start Network before attach resolves', async()=>{
  for (const result of ['pass','retry','conflict','stop','setupFailure']) {
    const gate = Promise.withResolvers<void>()
    const calls:string[] = []
    const s = new Sessions({
      attach:()=>{ calls.push('attach'); return gate.promise },
      startNetwork:async()=>{
        calls.push('network')
        if (result==='setupFailure' || (result==='retry' && !calls.includes('configure'))) throw Error()
      },
      configure:async(_id,_page,network)=>{ calls.push('configure'); await network },
      detach:async()=>{ calls.push('detach') },icon:async()=>{},save:async()=>{}
    })
    await s.set(true)
    const watching = s.watch(8,{created:true})
    await setImmediate()
    assert.deepEqual(calls,['attach','network'])
    const slot = s.slots.get(8)!
    assert.equal(slot.owned,false)
    slot.beforeAttach!.push(()=>calls.push('response'))
    const stop = result==='stop' ? s.set(false) : undefined
    if (result==='conflict') gate.reject(Error('busy'))
    else gate.resolve()
    await Promise.all([watching,stop])
    await setImmediate()
    if (result==='conflict') {
      assert.equal(slot.problem,'conflict')
      assert.deepEqual(calls,['attach','network'])
    } else if (result==='stop') {
      assert.deepEqual(calls,['attach','network','detach'])
    } else {
      assert.deepEqual(calls,['attach','network','configure','response',
        ...result==='pass'?[]:['network'],...result==='setupFailure'?['detach']:[]])
      assert.equal(slot.problem,result==='setupFailure'?'conflict':undefined)
    }
    assert.equal(slot.beforeAttach,undefined)
  }
})

test('stale enable failures cannot configure a new session or interrupt stop',async()=>{
  const gate=Promise.withResolvers<void>()
  let commands=0
  const s = new Sessions({
    attach:async()=>{},detach:async()=>{},icon:async()=>{},save:async()=>{},
    startNetwork:()=>{ commands++; return gate.promise },
    configure:async(_id,_page,network)=>{ await network }
  })
  await s.set(true)
  await s.watch(1,{created:true})
  await s.watch(1,{created:true})
  await s.watch(2)
  await s.watch(3,{recover:true})
  assert.equal(commands,1)
  await s.set(true,true)
  await s.watch(4,{created:true})
  await s.set(true,false)
  await s.watch(1)
  gate.reject(Error())
  await setImmediate()
  assert.equal(commands,1)
  assert.ok(s.slots.get(1)?.owned)
  assert.equal(s.slots.get(1)?.problem,undefined)
})

test('on demand ignores other tabs and detaches after the main response, failure and timeout', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const calls: string[] = []
  const s = new Sessions({
    attach:async id => {calls.push('attach'+id)}, detach:async id => {calls.push('detach'+id)},
    configure:async (_,p) => { p.commit(frame('a')) },icon:async () => {},save:async () => {}
  })
  await s.set(true,true)
  await s.watch(4)
  assert.equal(s.slots.size,0)
  await s.inspect(1,async () => {
    const p = s.slots.get(1)!.page
    navigation(p)
    p.commit(frame('b'))
  })
  await setImmediate()
  assert.equal(s.slots.get(1)?.once,'finished')
  assert.ok(s.slots.get(1)?.page.snapshot.main)
  await s.inspect(2,async () => {throw Error()})
  await s.inspect(3,async () => {})
  t.mock.timers.tick(15000)
  await setImmediate()
  assert.equal(s.slots.get(2)?.problem,'failed')
  assert.equal(s.slots.get(3)?.problem,'inspectTimeout')
  assert.deepEqual(calls,['attach1','detach1','attach2','detach2','attach3','detach3'])
  await s.set(true,false)
  assert.equal(s.slots.size,0)
})

