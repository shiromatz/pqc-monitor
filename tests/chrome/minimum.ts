import assert from 'node:assert/strict'
import test from 'node:test'
import type { Snapshot } from '../../src/page.ts'
import { startFixture, until } from './browser.ts'
import './access.ts'

type Model = Partial<Snapshot> & {enabled:boolean; manual:boolean; loading:boolean; pending?:boolean}

test('the minimum supported Chrome starts the extension and assesses a TLS page', {timeout:60_000}, async t=>{
  const executable = process.env.CHROME_144_PATH
  assert.ok(executable,'Set CHROME_144_PATH to the Chrome for Testing 144 executable')
  const {site,attach,product,send} = await startFixture(t,executable,'dist',true)
  const control = await attach('page','/popup.html?welcome')
  await until('extension startup',()=>control("document.readyState==='complete' && !!chrome.tabs"))
  assert.equal(await control("chrome.runtime.sendMessage({consent:'automatic'}).then(s=>s.enabled)"),true)
  const minimum = await control<string>('chrome.runtime.getManifest().minimum_chrome_version')
  assert.equal(product.split('/')[1].split('.')[0],minimum)

  // Give the extension time to attach before the measured navigation.
  const id = await control<number>(`chrome.tabs.create({url:'${site.origin}/',active:true}).then(t=>t.id)`)
  const read = ()=>control<Model>(`chrome.runtime.sendMessage({id:${id}})`)
  const initial = await until('the first page and debugger attachment',async()=>{
    const d = await read()
    return d.enabled && !d.manual && !d.pending && !d.loading &&
      await control<boolean>(`chrome.debugger.getTargets().then(ts=>ts.some(t=>t.tabId===${id} && t.attached))`) && d
  })
  const target = await control<string>(`chrome.debugger.getTargets().then(ts=>ts.find(t=>t.tabId===${id}).id)`)
  const own = ()=>control<boolean>(`chrome.debugger.sendCommand({tabId:${id}},'Target.getTargetInfo')
    .then(r=>r.targetInfo.type==='page' && r.targetInfo.targetId==='${target}',()=>false)`)
  assert.equal(await own(),true)
  await control(`chrome.runtime.sendMessage({id:${id},manual:true})`)
  const {sessionId} = await send('Target.attachToTarget',{targetId:target,flatten:true})
  try { assert.equal(await own(),false) }
  finally { await send('Target.detachFromTarget',{sessionId}) }
  await control(`chrome.runtime.sendMessage({id:${id},manual:false})`)
  await until('monitor ready again',async()=>await own() && !(await read()).pending)
  await control(`chrome.tabs.update(${id},{url:'${site.origin}/minimum'}).then(()=>true)`)
  const main = await until('a fresh assessment',async()=>{
    const d = await read()
    return !d.pending && !d.loading && d.main?.at!==initial.main?.at && d.main
  })
  const {group,cipher,chain,handshake} = main.axes
  t.diagnostic([main.protocol,group.name,cipher.name,chain.status,handshake.name].join(' / '))
  assert.equal(main.origin,site.origin)
  assert.equal(main.context.evidence,'network')
  assert.equal(main.context.secure,true)
  assert.equal(main.protocol,'TLS 1.3')
  assert.ok(group.status==='hybrid' || group.status==='classical')
  assert.ok(cipher.status==='adequate' || cipher.status==='strong')
  assert.equal(handshake.status,'classical')
  assert.equal(chain.status,'classical')
  assert.equal(chain.estimated,true)
  assert.equal(main.overall,'red')

  await control("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(()=>true)")
  const popup = await attach('page','/popup.html')
  await until('popup assessment',()=>popup(`document.querySelector('.host')?.textContent==='${site.origin}' &&
    document.querySelectorAll('.matrix .tile').length===4`))
  const colors = await popup(`[...document.querySelectorAll('.matrix .tile')].map(t=>t.classList[1])`)
  assert.deepEqual(colors,[group.status==='hybrid'?'green':'red','green','red','red'])
})
