import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import test from 'node:test'
import type { Snapshot } from '../../src/page.ts'
import { startFixture, until } from './browser.ts'
import './access.ts'
import './navigation.ts'

type Model = Partial<Snapshot> & {manual:boolean; loading:boolean; running?:boolean; pending?:boolean; summaryOnly?:boolean}

test('built extension in Chrome for Testing',{timeout:150_000},async t=>{
  const executable = process.env.CHROME_PATH
  assert.ok(executable,'Set CHROME_PATH to the Chrome for Testing executable')
  const {site,send,attach} = await startFixture(t,executable,'dist',true)
  const {origin} = site
  const worker = await attach('service_worker','/monitor.js')
  const control = await attach('page','/popup.html?welcome')
  await until('welcome page',()=>control("document.readyState==='complete' && !!chrome.tabs"))
  assert.equal(await control("chrome.runtime.sendMessage({consent:'automatic'}).then(s=>s.enabled)"),true)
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
      site.finishLoad()
      await visible("document.querySelector('.inspect')?.disabled===false")
      assert.deepEqual(await popup(controls),[true,'true',true,scroll])
    } finally { site.finishLoad() }
  })

  await t.test('Speculation Rules prefetch explains four yellow cells until the inspection button reloads the page',async t=>{
    const start = await go('/speculation')
    const requests = site.targetRequests
    await until('Chrome to prefetch the link',async()=>requests.prefetched===1)
    await worker(`chrome.debugger.sendCommand({tabId:${id}},'Runtime.evaluate',{
      expression:"document.getElementById('next').click()",userGesture:true
    }).then(()=>true)`)
    const cached = await observed(start.main?.at)
    assert.deepEqual(requests,{prefetched:1,direct:0})
    assert.equal(cached.main?.context.evidence,'prefetch')
    assert.equal(cached.main?.overall,'yellow')
    assert.equal(cached.main?.connectionId,undefined)
    const hint = `chrome.i18n.getMessage('prefetchInspect',[chrome.i18n.getMessage('inspectFresh')])`
    await visible(`document.body.textContent.includes(${hint}) && document.querySelector('.inspect')?.disabled===false`)
    assert.equal(await popup("document.querySelector('.matrix').querySelectorAll('.tile.yellow').length"),4)
    assert.equal(await popup("document.body.textContent.includes(chrome.i18n.getMessage('cache'))"),false)
    await popup("document.querySelector('.inspect').click()")
    const direct = await observed(cached.main?.at)
    assert.deepEqual(requests,{prefetched:1,direct:1})
    assert.equal(direct.main?.context.evidence,'network')
    assert.equal(direct.main?.context.secure,true)
    await visible(`!document.body.textContent.includes(${hint}) && !!document.querySelector('.matrix .tile.green')`)
    t.diagnostic('One prefetch, no direct request on click, one direct request after inspection')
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

  await t.test('cancelling beforeunload restores the live page and allows a second check',async()=>{
    const initial = await go('/edited')
    await visible("document.querySelector('.inspect')?.disabled===false")
    const command = (method:string,params:object)=>worker(`chrome.debugger.sendCommand(
      {tabId:${id}},'${method}',${JSON.stringify(params)}).then(()=>true)`)
    // Chrome requires user activation before it shows a real leave prompt.
    for (const type of ['mousePressed','mouseReleased'])
      await command('Input.dispatchMouseEvent',{type,x:30,y:30,button:'left',clickCount:1})
    await worker(`(()=>{
      globalThis.prompts=0
      function count(s,event,p) {
        if (s.tabId===${id} && event==='Page.javascriptDialogOpening' && p.type==='beforeunload')
          prompts++
      }
      chrome.debugger.onEvent.addListener(count)
      globalThis.stopCounting=()=>chrome.debugger.onEvent.removeListener(count)
    })()`)
    try {
      await popup("document.querySelector('.inspect').click()")
      await until('first leave prompt',()=>worker('prompts===1'))
      await wait(5300)
      assert.equal((await read()).pending,true)
      await command('Page.handleJavaScriptDialog',{accept:false})
      const restored = await until('cancelled check to settle',async()=>{
        const d = await read()
        return !d.pending && !d.loading && d
      },3000)
      assert.equal(restored.issue,undefined)
      assert.equal(restored.main?.at,initial.main?.at)
      assert.deepEqual(restored.main?.axes,initial.main?.axes)
      await fetchResource()
      await visible("document.querySelector('.inspect')?.disabled===false")
      await popup("document.querySelector('.inspect').click()")
      await until('second leave prompt',()=>worker('prompts===2'))
      await command('Page.handleJavaScriptDialog',{accept:true})
      assert.equal((await observed(initial.main?.at)).main?.context.secure,true)
      assert.equal(await attached(),true)
    } finally {
      await worker('stopCounting()')
      await command('Page.handleJavaScriptDialog',{accept:true}).catch(()=>{})
    }
    await command('Runtime.evaluate',{expression:'onbeforeunload=null'})
    await go('/after-edit')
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

  await t.test('a foreign extension frame disconnects monitoring until the next document commits',async t=>{
    await worker(`(()=>{
      const original=chrome.debugger.attach
      const trace=globalThis.reconnectTrace={attempts:0,reasons:[],commits:0}
      chrome.debugger.attach=function(target,...args){
        if(target.tabId===${id}) trace.attempts++
        return original.call(this,target,...args)
      }
      const detached=(target,reason)=>{if(target.tabId===${id}) trace.reasons.push(reason)}
      const committed=d=>{if(d.tabId===${id} && d.frameId===0) trace.commits++}
      chrome.debugger.onDetach.addListener(detached)
      chrome.webNavigation.onCommitted.addListener(committed)
      globalThis.endReconnectTrace=()=>{
        chrome.debugger.attach=original
        chrome.debugger.onDetach.removeListener(detached)
        chrome.webNavigation.onCommitted.removeListener(committed)
      }
    })()`)
    try {
      await update('/embedded')
      await until('target_closed',()=>worker("reconnectTrace.reasons.includes('target_closed')"))
      assert.equal((await read()).issue,'disconnected')
      await visible("!!document.querySelector('.retry') && document.body.textContent.includes(chrome.i18n.getMessage('disconnected'))")
      await update('/held')
      try {
        await until('restricted frame rejects early retry before release',async()=>
          site.waiting && await worker('reconnectTrace.attempts===1') && (await read()).issue==='disconnected')
      } finally { site.release() }
      await until('automatic reconnect',async()=>await attached() && !(await read()).loading)
      await fetchResource()
      const trace = await worker('reconnectTrace')
      assert.deepEqual(trace,{attempts:2,reasons:['target_closed'],commits:2})
      const resumed = await read()
      assert.equal(resumed.issue,'lateStart')
      t.diagnostic('One rejected early attempt and one fallback, no reload, first response missed')
      await visible(`document.querySelector('.inspect:not(.retry)')?.disabled===false &&
        document.querySelector('.manual-hint')?.textContent===chrome.i18n.getMessage('missedHint') &&
        document.body.textContent.includes(chrome.i18n.getMessage('lateStart'))`)
      await popup("document.querySelector('.inspect').click()")
      await until('inspection reload at the held URL',async()=>site.waiting)
      site.release()
      assert.equal((await observed()).main?.context.secure,true)
      await visible("document.querySelector('.manual-hint')?.textContent===chrome.i18n.getMessage('freshHint')")
    } finally { await worker('endReconnectTrace()') }
  })

  await t.test('a 40-second wait for the main HTTPS response keeps the request match',async t=>{
    const before = await read()
    const start = Date.now()
    await update('/slow-main')
    await wait(37_000)
    const result = await observed(before.main?.at)
    const elapsed = Date.now()-start
    assert.ok(elapsed>=40_000)
    assert.equal(result.main?.context.evidence,'network')
    assert.equal(result.main?.context.secure,true)
    assert.ok(!result.main?.responseOnly)
    assert.equal(result.main?.axes.chain.estimated,true)
    assert.equal(result.omitted,false)
    t.diagnostic('Matched main response after '+(elapsed/1000).toFixed(1)+' seconds')
  })

  // This must run last. Debugging monitor.js itself would prevent idle shutdown.
  await t.test('a one-time summary survives natural worker shutdown only for the same document',async t=>{
    // A one-time inspection reloads the current URL and has a 15-second limit.
    await go('/one-time')
    await visible("document.querySelector('.inspect')?.disabled===false")
    await popup("document.querySelector('.automatic').click()")
    await visible(`document.querySelector('.automatic')?.getAttribute('aria-checked')==='false'`)
    await until('automatic detach',async()=>!await attached())
    await popup("document.querySelector('.inspect').click()")
    const before = await observed()
    await until('one-time detach',async()=>!await attached())
    const title = ()=>control<string>(`chrome.action.getTitle({tabId:${id}})`)
    const key = 'summary.'+id
    const saved = ()=>control(`chrome.storage.session.get('${key}').then(s=>s['${key}']??null)`)
    const entry = await until('session summary',saved)
    assert.doesNotMatch(JSON.stringify(entry),/fixture\.invalid|connectionId|fingerprint|certs|rows/)
    const cells = `[...document.querySelector('.matrix').querySelectorAll('.tile')].map(e=>[e.className,e.textContent])`
    await visible(`document.querySelector('.inspect')?.disabled===false &&
      document.querySelector('.hero')?.textContent.includes(chrome.i18n.getMessage('inspected'))`)
    const icon = await title()
    const originalCells = await popup<string[][]>(cells)
    assert.equal(originalCells.length,4)
    const popupId = await popup<number>('chrome.tabs.getCurrent().then(t=>t.id)')
    await control(`chrome.tabs.remove(${popupId})`)
    for (const path of ['/download','/204','/205']) assert.equal((await abort(path)).main?.at,before.main?.at)
    await worker.detach()
    const start = Date.now()
    await until('natural worker shutdown',async()=>{
      await wait(500)
      return !(await send('Target.getTargets')).targetInfos.some(t=>t.type==='service_worker' && t.url.endsWith('/monitor.js'))
    },60_000)
    t.diagnostic('Worker stopped after '+((Date.now()-start)/1000).toFixed(1)+' seconds')
    const restoredId = await control<number>("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(t=>t.id)")
    await until('popup load',()=>control(`chrome.tabs.get(${restoredId}).then(t=>t.status==='complete')`))
    const reopened = await attach('page','/popup.html')
    await until('restored summary in popup',()=>reopened(`document.readyState==='complete' &&
      document.body?.textContent.includes(chrome.i18n.getMessage('summaryOnly'))`))
    const after = await read()
    assert.equal(after.summaryOnly,true)
    assert.equal(after.main?.at,before.main?.at)
    assert.deepEqual(after.main?.axes,before.main?.axes)
    assert.equal(after.main?.overall,before.main?.overall)
    assert.equal(after.main?.auth,before.main?.auth)
    assert.equal(await title(),icon)
    assert.deepEqual(await reopened(cells),originalCells)
    assert.equal(await attached(),false)
    assert.equal((await abort('/204')).main?.at,before.main?.at)
    await control(`chrome.tabs.reload(${id})`)
    await until('same URL with a new document',async()=>!await saved())
    assert.equal((await read()).main,undefined)
  })
})
