import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Snapshot } from '../../src/page.ts'
import { startFixture, until } from './browser.ts'

type Model = Partial<Snapshot> & {running?:boolean; pending?:boolean; loading?:boolean; retained?:boolean}

async function start(t:TestContext) {
  const path = process.env.CHROME_PATH
  assert.ok(path)
  const {site,attach,send} = await startFixture(t,path,'dist',true)
  const worker = await attach('service_worker','/monitor.js')
  const control = await attach('page','/popup.html?welcome')
  await until('welcome page',()=>control("document.readyState==='complete' && !!chrome.tabs"))
  assert.equal(await control("chrome.runtime.sendMessage({consent:'automatic'}).then(s=>s.enabled)"),true)
  const id = await control<number>(`chrome.tabs.create({url:'${site.origin}/start'}).then(t=>t.id)`)
  const read = (options:object={})=>control<Model>(`chrome.runtime.sendMessage({id:${id},...${JSON.stringify(options)}})`)
  const attached = ()=>control<boolean>(`chrome.debugger.getTargets().then(ts=>ts.some(t=>t.tabId===${id} && t.attached))`)
  // The observation can arrive before Chrome finishes the queued icon and title update.
  const waitForTitle = (key:'historyResult'|'reconnectedResult'|'disconnectedResult')=>
    until('toolbar title for '+key,()=>control<boolean>(`chrome.action.getTitle({tabId:${id}})
      .then(title=>title.includes(chrome.i18n.getMessage('${key}')))`),3000)
  const update = (path:string)=>control(`chrome.tabs.update(${id},{url:'${site.origin}${path}'}).then(()=>true)`)
  const observed = (at?:number)=>until('a new observation',async()=>{
    const d = await read()
    return d.main && d.main.at!==at && !d.loading && !d.pending && !d.running && !d.issue && d
  })
  const go = async(path:string)=>{
    const at = (await read()).main?.at
    await update(path)
    return observed(at)
  }
  const command = (method:string,params:object)=>worker(`chrome.debugger.sendCommand({tabId:${id}},
    '${method}',${JSON.stringify(params)})`)
  const evaluate = (expression:string)=>command('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true})
  await until('attached',attached)
  await until('ready',async()=>!(await read()).loading)
  return {id,site,worker,control,read,attach,send,attached,waitForTitle,update,observed,go,command,evaluate}
}

test('new tabs wait for ownership before publishing and retry a rejected subscription once',async t=>{
  const {site,control,worker} = await start(t)
  // Hold only the attach reply seen by the extension. Chrome still supplies
  // the real Document event. In the second run inject one command rejection.
  await worker(`(()=>{
    const db=chrome.debugger, attach=db.attach, send=db.sendCommand
    globalThis.arm=reject=>{
      const ack=Promise.withResolvers()
      const trace=globalThis.fresh={commands:0,events:0,release:()=>ack.resolve()}
      db.attach=function(target,...args){
        trace.id=target.tabId
        trace.attached=attach.call(this,target,...args)
        return trace.attached.then(async()=>{await ack.promise;trace.ready=true})
      }
      db.sendCommand=function(target,method,...args){
        if(target.tabId!==trace.id || method!=='Network.enable' || target.sessionId)
          return send.call(this,target,method,...args)
        trace.commands++
        if(reject && trace.commands===1) return Promise.reject(Error('early subscription refused'))
        return trace.attached.then(()=>{
          trace.sent=true
          return send.call(this,target,method,...args)
        })
      }
    }
    db.onEvent.addListener((s,m,p)=>{
      if(s.tabId===globalThis.fresh?.id && m==='Network.responseReceived' && p.type==='Document')
        fresh.events++
    })
  })()`)
  for (const reject of [false,true]) {
    await worker('arm('+reject+')')
    const id=await control<number>(`chrome.tabs.create({url:'${site.origin}/held?early=${reject}'}).then(t=>t.id)`)
    const read=()=>control<Model>(`chrome.runtime.sendMessage({id:${id}})`)
    try {
      await until('first subscription before attach reply',async()=>site.waiting &&
        await worker(`fresh.id===${id} && fresh.commands===1 && !fresh.ready`))
      if (reject) await worker('fresh.release()')
      await until('real subscription sent',()=>worker('fresh.sent'))
      site.release()
      await until('main response',()=>worker('fresh.events===1'))
      if (!reject) {
        const waiting=await read()
        assert.ok(waiting.pending && !waiting.main)
        await worker('fresh.release()')
      }
      const result=await until('published after attach',async()=>{
        const d=await read()
        return !d.pending && !d.loading && d.main
      })
      assert.equal(result.context.evidence,'network')
      assert.equal(result.origin,site.origin)
      assert.equal(await worker('fresh.commands'),reject?2:1)
    } finally {
      await worker('fresh.release()')
      site.release()
      await control(`chrome.tabs.remove(${id})`)
    }
  }
})

test('earlier same-origin HTTP/1.1 connections permit only a matching classical server-key estimate',async t=>{
  const {site,id,worker,go,update,read,observed,evaluate} = await start(t)
  await worker(`globalThis.peers=[]
    chrome.debugger.onEvent.addListener((s,m,p)=>{
      if(s.tabId!==${id} || m!=='Network.responseReceived') return
      const r=p.response
      if(['/held','/data'].includes(new URL(r.url).pathname))
        peers.push({id:r.connectionId,subject:r.securityDetails?.subjectName,protocol:r.protocol})
    })`)
  for (const change of [false,true]) {
    const before = await go('/source-'+change)
    await evaluate("setTimeout(()=>fetch('/data'),950);true")
    await update('/held')
    await until('main connection awaiting a response',async()=>site.waiting)
    try {
      if (change) site.changeCertificate()
      await until('old page fetch on another connection',async()=>!!(await read()).rows?.some(r=>r.item.role==='resource'))
    } finally { site.release() }
    const next = await observed(before.main?.at)
    const peers = await worker<{id:number;subject:string;protocol:string}[]>('peers.splice(0)')
    assert.equal(peers.length,2)
    assert.ok(peers.every(p=>p.protocol==='http/1.1' && p.id>0 && p.subject))
    assert.notEqual(peers[0].id,peers[1].id)
    assert.equal(peers[0].subject!==peers[1].subject,change)
    assert.equal(next.main?.connectionId,peers[1].id)
    assert.equal(next.main?.context.verifiedPath,false)
    const chain = next.main?.axes.chain
    if (change) {
      assert.equal(chain?.status,'unknown')
      assert.equal(next.main?.candidate?.reason,'connectionConflict')
    } else {
      assert.equal(chain?.status,'classical')
      assert.equal(chain?.estimated,true)
      assert.equal(chain?.reason,'parallelLeaf')
      assert.equal(next.main?.candidate?.scope,'leafOnly')
    }
    t.diagnostic('HTTP/1.1 · '+(change?'changed':'matching')+' subject · '+chain?.status)
  }
})

test('back and forward show the original observation only on actual BFCache restores',async t=>{
  const {id,go,control,read,evaluate,waitForTitle} = await start(t)
  const a = await go('/history/a')
  await evaluate('true')
  const b = await go('/history/b')
  await evaluate('true')
  assert.notEqual(a.main?.at,b.main?.at)
  for (const [method,expected] of [['goBack',a],['goForward',b]] as const) {
    await control(`chrome.tabs.${method}(${id})`)
    await until('persisted pageshow',async()=>{
      const result = await evaluate('window.persisted') as {result:{value?:boolean}}
      return result.result.value
    })
    const restored = await until('observation for the restored document',async()=>{
      const d = await read()
      return !d.loading && d.restored && d.main?.at===expected.main?.at && d
    })
    assert.deepEqual(restored.main?.axes,expected.main?.axes)
    assert.equal(restored.main?.connectionId,undefined)
    assert.equal(restored.main?.candidate,undefined)
    assert.deepEqual(restored.rows,[])
    await waitForTitle('historyResult')
  }
  await control(`chrome.tabs.reload(${id},{bypassCache:true})`)
  await until('new network observation after reload',async()=>{
    const d = await read()
    return !d.restored && d.main?.context.evidence==='network' && d.main.at!==b.main?.at
  })
})

test('reconnection preserves both the retained result and earlier BFCache entries',async t=>{
  const {id,go,control,evaluate,read,attached,waitForTitle} = await start(t)
  const first = await go('/history/first')
  await evaluate('true')
  const second = await go('/history/second')
  await evaluate("setTimeout(()=>{location.href='pqctest-none://test'},0);true")
  await until('reattached to the second page',async()=>{
    const d = await read()
    return d.retained && !d.issue && d.main?.at===second.main?.at && await attached()
  })
  await evaluate('true')
  await go('/history/third')
  for (const expected of [second,first]) {
    await control(`chrome.tabs.goBack(${id})`)
    const d = await until('matching historical result after reconnect',async()=>{
      const model = await read()
      return !model.loading && model.restored && model.main?.at===expected.main?.at && model
    })
    const persisted = await evaluate('window.persisted') as {result:{value:boolean}}
    assert.equal(persisted.result.value,true)
    assert.deepEqual(d.main?.axes,expected.main?.axes)
    assert.equal(d.main?.connectionId,undefined)
    assert.deepEqual(d.rows,[])
    await waitForTitle('historyResult')
  }
})

test('back from a disconnected foreign frame restores both earlier documents by ID',async t=>{
  const {id,go,control,read,evaluate,attached,waitForTitle} = await start(t)
  const first = await go('/history/first')
  await evaluate('true')
  const second = await go('/history/second')
  await evaluate('true')
  await go('/late-embed')
  await evaluate("setTimeout(()=>window.dispatchEvent(new Event('embed')),0);true")
  await until('foreign frame disconnection',async()=>!await attached() && (await read()).issue==='disconnected')
  for (const expected of [second,first]) {
    await control(`chrome.tabs.goBack(${id})`)
    await until('reattached after back',attached)
    const model = await until('matching restored assessment',async()=>{
      const d = await read()
      return !d.loading && d.restored && d.main?.at===expected.main?.at && d
    })
    assert.equal((await evaluate('window.persisted') as {result:{value:boolean}}).result.value,true)
    assert.equal(model.issue,undefined)
    assert.deepEqual(model.main?.axes,expected.main?.axes)
    assert.equal(model.main?.connectionId,undefined)
    await waitForTitle('historyResult')
  }
})

test('history survives chrome://version and worker shutdown and clears on tab close',async t=>{
  const {id,go,control,read,worker,send,attach,evaluate,attached,waitForTitle} = await start(t)
  const original = await go('/history/away')
  await evaluate('true')
  const history = ()=>control(`chrome.storage.session.get('history.${id}').then(s=>s['history.${id}'])`)
  await control(`chrome.tabs.update(${id},{url:'chrome://version/'}).then(()=>true)`)
  await until('unmonitored internal page',async()=>!await attached() && (await read()).issue==='outside')
  const saved = await until('tab history',history)
  assert.doesNotMatch(JSON.stringify(saved),/fixture\.invalid|connectionId|fingerprint|certs|rows|origin|https?:/)
  await worker.detach()
  await until('idle worker shutdown',async()=>{
    await wait(500)
    return !(await send('Target.getTargets')).targetInfos.some(info=>info.type==='service_worker' && info.url.endsWith('/monitor.js'))
  },60_000)
  await control(`chrome.tabs.goBack(${id})`)
  const fresh = await attach('service_worker','/monitor.js')
  await until('history after worker restart',async()=>{
    const d = await read()
    return !d.loading && d.restored && d.main?.at===original.main?.at && await attached()
  })
  assert.equal(await fresh(`chrome.debugger.sendCommand({tabId:${id}},'Runtime.evaluate',
    {expression:'window.persisted'}).then(r=>r.result.value)`),true)
  assert.deepEqual((await read()).main?.axes,original.main?.axes)
  await waitForTitle('historyResult')
  await go('/after-back')
  await until('history saved again',history)
  await control(`chrome.tabs.remove(${id})`)
  await until('history removed',async()=>!await history())
})

test('iframe and worker created during navigation stay with the displayed document',async t=>{
  const {site,worker,go,update,read,observed,evaluate} = await start(t)
  await worker(`globalThis.childResponses=0
    chrome.debugger.onEvent.addListener((s,m)=>{
      if(s.sessionId && m==='Network.responseReceived') childResponses++
    })`)
  for (const status of [204,200]) {
    const initial = await go('/old-'+status)
    const before = await worker<number>('childResponses')
    // Chrome can defer Runtime.evaluate on the tab while a navigation is
    // outstanding. Schedule the old document's work before starting it.
    await evaluate(`setTimeout(()=> {
      const frame=document.createElement('iframe')
      frame.src='/subframe'
      document.body.append(frame)
      const job=new Worker('/post.js')
      job.onmessage=()=>job.terminate()
      setTimeout(()=>job.postMessage(1),300)
    },600);true`)
    await update('/held')
    await until('provisional request at server',async()=>site.waiting)
    try {
      assert.equal(await worker('childResponses'),before)
      await until('worker response',()=>worker('childResponses>'+before))
      await until('old page frame and worker traffic',async()=>{
        const d = await read()
        return d.main?.at===initial.main?.at && d.rows?.some(r=>r.item.role==='frame') &&
          d.rows.some(r=>r.item.role==='resource')
      })
    } finally { site.release(status) }
    if (status===204) {
      const old = await observed()
      assert.equal(old.main?.at,initial.main?.at)
      assert.ok(old.rows?.some(r=>r.item.role==='frame'))
    } else {
      const next = await observed(initial.main?.at)
      assert.deepEqual(next.rows,[])
      assert.equal(next.omitted,false)
    }
  }
})

test('automatic attachment during a partial response preserves the displayed document on body failure',async t=>{
  const {id,control,site,read,update,attached,evaluate} = await start(t)
  const frame = ()=>control<{documentId:string;errorOccurred:boolean}>(`chrome.webNavigation.getFrame({tabId:${id},frameId:0})`)
  await update('/partial')
  await until('partially rendered HTTPS page',async()=>{
    const d = await read()
    return d.main && d.loading && !d.pending && d.main.context.secure
  })
  const before = await frame()
  await read({manual:true})
  assert.equal(await attached(),false)
  await read({manual:false})
  assert.equal(await attached(),true)
  site.interruptBody()
  await until('interrupted body',async()=>!(await read()).loading && (await frame()).errorOccurred)
  assert.equal((await frame()).documentId,before.documentId)
  assert.equal((await evaluate("document.body.textContent.includes('Still here')") as {result:{value:boolean}}).result.value,true)
  const d = await read()
  assert.equal(d.main,undefined)
  assert.equal(d.issue,'lateStart')
})

test('one-time mode leaves unrelated error pages idle and reports failed inspection reloads',async t=>{
  const {id,control,read,go,site,observed,attached,attach,update} = await start(t)
  await go('/before-error')
  await read({manual:true})
  const title = (expected:string)=>control(`chrome.action.getTitle({tabId:${id}}).then(t=>t===${expected})`)
  const saved = ()=>control(`chrome.storage.session.get('summary.${id}').then(s=>s['summary.${id}'])`)
  await control("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(()=>true)")
  const popup = await attach('page','/popup.html')
  const visible = (key:string)=>popup(`document.body.textContent.includes(chrome.i18n.getMessage('${key}'))`)
  for (const mode of ['idle','finished','running']) {
    await update('/recheck-fail')
    await until('live inspection target',async()=>!(await read()).loading &&
      await control(`chrome.tabs.get(${id}).then(t=>t.url.endsWith('/recheck-fail'))`))
    if (mode!=='idle') {
      await read({inspect:true})
      await observed()
      await until('saved one-time result',saved)
      await until('inspection result in popup',()=>visible('inspected'))
    }
    if (mode==='running') {
      site.holdRecheck()
      await read({inspect:true})
    } else await control(`chrome.tabs.update(${id},{url:'https://missing.invalid/'}).then(()=>true)`)
    await until('active DNS error',()=>control(`chrome.webNavigation.getFrame({tabId:${id},frameId:0})
      .then(f=>f?.errorOccurred && f.url.startsWith('https://missing.invalid/'))`))
    await until('ended inspection and cleared summary',async()=>{
      const d = await read()
      return !d.loading && !d.running && !d.main && !await attached() && !await saved()
    })
    const failed = mode==='running'
    assert.equal((await read()).issue,failed?'failed':undefined,mode)
    await until('matching toolbar title for '+mode,()=>title(failed?
      "chrome.i18n.getMessage('gridTitle',Array(4).fill(chrome.i18n.getMessage('celly')))":"chrome.i18n.getMessage('neutral')"))
    await until('matching popup for '+mode,()=>visible(failed?'failed':'manualIdle'))
  }
})

test('failed manual rechecks preserve only the current document through conflict and timeout',async t=>{
  const {id,site,control,go,read,observed,attach,attached} = await start(t)
  await go('/recheck')
  await read({manual:true})
  await until('automatic detach',async()=>!await attached())
  await read({inspect:true})
  const first = await observed()
  await until('one-time detach',async()=>!await attached())
  const saved = ()=>control<{at:number;documentId:string}|null>(`chrome.storage.session.get('summary.${id}')
    .then(s=>s['summary.${id}']??null)`)
  const summary = await until('first saved assessment',saved)
  const currentId = ()=>control(`chrome.webNavigation.getFrame({tabId:${id},frameId:0}).then(f=>f.documentId)`)
  assert.equal(summary.at,first.main?.at)
  const previous = async(d:Model,issue:string)=>{
    assert.equal(d.issue,issue)
    assert.equal(d.running,false)
    assert.equal(d.main?.at,first.main?.at)
    assert.deepEqual(d.main?.axes,first.main?.axes)
    assert.equal(d.main?.connectionId,undefined)
    assert.deepEqual(await saved(),summary)
    assert.equal(await currentId(),summary.documentId)
  }
  await control(`chrome.debugger.attach({tabId:${id}},'1.3')`)
  try {
    await previous(await read({inspect:true}),'conflict')
    assert.equal(await attached(),true)
    await control("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(()=>true)")
    const popup = await attach('page','/popup.html')
    await until('previous result and conflict visible together',()=>popup(`document.readyState==='complete' &&
      ['recheckFailed','conflict'].every(k=>document.body.textContent.includes(chrome.i18n.getMessage(k))) &&
      document.querySelector('.inspect')?.disabled===false`))
  } finally { await control(`chrome.debugger.detach({tabId:${id}})`) }
  site.holdRecheck()
  try {
    const started = Date.now()
    await read({inspect:true})
    await until('pending recheck at server',async()=>site.waiting)
    const timeout = await until('fifteen-second timeout',async()=>{
      const d = await read()
      return !d.running && !!d.issue && d
    },21000)
    assert.ok(Date.now()-started>=14900)
    await previous(timeout,'inspectTimeout')
    assert.equal(await attached(),false)
  } finally { site.release() }
  await until('late commit clears saved assessment',async()=>await currentId()!==summary.documentId && !await saved())
  assert.equal((await read()).main,undefined)
})

test('manual inspections pause while deciding and restore the result or idle state on cancel',async t=>{
  const {id,worker,control,go,read,observed,command,attached} = await start(t)
  await go('/edited')
  const activate = async()=>{
    for (const type of ['mousePressed','mouseReleased'])
      await command('Input.dispatchMouseEvent',{type,x:30,y:30,button:'left',clickCount:1})
  }
  await activate()
  await read({manual:true})
  await until('auto detach',async()=>!await attached())
  await worker(`globalThis.prompts=0
    chrome.debugger.onEvent.addListener((s,m,p)=>{
      if(s.tabId===${id} && m==='Page.javascriptDialogOpening' && p.type==='beforeunload') prompts++
    })`)
  const check = async(n:number,accept:boolean,hold=false)=>{
    const checking = read({inspect:true})
    await until('leave prompt',()=>worker('prompts==='+n))
    if (hold) {
      await wait(15_500)
      assert.equal((await read()).running,true)
      assert.equal(await attached(),true)
    }
    await command('Page.handleJavaScriptDialog',{accept})
    await checking
    return until('manual detach',async()=>{
      const d = await read()
      return !d.loading && !d.running && !await attached() && d
    },3000)
  }
  const idle = await check(1,false)
  assert.equal(idle.issue,undefined)
  assert.equal(idle.main,undefined)
  const initial = await check(2,true)
  assert.equal(initial.main?.context.secure,true)
  // Supply user activation through a short-lived test attachment.
  await control(`chrome.debugger.attach({tabId:${id}},'1.3')`)
  try {
    for (const type of ['mousePressed','mouseReleased'])
      await control(`chrome.debugger.sendCommand({tabId:${id}},'Input.dispatchMouseEvent',
        {type:'${type}',x:30,y:30,button:'left',clickCount:1})`)
  } finally { await control(`chrome.debugger.detach({tabId:${id}})`) }
  const restored = await check(3,false,true)
  assert.equal(restored.issue,undefined)
  assert.equal(restored.main?.at,initial.main?.at)
  assert.deepEqual(restored.main?.axes,initial.main?.axes)
  assert.equal(await control(`chrome.storage.session.get('summary.${id}').then(s=>s['summary.${id}']?.at)`),initial.main?.at)
  await check(4,true)
  assert.equal((await observed(initial.main?.at)).main?.context.secure,true)
})

const externalFrame = "const f=document.createElement('iframe');f.src='pqctest-none://test';document.body.append(f)"
async function recoveryPopup({control,attach}:Awaited<ReturnType<typeof start>>) {
  await control("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(()=>true)")
  const popup = await attach('page','/popup.html')
  return (key:'noCapture'|'resourceEstimate'|'previousEstimate')=>until('popup showing '+key,()=>
    popup(`document.readyState==='complete' && document.querySelector('.inspect')?.disabled===false &&
      document.body.textContent.includes(chrome.i18n.getMessage('${key}'))`))
}

async function traceReconnects({id,worker}:Awaited<ReturnType<typeof start>>) {
  await worker(`(()=>{
    globalThis.trace={attempts:0,reasons:[]}
    const originalAttach=chrome.debugger.attach
    chrome.debugger.attach=function(target,...args){
      if(target.tabId===${id}) trace.attempts++
      return originalAttach.call(this,target,...args)
    }
    globalThis.networkAttempt=globalThis.pageAttempt=0
    const sendCommand=chrome.debugger.sendCommand
    chrome.debugger.sendCommand=function(target,method,...args){
      const result=sendCommand.call(this,target,method,...args)
      if(target.tabId===${id} && !target.sessionId) {
        const attempt=trace.attempts
        if(method==='Network.enable') networkAttempt=attempt
        if(method==='Page.enable') result.then(()=>{pageAttempt=attempt},()=>{})
      }
      return result
    }
    chrome.debugger.onDetach.addListener((s,r)=>{if(s.tabId===${id}) trace.reasons.push(r)})
  })()`)
}

test('stop and manual mode detach during a held reconnect and never restore stale ownership',async t=>{
  const fixture = await start(t)
  const {id,control,site,worker,read,attached,evaluate,go,update,observed} = fixture
  await traceReconnects(fixture)
  for (const manual of [false,true]) {
    const before = await go('/interrupt-'+manual)
    await evaluate('setTimeout(()=>{'+externalFrame+'},600);true')
    await update('/held')
    try {
      await until('reattachment with response held',async()=>site.waiting && await attached() &&
        await worker('trace.attempts==='+ (manual?3:1)))
      await until('owned marker',()=>control(`chrome.storage.session.get('${id}').then(r=>r['${id}']===true)`))
      const stopped = await read(manual?{manual:true}:{enabled:false})
      assert.equal(stopped.issue,manual?undefined:'stopped')
      assert.equal(await attached(),false)
      assert.ok(site.waiting)
      assert.deepEqual(await control(`chrome.storage.session.get(['${id}','retry.${id}'])`),{})
      assert.equal(await control(`chrome.alarms.getAll().then(list=>list.length)`),0)
      await read(manual?{manual:false}:{enabled:true})
      await until('new attachment before server release',attached)
      assert.ok(site.waiting)
    } finally { site.release() }
    const result = await observed(before.main?.at)
    assert.equal(result.main?.context.secure,true)
    assert.equal(result.main?.axes.group.status,'hybrid')
    assert.equal(await attached(),true)
  }
})

test('a popup with no previous result is usable before a held response',async t=>{
  const {site,read,update,control,attach,attached,observed} = await start(t)
  await read({manual:true})
  await update('/held')
  try {
    await until('held without a debugger',async()=>site.waiting && !await attached())
    const switched = await read({manual:false})
    assert.equal(switched.main,undefined)
    assert.equal(switched.pending,true)
    await control("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(()=>true)")
    const popup = await attach('page','/popup.html')
    await until('checking with active stop button',()=>popup(`document.readyState==='complete' && !!document.body &&
      document.body.textContent.includes(chrome.i18n.getMessage('checking')) &&
      [...document.querySelectorAll('button')].some(b=>b.textContent===chrome.i18n.getMessage('stop')&&!b.disabled)`))
    assert.ok(site.waiting)
  } finally { site.release() }
  assert.equal((await observed()).main?.context.secure,true)
})

test('four early reattachments awaiting responses leave room for a fifth tab',async t=>{
  const {id,site,control,worker,go} = await start(t)
  await go('/first')
  const create = (path:string)=>control<number>(`chrome.tabs.create({url:'${site.origin}${path}',active:false}).then(t=>t.id)`)
  const ids = [id,...await Promise.all([1,2,3].map(i=>create('/before'+i)))]
  const ready = (tab:number)=>control(`chrome.tabs.get(${tab}).then(t=>t.status==='complete'&&!t.pendingUrl)`)
  const attached = (tab:number)=>control(`chrome.debugger.getTargets().then(ts=>ts.some(t=>t.tabId===${tab} && t.attached))`)
  for (const tab of ids) await until('ready tab',async()=>await ready(tab) && await attached(tab))
  await worker(`globalThis.lost=new Set()
    chrome.debugger.onDetach.addListener((s,r)=>{if(r==='target_closed')lost.add(s.tabId)})`)
  try {
    // Chrome can serialize requests for one URL. Hold four distinct loads
    // and observe each real disconnect before moving the next tab.
    for (const [index,tab] of ids.entries()) {
      await control(`chrome.tabs.update(${tab},{active:true}).then(()=>true)`)
      await worker(`chrome.debugger.sendCommand({tabId:${tab}},'Runtime.evaluate',
        {expression:"setTimeout(()=>{${externalFrame}},700);true",userGesture:true})`)
      await control(`chrome.tabs.update(${tab},{url:'${site.origin}/held?tab=${tab}'}).then(()=>true)`)
      await until('held request '+index,async()=>site.pendingCount===index+1)
      await until('early reconnect '+index,async()=>await worker('lost.has('+tab+')') && await attached(tab))
    }
    const fifth = await create('/fifth')
    await until('fifth tab monitored',async()=>await ready(fifth) && await attached(fifth))
    assert.equal(site.pendingCount,4)
  } finally { site.release() }
})

test('existing worker and cross-site iframe resume after restart, external detach and a 204',async t=>{
  const {site,id,worker,read,go,update,evaluate,attached} = await start(t)
  await go('/owner')
  await worker(`(()=>{
    const send=chrome.debugger.sendCommand
    const targets=new Map()
    globalThis.childTrace={enabled:[],seen:[],lost:0}
    chrome.debugger.onDetach.addListener(s=>{if(s.tabId===${id}) childTrace.lost++})
    chrome.debugger.onEvent.addListener((s,m,p)=>{
      if(s.tabId!==${id} || m!=='Target.attachedToTarget') return
      targets.set(p.sessionId,p.targetInfo.type)
      childTrace.seen.push(p.targetInfo.type)
    })
    chrome.debugger.sendCommand=function(s,m,...args){
      const result=send.call(this,s,m,...args)
      if(s.tabId===${id} && s.sessionId && m==='Network.enable')
        result.then(()=>childTrace.enabled.push(targets.get(s.sessionId)),()=>{})
      return result
    }
  })()`)
  await evaluate(`(()=>{
    window.job=new Worker('/post.js')
    window.child=document.createElement('iframe')
    child.src='${site.frameOrigin}/child-frame'
    document.body.append(child)
  })()`)
  const ready=()=>until('both child sessions subscribed',()=>worker(
    "childTrace.enabled.includes('worker') && childTrace.enabled.includes('iframe')"))
  const traffic=async()=>{
    const counts=async()=>{
      const {rows}=await read()
      return [site.origin,site.frameOrigin].map(origin=>(rows??[]).filter(r=>
        r.item.origin===origin && r.item.role==='resource').reduce((n,r)=>n+r.count,0))
    }
    const before=await counts(),posts=site.workerRequests,ticks=site.frameRequests
    await evaluate(`Promise.all([
      new Promise(resolve=>{job.onmessage=()=>resolve(true);job.postMessage(1)}),
      new Promise(resolve=>{
        onmessage=e=>{if(e.source===child.contentWindow && e.data==='done') resolve(true)}
        child.contentWindow.postMessage('tick','${site.frameOrigin}')
      })
    ])`)
    assert.equal(site.workerRequests,posts+1)
    assert.equal(site.frameRequests,ticks+1)
    await until('one new observation from each child',async()=>
      (await counts()).every((count,i)=>count===before[i]+1))
    assert.deepEqual(await worker('childTrace.enabled.slice().sort()'),['iframe','worker'])
  }
  await ready()
  await until('iframe loaded',()=>worker(`chrome.webNavigation.getAllFrames({tabId:${id}}).then(fs=>
    fs.some(f=>f.url==='${site.frameOrigin}/child-frame' && !f.errorOccurred))`))
  for (const action of ['restart','external','cancel']) {
    await worker('childTrace.enabled=[];childTrace.seen=[];true')
    if (action==='external') {
      await evaluate('setTimeout(()=>{'+externalFrame+'},0);true')
      await until('external detach',()=>worker('childTrace.lost===1'))
    } else {
      await read({enabled:false})
      await until('detached',async()=>!await attached())
      if (action==='cancel') {
        await update('/held')
        await until('pending navigation',async()=>site.waiting)
      }
      try {
        await read({enabled:true})
        await until('existing targets discovered',()=>worker(
          "childTrace.seen.includes('iframe') && childTrace.seen.includes('worker')"))
      } finally { site.release(204) }
    }
    await ready()
    await traffic()
    const d=await read()
    assert.equal(d.main,undefined)
    assert.equal(d.omitted,false)
    t.diagnostic(action+' · one worker POST and one cross-site frame request')
  }
})

test('existing same-process frames and their descendants resume even before the tree reply',async t=>{
  const {worker,site,id,go,read,evaluate,attached,update} = await start(t)
  await go('/same-process')
  await evaluate(`(async()=>{
    const add=doc=>new Promise(resolve=>{
      const f=doc.createElement('iframe')
      f.src='/child-frame'
      f.onload=()=>resolve(f.contentWindow)
      doc.body.append(f)
    })
    window.direct=await add(document)
    window.nested=await add(direct.document)
  })()`)
  await worker(`(()=>{
    const db=chrome.debugger, original=db.sendCommand
    globalThis.framesSeen=[]
    globalThis.pauseTree=()=>{
      const gate=Promise.withResolvers()
      globalThis.tree={release:gate.resolve}
      db.sendCommand=function(target,method,...args) {
        const result=original.call(this,target,method,...args)
        if(target.tabId!==${id} || method!=='Page.getFrameTree' || target.sessionId) return result
        db.sendCommand=original
        tree.sent=true
        return result.then(async snapshot=>{tree.ready=true;await gate.promise;return snapshot})
      }
    }
    db.onEvent.addListener((s,m,p)=>{
      if(s.tabId===${id} && m==='Network.requestWillBeSent' && p.request.url.endsWith('/frame-tick'))
        framesSeen.push(s.sessionId ? null : p.frameId)
    })
  })()`)
  const count=async()=>((await read()).rows??[]).filter(r=>r.item.role==='resource')
    .reduce((n,r)=>n+r.count,0)
  const tick=()=>evaluate(`Promise.all([direct,nested].map(w=>w.eval("fetch('/frame-tick').then(r=>r.ok)")))`)
  for (const action of ['restart','external','cancel']) {
    await worker('framesSeen.length=0;pauseTree()')
    const before=site.frameRequests
    try {
      if (action==='external') await evaluate('setTimeout(()=>{'+externalFrame+'},0);true')
      else {
        await read({enabled:false})
        await until('stopped',async()=>!await attached())
        if (action==='cancel') {
          await update('/held')
          await until('pending navigation',async()=>site.waiting)
        }
        await read({enabled:true})
      }
      await until('initial frame request sent',()=>worker('tree.sent'))
      if (action==='cancel') site.release(204)
      await until('initial frame reply held',()=>worker('tree.ready'))
      await tick()
      await until('two frame requests in root session',()=>worker('framesSeen.length===2'))
      assert.equal(await count(),0)
    } finally {
      site.release(204)
      await worker('tree.release()')
    }
    await until('both early observations matched',async()=>await count()===2)
    await tick()
    await until('two more observations',async()=>await count()===4)
    assert.equal(site.frameRequests-before,4)
    assert.equal(await worker('framesSeen.every(Boolean) && new Set(framesSeen).size===2'),true)
    assert.equal((await read()).omitted,false)
  }
})

test('resuming without a frame tree never transfers old iframe and worker traffic',async t=>{
  const {worker,site,go,read,evaluate,update,observed,attached} = await start(t)
  const sibling = await site.sibling()
  t.after(()=>sibling.close())
  const before = await go('/old-owner')
  await evaluate(`(()=>{
    const f=document.createElement('iframe')
    f.src='${sibling.origin}/frame'
    document.body.append(f)
    const job=new Worker('/post.js')
    setInterval(()=>job.postMessage(1),150)
  })()`)
  await until('both old children sending',async()=>sibling.requests>0 && site.workerRequests>0)
  await read({enabled:false})
  await worker(`globalThis.oldWorker=false
    chrome.debugger.onEvent.addListener((s,m,p)=>{
      if (m==='Target.attachedToTarget' && p.targetInfo.type==='worker') oldWorker=true
    })`)
  await update('/held')
  try {
    await until('main held',async()=>site.waiting)
    await read({enabled:true})
    await until('old worker discovered',async()=>await attached() && await worker('oldWorker'))
    const ticks = sibling.requests, posts = site.workerRequests
    await until('old traffic after restart',async()=>sibling.requests>ticks && site.workerRequests>posts)
  } finally { site.release() }
  const after = await observed(before.main?.at)
  assert.deepEqual(after.rows,[])
})

test('disconnect during a pending navigation reconnects before the first response or cancellation',async t=>{
  const fixture = await start(t)
  const {worker,site,go,update,evaluate,attached,read} = fixture
  await traceReconnects(fixture)
  await worker(`(()=>{
    globalThis.reads=[]
    const send=chrome.debugger.sendCommand
    chrome.debugger.sendCommand=function(target,method,...args){
      const result=send.call(this,target,method,...args)
      if(target.tabId===${fixture.id} && method==='Network.getCertificate')
        result.then(data=>reads.push(data.tableNames.length),()=>reads.push(-1))
      return result
    }
  })()`)
  let attempts = 0
  for (const status of [204,200]) {
    const before = await go('/before-'+status)
    if (status===200) site.closeConnections()
    await worker('reads.length=0')
    await evaluate('setTimeout(()=>{'+externalFrame+'},600);true')
    await update('/held')
    await until('navigation pending',async()=>site.waiting)
    try {
      await until('reattached before response',async()=>await worker('trace.attempts==='+ (attempts+1)) && await attached())
      assert.equal((await read()).main?.at,before.main?.at)
    } finally { site.release(status) }
    attempts++
    await until('reconnection after navigation',async()=>await attached() && !(await read()).loading)
    const after = await read()
    if (status===204) assert.equal(after.main?.at,before.main?.at)
    else {
      const next = await until('first TLS response',async()=>{
        const model = await read()
        return model.main && model.main.at!==before.main?.at && !model.pending && model.main
      })
      assert.equal(next.responseOnly,true)
      assert.notEqual(next.connectionId,before.main?.connectionId)
      assert.equal(next.context.secure,true)
      assert.equal(next.axes.group.status,'hybrid')
      assert.equal(next.axes.handshake.status,'classical')
      assert.equal(next.axes.cipher.status,'strong')
      const counts = await worker<number[]>('reads')
      assert.equal(counts.length,2)
      assert.equal(next.context.verifiedPath,false)
      if (counts.some(n=>n<=0)) assert.equal(next.axes.chain.status,'unknown')
      t.diagnostic('Response-only certificate counts '+counts.join('/')+' · '+next.axes.chain.status)
    }
    const visible = status===200 ? await recoveryPopup(fixture) : undefined
    if (visible && await worker('reads.every(n=>n===0)')) await visible('noCapture')
    // Consume the body so Chrome reports loadingFinished for this request.
    await evaluate("fetch('/data').then(r=>r.text())")
    await until('monitoring resumed',async()=>!!(await read()).rows?.length)
    if (status===200) {
      const counts = await worker<number[]>('reads')
      if (counts[0]===0 && counts[1]===0) {
        const result = await until('recovery on a later resource',async()=>{
          const main = (await read()).main
          return main?.recovery==='resource' && main
        })
        assert.equal(result.axes.chain.status,'classical')
        assert.equal(result.axes.chain.estimated,true)
        assert.equal(result.context.verifiedPath,false)
        const pairs = await worker<number[]>('reads')
        assert.equal(pairs.length,4)
        assert.ok(pairs[2]>0 && pairs[2]===pairs[3])
        await visible!('resourceEstimate')
        t.diagnostic('Same connection · '+pairs.join('/')+' · '+result.axes.chain.status)
      } else assert.equal(counts.length,2)
    }
    assert.deepEqual(await worker('trace'),{attempts,reasons:Array(attempts).fill('target_closed')})
  }
})

test('early reattachment can reuse a recent estimate before any resource loads',async t=>{
  const fixture = await start(t)
  const {worker,site,go,update,evaluate,attached,observed} = fixture
  await traceReconnects(fixture)
  const before = await go('/recent')
  assert.equal(before.main?.axes.chain.estimated,true)
  await evaluate('setTimeout(()=>{'+externalFrame+'},600);true')
  await update('/held')
  await until('navigation pending',async()=>site.waiting)
  try {
    await until('early reattachment',async()=>await worker('trace.attempts===1') && await attached())
  } finally { site.release() }
  const after = await observed(before.main?.at)
  const main = after.main!
  assert.equal(main.responseOnly,true)
  assert.ok(main.connectionId && main.connectionId===before.main?.connectionId)
  assert.equal(main.reused,true)
  assert.equal(main.context.verifiedPath,false)
  assert.equal(main.recovery,'previous')
  assert.deepEqual(main.axes.chain,before.main?.axes.chain)
  assert.equal(main.candidate,undefined)
  assert.equal(after.rows?.length,0)
  await (await recoveryPopup(fixture))('previousEstimate')
  t.diagnostic('Same connection · '+main.recovery+' · '+main.axes.chain.status)
})

test('a later socket with the same certificate cannot fill empty readings',async t=>{
  const fixture = await start(t)
  const {id,worker,site,go,update,evaluate,attached,observed,read} = fixture
  await traceReconnects(fixture)
  const before = await go('/before-other-socket')
  await worker(`globalThis.reads=0
    globalThis.socket=0
    const sendCommand=chrome.debugger.sendCommand
    chrome.debugger.sendCommand=function(target,method,...args){
      if (target.tabId===${id} && method==='Network.getCertificate') reads++
      return sendCommand.call(this,target,method,...args)
    }
    chrome.debugger.onEvent.addListener((s,m,p)=>{
      if (s.tabId===${id} && m==='Network.responseReceived' && p.type==='Fetch') socket=p.response.connectionId
    })`)
  site.closeConnections()
  await evaluate('setTimeout(()=>{'+externalFrame+'},600);true')
  await update('/held')
  await until('navigation pending',async()=>site.waiting)
  try {
    // Chrome can report attachment before Network.enable is sent. Its reply
    // can depend on the held response, so wait only for dispatch.
    await until('Network.enable on the reattached tab',async()=>await attached() &&
      await worker('trace.attempts===1 && networkAttempt===1'))
  } finally { site.release() }
  const {main} = await observed(before.main?.at)
  assert.ok(main?.connectionId && main.connectionId!==before.main?.connectionId)
  assert.equal(main.candidate?.reason,'noCapture')
  site.closeConnections()
  await evaluate("fetch('/data').then(r=>r.text())")
  await until('response on a different socket',()=>worker('socket>0 && socket!=='+main.connectionId))
  const next = await read()
  assert.equal(next.main?.axes.chain.status,'unknown')
  assert.equal(next.main?.recovery,undefined)
  assert.equal(await worker('reads'),2)
})

test('a second disconnect before Page events resume can recover at the next document commit',async t=>{
  const fixture=await start(t)
  const {worker,go,read,evaluate,update,attached,site,id}=fixture
  await go('/pair')
  await traceReconnects(fixture)
  // Delay only the first Page subscription. Both disconnects are real.
  await worker(`(()=>{
    const db=chrome.debugger, send=db.sendCommand
    db.sendCommand=function(target,method,...args) {
      if(target.tabId===${id} && method==='Page.enable' && trace.attempts===1) {
        db.sendCommand=send
        return new Promise(resolve=>{globalThis.resumePage=resolve})
      }
      return send.call(this,target,method,...args)
    }
  })()`)
  const interrupt=()=>evaluate('setTimeout(()=>{'+externalFrame+'},0);true')
  await interrupt()
  await until('waiting for Page subscription',()=>worker('!!globalThis.resumePage'))
  await interrupt()
  await until('unclassified target_closed',async()=>!await attached() && (await read()).issue==='reconnectFailed')
  await worker('resumePage({})')
  await update('/held')
  try {
    await until('navigation in progress',async()=>site.waiting)
    assert.equal(await worker('trace.attempts'),1)
    assert.equal(await attached(),false)
  } finally { site.release() }
  await until('commit retry subscribed',async()=>await attached() && await worker('pageAttempt===2 && networkAttempt===2'))
  assert.equal((await go('/after-pair')).main?.context.secure,true)
  assert.deepEqual(await worker('trace'),{attempts:2,reasons:['target_closed','target_closed']})
})

async function exhaustRetries({worker,read,attached,evaluate}:Awaited<ReturnType<typeof start>>,repeat=false) {
  const prior = await worker<number>('trace.reasons.length')
  const attempts = await worker<number>('trace.attempts')
  for (let i=1;i<=4;i++) {
    const hash = repeat && i===2 ? "history.replaceState(null,'','#same')" : ''
    // The page can still create the last 16 frames after the debugger is gone.
    const rest = repeat && i===4 ? `let n=0;const timer=setInterval(()=>{
      ${externalFrame}
      if (++n===16) {clearInterval(timer);fetch('/repeat-done')}
    },50)` : ''
    await evaluate(`setTimeout(()=>{${hash};${externalFrame};${rest}},0);true`)
    await until('external disconnect '+i,()=>worker('trace.reasons.length==='+ (prior+i)))
    if (i<4) await until('automatic retry '+i,async()=>await attached() &&
      await worker('pageAttempt===networkAttempt && pageAttempt==='+ (attempts+i)) && !(await read()).issue)
  }
  await until('automatic retries exhausted',async()=>!await attached() && (await read()).issue==='retryLimited')
}

test('repeated external frames stop at three retries and the next commit cancels the alarm',async t=>{
  const fixture = await start(t)
  const {worker,read,go,update,evaluate,attached,site} = fixture
  await traceReconnects(fixture)
  const before = await go('/repeat')
  await exhaustRetries(fixture,true)
  await until('all twenty frames created',async()=>site.repeated)
  const limited = await read()
  assert.equal(limited.issue,'retryLimited')
  assert.equal(limited.main?.at,before.main?.at)
  assert.equal(await attached(),false)
  assert.deepEqual(await worker('trace'),{attempts:3,reasons:Array(4).fill('target_closed')})
  await update('/held')
  try {
    await until('one early exception before the response',async()=>site.waiting && await attached() &&
      await worker('trace.attempts===4 && networkAttempt===4'))
  } finally { site.release() }
  await until('next eligible document',async()=>await attached() && !(await read()).loading)
  await until('old alarm cleared',()=>worker('chrome.alarms.getAll().then(a=>a.length===0)'))
  assert.equal(await worker('trace.attempts'),4)
  const next = await until('first TLS observation after limit',async()=>{
    const d = await read()
    return d.main?.at!==before.main?.at && d.main?.context.secure && d.main
  })
  assert.equal(next.axes.group.status,'hybrid')
  await go('/fresh')
  await evaluate('setTimeout(()=>{'+externalFrame+'},0);true')
  await until('fresh retry budget',async()=>await worker('trace.attempts===5') && await attached())
})

test('a successful manual retry renews the navigation exception on the same document',async t=>{
  const fixture = await start(t)
  const {id,site,worker,control,read,attached,evaluate,go,update,observed} = fixture
  await traceReconnects(fixture)
  const original = await go('/manual-reset')
  const burst = ()=>exhaustRetries(fixture)
  const key = 'retry.'+id
  const saved = ()=>control<{navigationUsed?:boolean;attempts:number[]}|null>(
    `chrome.storage.session.get('${key}').then(s=>s['${key}']??null)`)
  await burst()
  await update('/held?first')
  try {
    await until('first exception used',async()=>site.waiting && await attached() && (await saved())?.navigationUsed)
  } finally { site.release(204) }
  await until('original page retained',async()=>{
    const d=await read()
    return !d.loading && d.main?.at===original.main?.at && !d.issue
  })
  await evaluate('setTimeout(()=>{'+externalFrame+'},0);true')
  await until('limited again',async()=>!await attached() && (await read()).issue==='retryLimited')
  await read({retry:true})
  await until('manual retry attached',async()=>await attached() && !(await read()).issue)
  await until('old alarm cleared',()=>control(`chrome.alarms.get('${key}').then(a=>!a)`))
  assert.equal((await read()).main?.at,original.main?.at)
  await burst()
  await until('new retry window',async()=>(await saved())?.attempts.length===3)
  const used = (await saved())?.navigationUsed
  await update('/held?second')
  try {
    await until('second request held',async()=>site.waiting)
    await until('renewed exception before commit',async()=>await attached() && (await saved())?.navigationUsed &&
      await worker('networkAttempt===9'))
    assert.equal(used,undefined)
    assert.equal(await worker('trace.attempts'),9)
  } finally {
    t.diagnostic('Already used at second limit: '+!!used+' · attached before response: '+await attached())
    site.release()
  }
  assert.equal((await observed(original.main?.at)).main?.context.secure,true)
  await until('next document clears the exception',async()=>!await saved())
})

test('a refused limit exception survives cancellation and worker restart, then the alarm reconnects',async t=>{
  const fixture = await start(t)
  const {id,site,worker,control,read,attached,go,update,send,attach} = fixture
  await traceReconnects(fixture)
  const before = await go('/limited-cancel')
  await exhaustRetries(fixture)
  const state = ()=>control<{attempts:number[];due:number;navigationUsed?:boolean}>(`chrome.storage.session.get('retry.${id}').then(s=>s['retry.${id}'])`)
  const alarm = ()=>control<number>(`chrome.alarms.get('retry.${id}').then(a=>a?.scheduledTime)`)
  await until('cooldown scheduled',async()=>!await attached() && (await read()).issue==='retryLimited' && await alarm())
  const original = await state()
  assert.equal(original.attempts.length,3)
  // A second attachment from the same extension is rejected by Chrome.
  await control(`chrome.debugger.attach({tabId:${id}},'1.3')`)
  try {
    await update('/held')
    await until('refused exception',async()=>site.waiting && await worker('trace.attempts===4') &&
      (await read()).issue==='retryLimited' && (await state())?.navigationUsed)
    assert.deepEqual((await state()).attempts,original.attempts)
    assert.equal((await state()).due,original.due)
    assert.equal(Math.round(await alarm()),original.due)
    site.release(204)
    await until('original document after 204',async()=>{
      const d = await read()
      return !d.loading && d.main?.at===before.main?.at && d.issue==='retryLimited'
    })
  } finally {
    site.release(204)
    await control(`chrome.debugger.detach({tabId:${id}})`)
  }
  await worker.detach()
  await until('idle worker exits during cooldown',async()=>{
    await wait(500)
    return !(await send('Target.getTargets')).targetInfos.some(info=>info.type==='service_worker' && info.url.endsWith('/monitor.js'))
  },55000)
  assert.equal((await read()).issue,'retryLimited')
  const fresh = await attach('service_worker','/monitor.js')
  await traceReconnects({...fixture,worker:fresh})
  assert.equal((await state()).navigationUsed,true)
  await update('/held?second')
  try {
    await until('second navigation waiting',async()=>site.waiting)
    assert.equal((await read()).issue,'retryLimited')
    assert.equal(await fresh('trace.attempts'),0)
  } finally { site.release(204) }
  await until('second cancellation',async()=>!(await read()).loading)
  assert.equal(await fresh('trace.attempts'),0)
  await until('original alarm reconnects',async()=>await attached() && !(await read()).issue,75000)
  assert.equal(await fresh('trace.attempts'),1)
  assert.equal((await read()).main?.at,before.main?.at)
})

test('four external frames four seconds apart recover after cooldown and manual retry resets the limit',async t=>{
  const fixture = await start(t)
  const {worker,read,go,evaluate,attached,control,id} = fixture
  await traceReconnects(fixture)
  const before = await go('/cooldown')
  const burst = async (interval:number)=> {
    await evaluate(`(()=>{let n=0;const timer=setInterval(()=>{
      if (++n===4) clearInterval(timer)
      ${externalFrame}
    },${interval})})()`)
    await until('retry limit',async()=>!await attached() && (await read()).issue==='retryLimited',24000)
  }
  await burst(4000)
  await until('single alarm',()=>worker('chrome.alarms.getAll().then(a=>a.length===1)'))
  await worker.detach()
  await until('alarm recovery',attached,75000)
  const after = await read()
  assert.equal(after.main?.at,before.main?.at)
  assert.equal(after.issue,undefined)
  const resumed = await fixture.attach('service_worker','/monitor.js')
  await resumed(`globalThis.disconnects=0;chrome.debugger.onDetach.addListener(s=>{if(s.tabId===${id}) disconnects++})`)
  const interrupt = async()=>resumed(`chrome.debugger.sendCommand({tabId:${id}},'Runtime.evaluate',
    {expression:"setTimeout(()=>{${externalFrame}},0);true",userGesture:true})`)
  await interrupt()
  await until('no second alarm during the burst',async()=>!await attached() && (await read()).issue==='retryLimited')
  assert.equal(await control('chrome.alarms.getAll().then(a=>a.length)'),0)
  await read({retry:true})
  await interrupt()
  await until('second disconnect',()=>resumed('disconnects===2'))
  await until('one fresh retry',async()=>await attached() && (await read()).retained && !(await read()).issue)
  await until('reset budget',()=>control(`chrome.storage.session.get('${id}').then(s=>s['${id}']===true)`))
})

test('error documents clear retained results and repaint after reconnect or while detached',async t=>{
  const {id,go,evaluate,read,control,attached} = await start(t)
  for (const detached of [false,true]) {
    const before = await go(detached?'/late-embed':'/external')
    const action = detached ? "window.dispatchEvent(new Event('embed'))" : externalFrame
    await evaluate('setTimeout(()=>{'+action+'},0);true')
    await until('previous result after disconnect',async()=>{
      const d = await read()
      return d.retained && d.main?.at===before.main?.at && await attached()!==detached
    })
    for (const path of ['/204','/download']) {
      const error = await control(`new Promise(resolve=>{
        const url='${before.main?.origin}${path}'
        function done(e) {
          if(e.tabId!==${id} || e.url!==url) return
          chrome.webNavigation.onErrorOccurred.removeListener(done)
          resolve(e.error)
        }
        chrome.webNavigation.onErrorOccurred.addListener(done)
        chrome.tabs.update(${id},{url})
      })`)
      assert.equal(error,'net::ERR_ABORTED')
      const unchanged = await until('same document after aborted load',async()=>{
        const model = await read()
        return !model.loading && model.retained && (await attached() ? !model.issue : model.issue==='disconnected') && model
      })
      assert.equal(unchanged.main?.at,before.main?.at)
    }
    // The fixture maps all non-fixture hosts to ~NOTFOUND.
    await control(`chrome.tabs.update(${id},{url:'https://missing.invalid/'}).then(()=>true)`)
    await until('active error page',()=>control(`chrome.webNavigation.getFrame({tabId:${id},frameId:0})
      .then(f=>f?.errorOccurred && f.url.startsWith('https://missing.invalid/'))`))
    await until('four yellow cells in the toolbar title',()=>control(`chrome.action.getTitle({tabId:${id}})
      .then(title=>title===chrome.i18n.getMessage('gridTitle',Array(4).fill(chrome.i18n.getMessage('celly'))))`))
    await until('error result matches debugger state',async()=>{
      const failed = await read()
      return !failed.main && failed.issue===(await attached()?'failed':'disconnected')
    })
    await until('previous summary removed',()=>control(`chrome.storage.session.get('summary.${id}')
      .then(s=>!s['summary.${id}'])`))
  }
})

test('the popup explains lost traffic separately from live warnings after reconnecting',async t=>{
  const {go,read,attached,control,attach,evaluate} = await start(t)
  const check = async (notice:string|undefined,mixed:boolean)=>{
    const tab = await control<number>("chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false}).then(t=>t.id)")
    try {
      const popup=await attach('page','/popup.html')
      await until('traffic list rendered',()=>popup(`document.readyState==='complete' &&
        !!document.querySelector('details[data-panel="traffic"]')`))
      const visible=await popup<string[]>(`['trafficSinceReconnect','lostTraffic','mixed'].filter(key=>{
        const message=chrome.i18n.getMessage(key)
        return message && document.body.textContent.includes(message)
      })`)
      t.diagnostic('Traffic notices '+JSON.stringify(visible))
      assert.deepEqual(visible,[...(notice?[notice]:[]),...(mixed?['mixed']:[])])
    } finally { await control(`chrome.tabs.remove(${tab})`) }
  }
  const resource = async()=>{
    await evaluate("fetch('/data').then(r=>r.ok)")
    await until('red resource',async()=>!!(await read()).rows?.some(r=>r.item.overall==='red'))
  }
  const before=await go('/notice')
  await resource()
  await check(undefined,true)
  await evaluate('setTimeout(()=>{'+externalFrame+'},0);true')
  const result=await until('retained main result',async()=>{
    const d=await read()
    return d.retained && !d.issue && await attached() && d
  })
  assert.equal(result.main?.at,before.main?.at)
  assert.equal(result.rows?.length,0)
  await check('trafficSinceReconnect',false)
  await resource()
  await check('trafficSinceReconnect',true)
  await go('/late-embed')
  await check(undefined,false)
  await evaluate("setTimeout(()=>window.dispatchEvent(new Event('embed')),0);true")
  await until('foreign frame disconnected',async()=>!await attached() && (await read()).issue==='disconnected')
  await check('lostTraffic',false)
})

test('external links retain the document and reconnect before the next response',async t=>{
  const fixture = await start(t)
  const {id,worker,control,read,go,attached,evaluate,waitForTitle} = fixture
  await traceReconnects(fixture)
  let before = await go('/external')
  let count = 0
  for (const action of [
    "const a=document.createElement('a');a.href='pqctest-none://test';document.body.append(a);a.click()",
    "location.href='pqctest-none://test'",
    externalFrame
  ]) {
    await evaluate('setTimeout(()=>{'+action+'},0);true')
    count++
    const after = await until('reconnected observation',async()=>{
      const d = await read()
      return d.retained && !d.issue && await attached() && d
    })
    assert.equal(after.main?.at,before.main?.at)
    assert.deepEqual(after.main?.axes,before.main?.axes)
    await waitForTitle('reconnectedResult')
    await evaluate("fetch('/data').then(r=>r.status)")
    await until('new traffic',async()=>!!(await read()).rows?.some(r=>r.item.role==='resource'))
    before = await go('/next-'+count)
    assert.equal(before.main?.context.secure,true)
    assert.equal(before.retained,undefined)
    assert.deepEqual(await worker('trace'),{attempts:count,reasons:Array(count).fill('target_closed')})
  }
  const embedded = await go('/late-embed')
  await evaluate("setTimeout(()=>window.dispatchEvent(new Event('embed')),0);true")
  await until('foreign extension frame detach',async()=>!await attached())
  await wait(250)
  const disconnected = await read()
  assert.equal(disconnected.issue,'disconnected')
  assert.equal(disconnected.main?.at,embedded.main?.at)
  assert.deepEqual(disconnected.main?.axes,embedded.main?.axes)
  assert.equal(await worker('trace.attempts'),count)
  await waitForTitle('disconnectedResult')
  await control(`chrome.tabs.reload(${id})`)
  await until('old result cleared after same-URL reload',async()=>!(await read()).main && await attached())
})
