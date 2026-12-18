import test from 'node:test'
import assert from 'node:assert/strict'
import { startFixture, until } from './browser.ts'
import type { Snapshot } from '../../src/page.ts'

test('Auto-monitor switch keeps keyboard focus and respects reduced motion',async t=>{
  const path = process.argv[1].endsWith('minimum.ts') ? process.env.CHROME_144_PATH : process.env.CHROME_PATH
  assert.ok(path)
  const {site,attach,send} = await startFixture(t,path)
  const control = await attach('page','/popup.html?welcome')
  await control("chrome.runtime.sendMessage({consent:'automatic'})")
  const id = await control<number>(`chrome.tabs.create({url:'${site.origin}/'}).then(t=>t.id)`)
  await until('test tab loaded',()=>control(`chrome.tabs.get(${id}).then(t=>t.status==='complete')`))
  await control("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(()=>true)")
  const popup = await attach('page','/popup.html')
  await until('switch ready',()=>popup("document.querySelector('.automatic')?.ariaChecked==='true'"))
  const target = (await send('Target.getTargets')).targetInfos.find(t=>t.url.endsWith('/popup.html'))
  assert.ok(target)
  const {sessionId} = await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})
  await send('Page.bringToFront',undefined,sessionId)
  await popup(`document.addEventListener('transitionrun',e=>{
    if (e.target.matches('.automatic') && e.propertyName.startsWith('background-position')) window.moved=true
  })`)
  const results = []
  for (const motion of ['no-preference','reduce']) {
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:motion}]},sessionId)
    for (const checked of ['false','true']) {
      assert.ok(await popup(`(()=>{
        window.moved=false
        const button=document.querySelector('.automatic')
        button.focus()
        getComputedStyle(button,'::after').backgroundPosition
        return document.activeElement===button
      })()`))
      for (const type of ['keyDown','keyUp'] as const)
        await send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32},sessionId)
      await until('mode changed',()=>popup(`document.querySelector('.automatic')?.ariaChecked==='${checked}'`))
      // Wait for the actual transition, including the switch's pseudo-element.
      const result = await popup<{focus:boolean;moved:boolean}>(`(async()=>{
        const button=document.querySelector('.automatic')
        await Promise.all(button.getAnimations({subtree:true}).map(a=>a.finished))
        await new Promise(requestAnimationFrame)
        return {focus:document.activeElement===button,moved:window.moved}
      })()`)
      t.diagnostic(`${motion} checked=${checked} focus=${result.focus} moved=${result.moved}`)
      results.push(result)
    }
  }
  assert.deepEqual(results.map(r=>r.focus),[true,true,true,true])
  assert.deepEqual(results.map(r=>r.moved),[true,true,false,false])
})

test('the distribution observes TLS without an HTTPS host grant',async t=>{
  const path = process.argv[1].endsWith('minimum.ts') ? process.env.CHROME_144_PATH : process.env.CHROME_PATH
  assert.ok(path)
  const {site,attach} = await startFixture(t,path)
  const control = await attach('page','/popup.html?welcome')
  await until('startup',()=>control("document.readyState==='complete'"))
  assert.equal(await control("chrome.runtime.sendMessage({consent:'automatic'}).then(s=>s.enabled)"),true)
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
  const read = ()=>control<Snapshot & {pending:boolean;warning?:string;running:boolean;loading:boolean}>(`chrome.runtime.sendMessage({id:${id}})`)
  async function check(previous?:number) {
    const result = await until('TLS assessment',async()=>{
      const d = await read()
      return !d.loading && !d.pending && !d.running && d.main && d.main.at!==previous && d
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

test('disclosure gates tab access, rejects silent expansion and clears state on withdrawal',async t=>{
  const path = process.argv[1].endsWith('minimum.ts') ? process.env.CHROME_144_PATH : process.env.CHROME_PATH
  assert.ok(path)
  const {site,attach} = await startFixture(t,path)
  const control = await attach('page','/popup.html?welcome')
  const worker = await attach('service_worker','/monitor.js')
  await until('choice',()=>control("!!document.querySelector('.agree-manual')"))
  const state=()=>control<{enabled:boolean; manual:boolean; scope:string|null}>('chrome.runtime.sendMessage({status:true})')
  assert.equal((await state()).scope,null)
  // Count API calls only. Never log the arguments or responses.
  await worker(`(()=>{
    globalThis.calls=[]
    for(const [api,names] of [[chrome.tabs,['query','get']],[chrome.debugger,['getTargets','attach']],
      [chrome.webNavigation,['getFrame']],[chrome.storage.session,['get']]]){
      for(const name of names){
        const original=api[name]
        api[name]=function(...args){calls.push(name);return original.apply(this,args)}
      }
    }
  })()`)
  const newTab=async()=>{
    const id=await control<number>(`chrome.tabs.create({url:'${site.origin}/slow',active:false}).then(t=>t.id)`)
    await until('load',()=>control(`chrome.tabs.get(${id}).then(t=>t.status==='complete')`))
    return id
  }
  const other=await newTab()
  await control(`chrome.runtime.sendMessage({id:${other},enabled:true,manual:false})`)
  await control(`chrome.runtime.sendMessage({id:${other},inspect:true})`)
  assert.equal((await state()).enabled,false)
  assert.deepEqual(await worker('calls'),[])
  await control("document.querySelector('.agree-manual').click()")
  await until('manual choice',async()=>(await state()).scope==='manual')
  await control(`chrome.runtime.sendMessage({manual:false})`)
  assert.equal((await state()).manual,true)
  await newTab()
  assert.deepEqual(await worker('calls'),[])
  const attached = ()=>control<boolean>(`chrome.debugger.getTargets().then(ts=>ts.some(t=>t.tabId===${other} && t.attached))`)
  await until('review link',()=>control("!!document.querySelector('.review')"))
  await control("document.querySelector('.review').click()")
  await control("document.querySelector('.agree-automatic').click()")
  await until('monitoring',attached)
  await control("chrome.runtime.sendMessage({enabled:false})")
  assert.equal(await attached(),false)
  await worker('calls.length=0')
  await newTab()
  await control(`chrome.runtime.sendMessage({id:${other}})`)
  assert.deepEqual(await worker('calls'),[])
  await control("chrome.runtime.sendMessage({enabled:true})")
  await until('resumed',attached)
  await until('withdrawal control',()=>control("!!document.querySelector('.withdraw')"))
  await control("document.querySelector('.withdraw').click()")
  await until('withdrawal complete',async()=>!(await state()).scope &&
    await control("!!document.querySelector('.agree-manual')"))
  assert.equal((await state()).scope,null)
  assert.equal(await attached(),false)
  assert.deepEqual(await control("chrome.storage.local.get(null)"),{})
  assert.deepEqual(await control("chrome.storage.session.get(null)"),{})
  assert.deepEqual(await control("chrome.alarms.getAll()"),[])
  await worker('calls.length=0')
  await newTab()
  assert.deepEqual(await worker('calls'),[])
})
