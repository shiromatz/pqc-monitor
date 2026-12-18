import { spawn } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { ProtocolMapping } from 'devtools-protocol/types/protocol-mapping.js'
import { startSite } from './site.ts'

type Commands = ProtocolMapping.Commands
type Reply = {id:number; result:unknown; error?:{message:string}}

export async function startFixture(t:TestContext,executable:string,extension='dist',withAccess=false) {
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
  // Headless Chrome cannot accept a native permission prompt. Keep the
  // shipped extension untouched and grant just the two loopback test hosts.
  if (withAccess) {
    const copy = join(dir,'extension')
    await cp(extension,copy,{recursive:true})
    const path = join(copy,'manifest.json')
    const manifest = JSON.parse(await readFile(path,'utf8'))
    manifest.host_permissions = ['https://fixture.invalid/*','https://127.0.0.1/*']
    delete manifest.optional_host_permissions
    await writeFile(path,JSON.stringify(manifest))
    extension = copy
  }
  browser = launch(executable,site.profile,extension)
  const {send,attach} = browser
  const {product} = await send('Browser.getVersion')
  t.diagnostic(product)
  await send('Browser.setDownloadBehavior',{behavior:'deny'})
  return {site,send,attach,product}
}

export async function until<T>(description:string, read:()=>Promise<T>,timeout=12_000) {
  const end = Date.now()+timeout
  do {
    const value = await read()
    if (value) return value as Exclude<T,false|null|undefined>
    await wait(60)
  } while (Date.now()<end)
  throw Error('Timed out waiting for '+description)
}

// Leave the inspected tab to chrome.debugger. The test attaches only to the
// extension's worker and its own pages, over a private, null-delimited pipe.
export function launch(executable:string,profile:string,extension='dist') {
  const child = spawn(executable,[
    '--headless=new','--remote-debugging-pipe','--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-background-timer-throttling','--no-proxy-server',
    '--host-resolver-rules=MAP fixture.invalid 127.0.0.1, EXCLUDE 127.0.0.1, MAP * ~NOTFOUND',
    '--user-data-dir='+profile,'--load-extension='+[resolve(extension),resolve('tests/chrome/iframe-extension')].join(','),
    '--window-size=520,460','--lang=en','about:blank'
  ],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
  const input = child.stdio[3] as Writable
  const output = child.stdio[4] as Readable
  const pending = new Map<number,(reply:Reply|Error)=>void>()
  let lastId = 0
  let buffer = ''
  let stopped:Error|undefined
  function stop(reason:Error) {
    stopped = reason
    for (const finish of pending.values()) finish(reason)
  }
  child.on('error',stop)
  input.on('error',stop)
  output.on('error',stop)
  const exited = new Promise<void>(done=>child.once('close',code=>{
    stop(Error('Chrome exited with code '+code))
    done()
  }))
  output.setEncoding('utf8').on('data',(data:string)=>{
    const frames = (buffer+data).split('\0')
    buffer = frames.pop()!
    for (const frame of frames) {
      const reply:Reply = JSON.parse(frame)
      if (reply.id) pending.get(reply.id)?.(reply)
    }
  })

  function send<K extends keyof Commands>(method:K,params?:Commands[K]['paramsType'][0],sessionId?:string) {
    return new Promise<Commands[K]['returnType']>((resolve,reject)=>{
      if (stopped) return reject(stopped)
      const id = ++lastId
      const timer = setTimeout(()=>pending.get(id)?.(Error('Chrome command timed out: '+method)),10_000)
      pending.set(id,reply=>{
        clearTimeout(timer)
        pending.delete(id)
        if (reply instanceof Error) reject(reply)
        else if (reply.error) reject(Error(method+': '+reply.error.message))
        else resolve(reply.result as Commands[K]['returnType'])
      })
      input.write(JSON.stringify({id,method,params,sessionId})+'\0')
    })
  }
  async function attach(type:string,suffix:string) {
    // Extension startup on a busy runner can exceed the ordinary UI wait.
    const timeout = type==='service_worker' && suffix==='/monitor.js' ? 30_000 : undefined
    const target = await until(suffix,async()=>(await send('Target.getTargets')).targetInfos.find(t=>
      t.type===type && t.url.startsWith('chrome-extension://') && t.url.endsWith(suffix)),timeout)
    const {sessionId} = await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})
    async function evaluate<T=unknown>(expression:string) {
      const result = await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId)
      if (result.exceptionDetails)
        throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      return result.result.value as T
    }
    // CDP can report the target URL while the initial blank document still
    // has readyState "complete" and no extension APIs.
    if (type === 'page') {
      await until('extension document '+suffix,()=>evaluate<boolean>(
        `location.href === ${JSON.stringify(target.url)} && typeof globalThis.chrome?.i18n?.getMessage === 'function'`))
    }
    return Object.assign(evaluate,{detach:()=>send('Target.detachFromTarget',{sessionId})})
  }
  async function close() {
    const timer = setTimeout(()=>child.kill(),4000)
    try {
      await send('Browser.close').catch(()=>{})
      await exited
    } finally { clearTimeout(timer) }
  }
  return {send,attach,close}
}
