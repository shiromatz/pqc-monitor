import assert from 'node:assert/strict'
import test from 'node:test'
import type { Protocol } from 'devtools-protocol'
import { Page } from '../src/page.ts'
import { Collector } from '../src/collector.ts'
import { Sessions, type Driver } from '../src/sessions.ts'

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
function page() {
  const p = new Page(() => {})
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
      p.request('',request('b'))
      const r = response('b','1','X25519')
      r.response[kind] = true
      p.response('',r)
      assert.equal(p.snapshot.main?.overall,'yellow')
      assert.equal(p.snapshot.main?.context.evidence,kind==='fromDiskCache'?'cache':'worker')
    }
  } finally { p.cancelTimers() }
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

test('response before certificate, navigation invalidates pending associations', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const p = page()
  for (const loader of ['a','b']) {
    const q = request(loader)
    const r = response(loader)
    const time = Date.now()
    r.response.responseTime = time
    p.request('',q)
    p.web.begin('web',url,q.wallTime*1000,true)
    p.response('',r)
    p.web.headers('web',url,time,200,{certificates:[],state:'broken'})
    if (loader==='b') p.reset('c')
    t.mock.timers.tick(300)
    assert.equal(p.snapshot.main?.overall,loader==='a'?'red':undefined)
  }
  p.cancelTimers()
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
  assert.equal(s.slots.get(5)?.icon,'yellow')
})

