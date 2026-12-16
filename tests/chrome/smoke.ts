import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Snapshot } from '../../src/page.ts'
import { launch, until } from './browser.ts'
import { startSite } from './site.ts'

type Model = Partial<Snapshot> & {manual:boolean; loading:boolean; running?:boolean; pending?:boolean}

test('built extension in Chrome for Testing',{timeout:90_000},async t=>{
  const executable = process.env.CHROME_PATH
  assert.ok(executable,'Set CHROME_PATH to the Chrome for Testing executable')
  const dir = await mkdtemp(join(tmpdir(),'pqc-monitor-'))
  let site:Awaited<ReturnType<typeof startSite>>|undefined
  let browser:ReturnType<typeof launch>|undefined
  t.after(async()=>{
    try { await browser?.close() }
    finally {
      site?.close()
      await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150})
    }
  })
  site = await startSite(dir)
  const {origin} = site
  browser = launch(executable,site.profile)
  const {send,attach} = browser
  t.diagnostic((await send('Browser.getVersion')).product)
  await send('Browser.setDownloadBehavior',{behavior:'deny'})
  const worker = await attach('service_worker','/monitor.js')
  const control = await attach('page','/popup.html?welcome')
  await until('welcome page',()=>control("document.readyState==='complete' && !!chrome.tabs"))
  // Observe successful subscriptions and payload presence, never body contents.
  await worker(`(()=>{
    const send=chrome.debugger.sendCommand
    const trace=globalThis.networkTrace={subscriptions:[],posts:[]}
    chrome.debugger.sendCommand=function(target,method,...args){
      const reply=send.call(this,target,method,...args)
      if (method==='Network.enable') reply.then(()=>{
        trace.subscriptions.push({child:!!target.sessionId,options:args[0]})
      },()=>{})
      return reply
    }
    const observe=(s,method,p)=>{
      if (method!=='Network.requestWillBeSent' || p.request.method!=='POST') return
      trace.posts.push({child:!!s.sessionId,body:p.request.postData!==undefined || !!p.request.postDataEntries?.length})
    }
    chrome.debugger.onEvent.addListener(observe)
    globalThis.stopNetworkTrace=()=>{
      chrome.debugger.sendCommand=send
      chrome.debugger.onEvent.removeListener(observe)
      return trace
    }
  })()`)
  const id = await control<number>(`chrome.tabs.create({url:'${origin}/',active:true}).then(t=>t.id)`)
  const read = ()=>control<Model>(`chrome.runtime.sendMessage({id:${id}})`)
  const attached = ()=>control<boolean>(`chrome.debugger.getTargets().then(ts=>ts.some(t=>t.tabId===${id} && t.attached))`)
  const update = (path:string)=>control(`chrome.tabs.update(${id},{url:'${origin}${path}'}).then(()=>true)`)
  const observed = (at?:number,loading=false)=>until('a new main document result',async()=>{
    const d = await read()
    return d.main && d.main.at!==at && !d.issue && !d.pending && !d.running && d.loading===loading && d
  })
  async function go(path:string) {
    const at = (await read()).main?.at
    await update(path)
    return observed(at,path==='/loading')
  }
  async function abort(path:string) {
    // A completed HTTP response can precede ERR_ABORTED. Wait for the
    // navigation event before testing that the old observation survived.
    const error = await control(`new Promise((resolve,reject)=>{
      const url='${origin}${path}'
      function failed(e) {
        if(e.tabId!==${id} || e.frameId!==0 || e.url!==url) return
        chrome.webNavigation.onErrorOccurred.removeListener(failed)
        resolve(e.error)
      }
      chrome.webNavigation.onErrorOccurred.addListener(failed)
      chrome.tabs.update(${id},{url}).catch(reject)
    })`)
    assert.equal(error,'net::ERR_ABORTED')
    return until('cancelled navigation to settle',async()=>{
      const d = await read()
      return !d.loading && !d.pending && d
    })
  }
  const resources = (d:Model)=>d.rows?.reduce((n,r)=>n+(r.item.role==='resource'?r.count:0),0) ?? 0
  async function fetchResource() {
    const count = resources(await read())
    const status = await worker(`chrome.debugger.sendCommand({tabId:${id}},'Runtime.evaluate',{
      expression:"fetch('/data').then(r=>r.status)",awaitPromise:true,returnByValue:true
    }).then(r=>r.result.value)`)
    assert.equal(status,200)
    await until('the monitored page to count a new resource',async()=>resources(await read())>count)
  }
  await until('automatic monitoring',attached)
  await until('first load',()=>control(`chrome.tabs.get(${id}).then(t=>t.status==='complete' && !t.pendingUrl)`))

  await t.test('tabs and child workers observe requests without buffering the test payloads',async()=>{
    const evaluate = (expression:string)=>worker(`chrome.debugger.sendCommand({tabId:${id}},'Runtime.evaluate',{
      expression:${JSON.stringify(expression)},awaitPromise:true,returnByValue:true
    }).then(r=>r.result.value)`)
    let trace
    try {
      await go('/buffers')
      await evaluate("globalThis.probe=new Worker('/post.js');true")
      await until('worker subscription',()=>worker('networkTrace.subscriptions.some(s=>s.child)'))
      const before = resources(await read())
      assert.equal(await evaluate("fetch('/data',{method:'POST',body:'x'.repeat(1024)}).then(r=>r.text())"),'ok')
      assert.equal(await evaluate("new Promise(resolve=>{probe.onmessage=e=>resolve(e.data);probe.postMessage(1)})"),'ok')
      await until('both responses in the traffic list',async()=>resources(await read())>=before+2)
    } finally {
      trace = await worker<{subscriptions:{child:boolean;options:object}[];posts:object[]}>('stopNetworkTrace()')
    }
    const options = {maxTotalBufferSize:0,maxResourceBufferSize:0,maxPostDataSize:1}
    for (const child of [false,true])
      assert.deepEqual(trace.subscriptions.find(s=>s.child===child)?.options,options)
    assert.deepEqual(trace.posts,[{child:false,body:false},{child:true,body:false}])
  })

  await t.test('downloads and no-content navigations keep the live document',async()=>{
    const initial = await go('/ready')
    assert.equal(initial.main?.context.secure,true)
    for (const path of ['/download','/204','/205']) {
      const d = await abort(path)
      assert.equal(d.issue,undefined,path)
      assert.equal(d.main?.at,initial.main?.at,path)
      await fetchResource()
    }
  })

  await t.test('a cookie redirect to the same URL preserves the classical estimate',async()=>{
    const redirected = await go('/self')
    const direct = await go('/self')
    assert.equal(redirected.rows?.find(r=>r.item.role==='redirect')?.count,1)
    assert.ok(!direct.rows?.some(r=>r.item.role==='redirect'))
    assert.equal(direct.main?.axes.chain.status,'classical')
    assert.equal(direct.main?.axes.chain.estimated,true)
    assert.deepEqual(redirected.main?.axes.chain,direct.main?.axes.chain)
  })

  // The popup uses the active tab. Opening the same extension page in an
  // inactive tab lets it stay mounted through a complete load.
  await go('/loading')
  await control("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(()=>true)")
  const popup = await attach('page','/popup.html')
  const visible = (condition:string)=>until(condition,()=>popup<boolean>(condition))
  await visible(`document.querySelector('.host')?.textContent==='${origin}' && !!document.querySelector('.topic')`)

  await t.test('popup preserves an open explanation, focus and scroll during loading',async()=>{
    try {
      await popup(`(()=>{
        document.querySelector('[data-panel="main-reasons"]').open=true
        const button=document.querySelector('.topic')
        button.click()
        button.focus()
        window.scrollTo(0,100)
      })()`)
      const scroll = await popup<number>('window.scrollY')
      assert.ok(scroll>0)
      await fetchResource()
      await visible(`!!document.querySelector('[data-panel="traffic"] details')`)
      const controls = `[document.querySelector('[data-panel="main-reasons"]').open,
        document.querySelector('.topic').getAttribute('aria-expanded'),
        document.activeElement===document.querySelector('.topic'),window.scrollY]`
      assert.deepEqual(await popup(controls),[true,'true',true,scroll])
      site?.finishLoad()
      await visible("document.querySelector('.inspect')?.disabled===false")
      assert.deepEqual(await popup(controls),[true,'true',true,scroll])
    } finally { site?.finishLoad() }
  })

  await t.test('slow inspection keeps Fetch enabled through both certificate reads',async()=>{
    const initial = await go('/slow')
    await visible(`document.querySelector('.inspect')?.disabled===false &&
      document.querySelector('[data-panel="main-reasons"]')?.open===false`)
    // Record command order only. All commands and results go to Chrome unchanged.
    await worker(`(()=>{
      const original=chrome.debugger.sendCommand
      const methods=[]
      chrome.debugger.sendCommand=function(target,method,...args){
        if(target.tabId===${id} && ['Fetch.enable','Network.getCertificate','Fetch.disable'].includes(method))
          methods.push(method)
        return original.call(this,target,method,...args)
      }
      globalThis.endTrace=()=>{chrome.debugger.sendCommand=original;return methods}
    })()`)
    let methods
    try {
      await popup("document.querySelector('.inspect').click()")
      await observed(initial.main?.at)
    } finally { methods = await worker('endTrace()') }
    assert.deepEqual(methods,['Fetch.enable','Network.getCertificate','Network.getCertificate','Fetch.disable'])
    assert.equal(await attached(),true)
  })

  await t.test('on-demand inspection detaches, retains its snapshot on 204 and clears it on commit',async()=>{
    await visible("document.querySelector('.inspect')?.disabled===false")
    await popup("document.querySelector('.automatic').click()")
    await visible(`document.querySelector('.automatic')?.getAttribute('aria-checked')==='false'`)
    await until('automatic monitor to detach',async()=>!await attached())
    await popup("document.querySelector('.inspect').click()")
    const once = await observed()
    assert.equal(once.manual,true)
    assert.equal(once.main?.context.evidence,'network')
    await until('on-demand monitor to detach',async()=>!await attached())
    assert.equal((await abort('/204')).main?.at,once.main?.at)
    await update('/different')
    await until('new committed document',()=>control(`chrome.tabs.get(${id}).then(t=>
      t.url==='${origin}/different' && t.status==='complete')`))
    assert.equal((await read()).main,undefined)
  })

  await t.test('retry reconnects a conflicted tab without reloading it',async()=>{
    // Hold a real debugger attachment from the extension's control page while
    // switching back to automatic monitoring. Only this test releases it.
    await control(`chrome.debugger.attach({tabId:${id}},'1.3')`)
    try {
      await popup("document.querySelector('.automatic').click()")
      await visible("document.querySelector('.retry')?.disabled===false")
      assert.equal((await read()).issue,'conflict')
      assert.equal(await attached(),true)
    } finally { await control(`chrome.debugger.detach({tabId:${id}})`) }
    await popup("document.querySelector('.retry').click()")
    await visible("!!document.querySelector('.inspect:not(.retry)')")
    assert.equal(await attached(),true)
    const reconnected = await read()
    assert.equal(reconnected.main,undefined)
    assert.equal(reconnected.loading,false)
    assert.notEqual(reconnected.issue,'conflict')
    assert.equal((await go('/after-retry')).main?.context.secure,true)
  })
})
