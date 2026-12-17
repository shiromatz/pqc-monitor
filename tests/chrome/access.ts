import test from 'node:test'
import assert from 'node:assert/strict'
import { startFixture, until } from './browser.ts'
import type { Snapshot } from '../../src/page.ts'

test('the distribution observes TLS without an HTTPS host grant',async t=>{
  const path = process.argv[1].endsWith('minimum.ts') ? process.env.CHROME_144_PATH : process.env.CHROME_PATH
  assert.ok(path)
  const {site,attach} = await startFixture(t,path)
  const control = await attach('page','/popup.html?welcome')
  await until('startup',()=>control("document.readyState==='complete'"))
  assert.deepEqual(await control("chrome.permissions.getAll().then(p=>p.origins)"),[])
  const worker = await attach('service_worker','/monitor.js')
  await worker(`(()=>{
    globalThis.restricted=[]
    const send=chrome.debugger.sendCommand
    chrome.debugger.sendCommand=function(target,method,...args){
      if(['Network.getCertificate','Network.setBypassServiceWorker','Fetch.enable'].includes(method))
        restricted.push(method)
      return send.call(this,target,method,...args)
    }
  })()`)
  const id = await control<number>(`chrome.tabs.create({url:'${site.origin}/slow'}).then(t=>t.id)`)
  const read = ()=>control<Snapshot & {pending:boolean;warning?:string;running:boolean}>(`chrome.runtime.sendMessage({id:${id}})`)
  async function check(previous?:number) {
    const result = await until('TLS assessment',async()=>{
      const d = await read()
      return !d.pending && !d.running && d.main && d.main.at!==previous && d
    })
    assert.equal(result.main?.protocol,'TLS 1.3')
    assert.equal(result.main?.axes.chain.status,'unknown')
    assert.equal(result.warning,'noPermission')
    assert.deepEqual(await worker('restricted'),[])
    return result.main?.at
  }
  const first=await check()
  await control(`chrome.runtime.sendMessage({id:${id},inspect:true})`)
  await check(first)
})
