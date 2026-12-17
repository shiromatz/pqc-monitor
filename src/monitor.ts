import type { Protocol } from 'devtools-protocol'
import { consentVersion, preferences, type Scope } from './consent.ts'
import { Page, site } from './page.ts'
import { icons, iconTitle, msg, type Icon } from './presentation.ts'
import { Sessions } from './sessions.ts'
import { canReconnect, type RetryState } from './retry-policy.ts'
import { FaviconHold } from './favicon.ts'
import type { Summary } from './summary.ts'

const send = <T extends object = object>(target: chrome.debugger.DebuggerSession, method: string, args = {}) =>
  chrome.debugger.sendCommand<object,T>(target,method,args)
const permitted = (origin: string) =>
  chrome.permissions.contains({origins:['https://'+new URL(origin).hostname+'/*']})

// Resolve site access before the response whenever possible. A lookup belongs
// to a single navigation, including the two certificate reads for that page.
type Access = {origin:string; epoch:number; allowed:Promise<boolean>}
const access = new WeakMap<Page,Access>()
function prepareAccess(page:Page, origin:string) {
  const previous = access.get(page)
  if (previous?.origin === origin && previous.epoch === page.epoch) return previous
  const check = {origin,epoch:page.epoch,allowed:permitted(origin).catch(() => false)}
  access.set(page,check)
  return check
}
function prepareNavigation(page:Page, url:string) {
  const origin = site(url)
  if (origin.startsWith('https://')) prepareAccess(page,origin)
}
function invalidateAccess() {
  for (const {page,priorFrame} of sessions.slots.values()) {
    access.delete(page)
    priorFrame?.estimate?.clear()
    page.cancelRecovery()
    page.favicon?.release()
    page.restoreWorker?.()
  }
}
chrome.permissions.onRemoved.addListener(invalidateAccess)
chrome.permissions.onAdded.addListener(invalidateAccess)

// Limit the worker bypass to a user-requested navigation. Reset it as soon as
// the main response arrives, including when the inspection ends prematurely.
async function bypassWorker(target:chrome.debugger.Debuggee, page:Page, manual:boolean) {
  const restore = () => {
    if (page.restoreWorker !== restore) return
    page.restoreWorker = undefined
    clearTimeout(timer)
    void send(target,'Network.setBypassServiceWorker',{bypass:false}).catch(() => {})
  }
  // A one-time check has its own deadline which pauses for beforeunload.
  const timer = manual ? undefined : setTimeout(restore,15000)
  page.restoreWorker = restore
  try { await send(target,'Network.setBypassServiceWorker',{bypass:true}) }
  catch { restore() }
}

// We need response metadata and certificates, never the buffered bodies.
// Blink treats a zero POST limit as unlimited. Use the smallest positive cap.
const networkOptions: Protocol.Network.EnableRequest = {
  maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 1
}
const enableNetwork = (target:chrome.debugger.DebuggerSession) =>
  send(target,'Network.enable',networkOptions)

const autoAttach = {autoAttach:true, waitForDebuggerOnStart:false, flatten:true,
  filter:[{type:'iframe'},{type:'worker'},{type:'shared_worker'},{exclude:true}]}
async function children(target: chrome.debugger.DebuggerSession, snapshot: Page['snapshot']) {
  try { await send(target,'Target.setAutoAttach',autoAttach) }
  catch { snapshot.omitted = true }
}

// PNGs load asynchronously. Keep the most recent action last across rapid
// navigation, certificate updates and stopping the monitor.
const painting = new Map<number,Promise<void>>()
function setAction(tabId: number, value: Icon, estimated = false, label?:string) {
  const previous = painting.get(tabId) ?? Promise.resolve()
  const update = previous.catch(() => {}).then(async () => {
    if (painting.get(tabId) !== update) return
    await Promise.all([
      chrome.action.setIcon({tabId,path:icons(value)}),
      chrome.action.setTitle({tabId,title:(label ? msg(label)+'\n' : '')+iconTitle(value,estimated)})
    ])
  })
  painting.set(tabId,update)
  return update.finally(() => {
    if (painting.get(tabId) === update) painting.delete(tabId)
  })
}

declare const ENABLE_SECURITY_INFO: boolean
// Bare tab IDs store true for owned debuggers or a disconnected state.
// Detaching must leave one-time results intact.
const summaryKey = (id:number) => 'summary.'+id
const historyKey = (id:number) => 'history.'+id
const retryKey = (id:number) => 'retry.'+id
async function clearProblem(id:number) {
  await Promise.all([chrome.storage.session.remove([String(id),retryKey(id)]),chrome.alarms.clear(retryKey(id))])
}
async function saveRetry(id:number, retry?:RetryState, problem?:string) {
  const key = retryKey(id)
  if (retry) await chrome.storage.session.set(problem ? {[key]:retry,[String(id)]:problem} : {[key]:retry})
  else await chrome.storage.session.remove(key)
  // A rejected attach may have outlived the original alarm. Re-arm the
  // same deadline in that case, including when the deadline has passed.
  if (retry?.due) await chrome.alarms.create(key,{when:Math.max(Date.now(),retry.due)})
  else await chrome.alarms.clear(key)
}
function saveSummary(id:number, summary?:Summary) {
  const key = summaryKey(id)
  return summary ? chrome.storage.session.set({[key]:summary}) : chrome.storage.session.remove(key)
}
let scope: Scope | undefined
let generation = 0
const automatic = () => sessions.enabled && !sessions.manual
const monitoring = (id:number) => sessions.enabled && (!sessions.manual || sessions.slots.has(id))

const sessions = new Sessions({
  securityInfo: ENABLE_SECURITY_INFO,
  attach: id => chrome.debugger.attach({tabId:id},'1.3'),
  startNetwork: tabId => enableNetwork({tabId}),
  saveAttached: (id,attached) => attached ? chrome.storage.session.set({[String(id)]:true}) :
    chrome.storage.session.remove(String(id)),
  detach: async id => {
    await chrome.debugger.detach({tabId:id})
    await chrome.storage.session.remove(String(id))
  },
  configure: async (tabId,page,subscription) => {
    const target = {tabId}
    page.readCertificates = async origin => {
      const check = prepareAccess(page,origin)
      const valid = () => current(tabId) === page && page.epoch === check.epoch && access.get(page) === check
      if (!await check.allowed || !valid()) throw Error('Site access unavailable')
      const result = await send<Protocol.Network.GetCertificateResponse>(target,'Network.getCertificate',{origin})
      if (!valid() || !Array.isArray(result?.tableNames)) throw Error('Invalid certificate response')
      return result.tableNames
    }
    const epoch = page.epoch
    // Subscribe first. Do not spend two protocol round trips waiting for the
    // frame tree while the first document is already in flight.
    const network = subscription ?? enableNetwork(target)
    page.beginFrames()
    const domain = send(target,'Page.enable')
    // Bind the top frame as soon as Chrome identifies it. Even one more
    // command round trip can lose the first certificate read on a new tab.
    const frameReady = send<Protocol.Page.GetFrameTreeResponse>(target,'Page.getFrameTree').then(tree=>{
      if (!tree || current(tabId)!==page || (page.root && !page.priorLoader)) return
      const frame = tree.frameTree.frame
      if (epoch === page.epoch) {
        page.seedFrames(tree.frameTree.childFrames)
        page.commit(frame,false,true)
      } else if (!page.root) page.root = frame.id
      return frame
    })
    const [frame,active] = await Promise.all([
      frameReady,chrome.webNavigation.getFrame({tabId,frameId:0}).catch(()=>null),
      network,domain,children(target,page.displayed)
    ])
    if (frame && current(tabId)===page) {
      // Attachment can follow the document commit but precede the last byte.
      // Never bind an old frame lookup to a newer loader or a pending check.
      const slot = sessions.slots.get(tabId)
      if (slot && !slot.once && !slot.retry.early && !slot.problem && !page.navigatingAway &&
          epoch===page.epoch && !page.documentId && page.loader===frame.loaderId &&
          !frame.unreachableUrl && active?.documentLifecycle==='active' && !active.errorOccurred &&
          site(active.url) && active.url.split('#',1)[0]===frame.url.split('#',1)[0] &&
          (!slot.tab.documentId || slot.tab.documentId===active.documentId))
        sessions.committed(tabId,active.documentId,site(active.url))
      if (page.awaitingChildren) {
        const initial = active?.documentLifecycle==='active' && site(active.url) &&
          site(active.url)===site(frame.url) && !frame.unreachableUrl ? active.documentId : undefined
        matchInitialChildren(tabId,page,initial,frame.id,frame.loaderId)
      } else page.discardChildren()
    } else page.discardChildren()
  },
  icon: setAction,
  saveSummary,
  saveHistory: (id,entries) => entries.length ? chrome.storage.session.set({[historyKey(id)]:entries}) :
    chrome.storage.session.remove(historyKey(id)),
  activeDocument: async tabId => {
    const frame = await chrome.webNavigation.getFrame({tabId,frameId:0})
    if (frame?.documentLifecycle === 'active' && site(frame.url)) return frame.documentId
  },
  saveRetry,
  saveProblem: async (id,problem,retry) => {
    if (!problem) return clearProblem(id)
    await saveRetry(id,retry,problem)
  },
  save: (enabled,manual) => scope ? chrome.storage.local.set({consentVersion,scope,enabled,manual}) :
    chrome.storage.local.remove(['scope','consentVersion','enabled','manual'])
})
function current(id:number) {
  const slot = sessions.slots.get(id)
  return slot?.once === 'finished' || slot?.problem ? undefined : slot?.page
}

function registerChild(tabId:number, page:Page, sessionId:string, parent:string, frameId?:string) {
  const owner = page.attachChild(sessionId,parent,frameId)
  if (!owner) return
  const child = {tabId,sessionId}
  const live = () => current(tabId)===page && page.hasChild(sessionId,owner)
  void enableNetwork(child).then(() => {
    if (live()) return children(child,owner)
  }).catch(() => { if (live()) owner.omitted = true })
}

// Re-read the active document after the frame tree arrives. This work must
// never hold up the top-level subscription, explicit checks or detach.
function matchInitialChildren(tabId:number, page:Page, initial:string|undefined, root:string, loader:string) {
  const owner = page.displayedDocument
  let version = 0
  const check = async () => {
    const attempt = ++version
    const epoch = page.epoch
    const [active,tab] = await Promise.all([
      chrome.webNavigation.getFrame({tabId,frameId:0}).catch(()=>null),
      chrome.tabs.get(tabId).catch(()=>null)
    ])
    if (current(tabId)!==page || page.checkChildren!==check || attempt!==version ||
        epoch!==page.epoch || page.displayedDocument!==owner) return
    if (page.navigatingAway || site(tab?.pendingUrl)) return
    if (initial && active && active.documentId!==initial) {
      page.discardChildren()
      return
    }
    const same = !!initial && active?.documentId===initial && active.documentLifecycle==='active' &&
      !!tab && !tab.discarded && !tab.incognito && owner.confirmed && owner.root===root &&
      !!loader && owner.loader===loader && (!owner.documentId || owner.documentId===initial)
    page.resolveChildren(same,(id,frame)=>registerChild(tabId,page,id,'',frame))
  }
  page.checkChildren = check
  void check()
}

function targetTab(tab: chrome.tabs.Tab, url = tab.pendingUrl || tab.url, created = false) {
  if (tab.id === undefined) return
  if (url && externalScheme(url) && site(tab.url) && !tab.incognito && !tab.discarded) return
  if (tab.incognito || tab.discarded || !site(url)) {
    void sessions.suspend(tab.id)
    return
  }
  void sessions.watch(tab.id,{created})
}

async function scan(priority?: number) {
  if (!automatic()) return
  const epoch = generation
  const live = () => epoch === generation && automatic()
  const [tabs, targets, stored] = await Promise.all([
    chrome.tabs.query({}), chrome.debugger.getTargets(), chrome.storage.session.get(null)
  ])
  const attached = new Map(targets.filter(t => t.attached).map(t => [t.tabId,t.id]))
  // Only the selected tab's attachment belongs to the mode change. An
  // ownership check on another tab must not delay that tab or its popup.
  if (priority !== undefined) tabs.sort((a,b) => Number(b.id === priority) - Number(a.id === priority))
  const visit = async (t:chrome.tabs.Tab) => {
    if (!live()) return
    if (t.id === undefined || t.incognito) return
    if (sessions.slots.has(t.id)) {
      if (t.id === priority) await sessions.watch(t.id)
      return
    }
    // The global attached bit alone includes other clients. This command
    // needs our own debugger session and does not depend on renderer setup.
    let owned = false
    const targetId = attached.get(t.id)
    if (stored[String(t.id)] === true && targetId) {
      owned = await send<Protocol.Target.GetTargetInfoResponse>({tabId:t.id},'Target.getTargetInfo')
        .then(result=>result?.targetInfo.type==='page' && result.targetInfo.targetId===targetId,()=>false)
      if (!live() || sessions.slots.has(t.id)) return
    }
    const retry = stored[retryKey(t.id)] as RetryState|undefined
    let activeRetry:RetryState|undefined
    if (owned && retry?.navigationUsed) {
      const frame = await chrome.webNavigation.getFrame({tabId:t.id,frameId:0}).catch(()=>null)
      if (!live() || sessions.slots.has(t.id)) return
      if (frame && frame.documentId===retry.documentId) activeRetry = retry
      else {
        await saveRetry(t.id)
        if (!live() || sessions.slots.has(t.id)) return
      }
    }
    if ( !t.discarded && site(t.pendingUrl || t.url)) {
      const watching = sessions.watch(t.id,{recover:owned,background:t.id !== priority,retry:activeRetry})
      if (t.id === priority) await watching
    } else {
      if (owned) await chrome.debugger.detach({tabId:t.id}).catch(() => {})
      void setAction(t.id,'neutral').catch(() => {})
    }
  }
  let selected:Promise<void>|undefined
  for (const tab of tabs) {
    const check = visit(tab)
    if (tab.id===priority) selected = check
    else void check.catch(()=>{})
  }
  await selected
}

const ready = chrome.storage.local.get(['consentVersion','scope','enabled','manual']).then(async values => {
  const saved = preferences(values)
  if (!saved) return
  scope = saved.scope
  sessions.manual = saved.manual
  if (!saved.enabled) return
  const stored = await chrome.storage.session.get(null)
  sessions.enabled = true
  if (!sessions.manual) {
    for (const [key,value] of Object.entries(stored)) {
      if (/^history\.\d+$/.test(key) && Array.isArray(value)) sessions.history(Number(key.slice(8)),value)
    }
    for (const [key,value] of Object.entries(stored)) {
      if (canReconnect(value)) sessions.restoreProblem(Number(key),value,
        (stored as Record<string,unknown>)[retryKey(Number(key))] as RetryState|undefined)
    }
  }
  // Restore before either the startup scan or a popup can reset the icon.
  await Promise.all(Object.entries(stored).map(async ([key,value]) => {
    if (!key.startsWith('summary.')) return
    const id = Number(key.slice('summary.'.length))
    const frame = await chrome.webNavigation.getFrame({tabId:id,frameId:0}).catch(() => null)
    // A cancelled navigation can set errorOccurred without replacing the document.
    if (frame?.documentLifecycle === 'active' &&
        sessions.restore(id,site(frame.url),frame.documentId,value as Summary)) return
    await saveSummary(id).catch(() => {})
  }))
}).catch(async () => {
  scope = undefined
  await sessions.set(false).catch(()=>{})
})
// Chrome can wake the worker without firing onStartup.
void ready.then(() => scan()).catch(()=>{})
chrome.alarms.onAlarm.addListener(alarm => {
  if (!/^retry\.\d+$/.test(alarm.name)) return
  const id = Number(alarm.name.slice(6))
  void ready.then(async()=>{
    if (!automatic()) return
    const slot = sessions.slots.get(id)
    if (!slot?.tab.due || slot.problem !== 'retryLimited') return
    const [tab,frame] = await Promise.all([chrome.tabs.get(id),chrome.webNavigation.getFrame({tabId:id,frameId:0})])
    if (sessions.slots.get(id)!==slot || !frame || frame.documentLifecycle!=='active' ||
        frame.documentId!==slot.tab.documentId || !site(frame.url) || tab.incognito || tab.discarded) return
    await sessions.retry(id,'alarm',!!site(tab.pendingUrl))
  }).catch(()=>{})
})
chrome.runtime.onInstalled.addListener(details => {
  if (details.reason === 'install') void chrome.tabs.create({url:chrome.runtime.getURL('popup.html?welcome')})
})
// While preferences load, keep only the ID. Never queue URL-bearing events.
function reconsider(id:number,created=false) {
  const epoch = generation
  void ready.then(async()=>{
    if (!automatic() || epoch!==generation) return
    const tab = await chrome.tabs.get(id)
    if (automatic() && epoch===generation) targetTab(tab,tab.pendingUrl || tab.url,created)
  }).catch(()=>{})
}
chrome.tabs.onCreated.addListener(t => {
  if (automatic()) targetTab(t,t.pendingUrl || t.url,true)
  else if (t.id !== undefined && !scope) reconsider(t.id,true)
})
chrome.tabs.onUpdated.addListener((id,change,t) => {
  if (!monitoring(id)) return
  if (change.status === 'complete' && sessions.slots.get(id)?.retry.externalPending)
    void reconnectExternal(id).catch(() => {})
  if (change.status === 'complete') {
    const slot = sessions.slots.get(id)
    slot?.page.checkChildren?.()
    if (slot?.retained || slot?.problem || slot?.leavingCheck || slot?.page.snapshot.issue === 'failed')
      void checkErrorDocument(id)
  }
  if (change.url !== undefined || change.discarded !== undefined || change.status === 'loading')
    targetTab(t)
})
function closed(id: number) {
  void ready.then(() => {
    if (!monitoring(id)) return
    sessions.close(id)
    void clearProblem(id)
  })
}
chrome.tabs.onRemoved.addListener(closed)
chrome.tabs.onReplaced.addListener((added,removed) => {
  closed(removed)
  current(added)?.reset()
  if (automatic()) reconsider(added)
})
chrome.webNavigation.onBeforeNavigate.addListener(d => {
  if (!monitoring(d.tabId)) return
  if (d.frameId !== 0 || d.documentLifecycle !== 'active') return
  const slot = sessions.slots.get(d.tabId)
  if (slot?.once === 'finished') {
    // A download can leave the previously inspected document in place.
    sessions.beforeNavigate(d.tabId,d.timeStamp)
    return
  }
  if (!site(d.url)) {
    if (!externalScheme(d.url)) void sessions.suspend(d.tabId)
  } else if (!slot) {
    reconsider(d.tabId)
  } else sessions.beforeNavigate(d.tabId,d.timeStamp)
})
chrome.webNavigation.onCommitted.addListener(d => {
  if (!monitoring(d.tabId)) return
  if (d.frameId !== 0 || d.documentLifecycle !== 'active') return
  const slot = sessions.slots.get(d.tabId)
  if (!slot) {
    // A navigation can itself wake the worker while getFrame is in flight.
    void ready.then(async () => {
      if (!monitoring(d.tabId)) return
      if (!sessions.slots.has(d.tabId) && sessions.enabled && !sessions.manual && site(d.url)) {
        const [frame,tab] = await Promise.all([chrome.webNavigation.getFrame({tabId:d.tabId,frameId:0}),chrome.tabs.get(d.tabId)])
        if (!automatic() || frame?.documentId!==d.documentId || frame.documentLifecycle!=='active' || frame.errorOccurred) return
        targetTab(tab,d.url)
      }
      const restored = sessions.slots.get(d.tabId)
      if (restored?.summaryOnly && restored.page.documentId !== d.documentId) void sessions.remove(d.tabId)
      if (restored && !restored.once && site(d.url)) sessions.committed(d.tabId,d.documentId,site(d.url))
    }).catch(()=>{})
    return
  }
  if (!site(d.url)) {
    void sessions.suspend(d.tabId)
    return
  }
  slot.page.discardChildren()
  sessions.committed(d.tabId,d.documentId,site(d.url))
})
async function stillOnPrevious(id:number, page:Page) {
  const epoch = page.epoch
  const [tab,tree] = await Promise.all([chrome.tabs.get(id),
    send<Protocol.Page.GetFrameTreeResponse>({tabId:id},'Page.getFrameTree')
  ])
  const frame = tree?.frameTree.frame
  return current(id) === page && page.epoch === epoch && page.navigatingAway &&
    !tab.pendingUrl && !!frame && frame.id === page.root && frame.loaderId === page.priorLoader
}

async function checkErrorDocument(id:number, expected?:string) {
  const slot = sessions.slots.get(id)
  if (!slot) return
  const epoch = slot.page.epoch
  const frame = await chrome.webNavigation.getFrame({tabId:id,frameId:0}).catch(()=>null)
  if (sessions.slots.get(id) !== slot || slot.page.epoch !== epoch || !frame?.errorOccurred ||
      frame.documentLifecycle !== 'active' || (expected && expected !== frame.documentId)) return
  sessions.errorDocument(id,frame.documentId)
}

chrome.webNavigation.onErrorOccurred.addListener(d => {
  if (!monitoring(d.tabId)) return
  if (d.frameId === 0 && d.error === 'net::ERR_ABORTED') {
    sessions.aborted(d.tabId)
    current(d.tabId)?.checkChildren?.()
  }
  if (d.frameId === 0 && d.documentLifecycle === 'active' && d.error !== 'net::ERR_ABORTED')
    void checkErrorDocument(d.tabId,d.documentId)
  if (d.frameId === 0 && d.error === 'net::ERR_ABORTED' && sessions.slots.get(d.tabId)?.retry.externalPending)
    void reconnectExternal(d.tabId).catch(() => {})
  const page = current(d.tabId)
  if (!page || d.frameId !== 0 || page.snapshot.main || d.timeStamp < page.started) return
  // A late error for a superseded request has no CDP request ID. Verify
  // that the previous document is still live and no newer load is pending.
  if (page.navigatingAway) {
    void stillOnPrevious(d.tabId,page).then(same => {
      if (same) page.failedNavigation()
    }).catch(() => {})
  } else if (!page.documentId && !sessions.slots.get(d.tabId)?.retained) page.failedNavigation()
})

// Chrome reports a disabled feature outside JS. Only request it in test builds.
if (ENABLE_SECURITY_INFO) {
  const filter = {urls:['https://*/*']}
  chrome.webRequest.onBeforeRequest.addListener(d => {
    const page = current(d.tabId)
    const doc = page?.webRequest(d.documentId,d.type === 'main_frame')
    if (doc && d.frameId === 0 && d.timeStamp >= doc.started - 150) {
      doc.web.begin(d.requestId,d.url,d.timeStamp,d.type === 'main_frame',d.documentId)
      doc.scheduleExpiry()
    }
    return undefined
  },filter)
  chrome.webRequest.onHeadersReceived.addListener(d => {
    if (d.frameId === 0) current(d.tabId)?.webRequest(d.documentId,d.type === 'main_frame')
      .web.headers(d.requestId,d.url,d.timeStamp,d.statusCode,d.securityInfo)
    return undefined
  },filter,['securityInfo','securityInfoRawDer'])
}

// Keep only a short-lived signal. External URLs can contain private data.
const externalStart = new WeakMap<Page,number>()
function externalScheme(url:string) {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1].toLowerCase()
  return !!scheme && !/^(?:https?|wss?|about|blob|data|file|filesystem|javascript|ftp|devtools|view-source|chrome(?:-.*)?)$/.test(scheme)
}
async function reconnectExternal(id:number) {
  const slot = sessions.slots.get(id)
  if (!slot?.retry.externalPending) return
  const documentId = slot.tab.documentId ?? slot.retained?.documentId
  const [tab,frame] = await Promise.all([chrome.tabs.get(id),chrome.webNavigation.getFrame({tabId:id,frameId:0})])
  if (sessions.slots.get(id) !== slot || !frame || frame.documentLifecycle !== 'active' ||
      (documentId && frame.documentId !== documentId) || !site(frame.url) || tab.incognito || tab.discarded ||
      (tab.pendingUrl && !site(tab.pendingUrl) && !externalScheme(tab.pendingUrl))) return
  slot.tab.documentId = frame.documentId
  await sessions.retry(id,'external',!!site(tab.pendingUrl))
}
chrome.debugger.onDetach.addListener(({tabId},reason) => {
  if (tabId === undefined) return
  if (reason === 'canceled_by_user') {
    void ready.then(()=>changeSettings({enabled:false})).catch(()=>{})
  } else if (sessions.enabled) {
    if (!sessions.slots.has(tabId)) void chrome.storage.session.remove(String(tabId))
    const slot = sessions.slots.get(tabId)
    const page = slot?.page
    const external = !!page && !slot?.once && reason === 'target_closed' &&
      Date.now() - (externalStart.get(page) ?? 0) < 1000
    void sessions.detached(tabId,reason,external)
    if (external) void reconnectExternal(tabId).catch(() => {})
  }
})

chrome.debugger.onEvent.addListener((s,method,params) => {
  const page = s.tabId === undefined ? undefined : current(s.tabId)
  // An event already in transit can arrive after cancellation or timeout.
  if (method === 'Fetch.requestPaused' && params && !s.sessionId) {
    const event = params as unknown as Protocol.Fetch.RequestPausedEvent
    if (page?.loader && page.root === event.frameId && page.favicon?.pause(event)) return
    if (page?.favicon) void page.favicon.resume(event.requestId)
    else void send(s,'Fetch.continueRequest',{requestId:event.requestId}).catch(() => {})
    return
  }
  if (!page || !params) return
  const session = s.sessionId ?? ''
  // Network events can beat the attach callback. Until that callback the
  // fresh tab has no known root or child targets. Keep only what can match a
  // document later, without retaining request payloads or response headers.
  const pending = !session && s.tabId !== undefined && sessions.slots.get(s.tabId)?.beforeAttach
  if (pending && method.startsWith('Network.')) {
    if (pending.length >= 16) return
    if (method==='Network.responseReceived' && params.type==='Document') {
      const p = params as unknown as Protocol.Network.ResponseReceivedEvent
      const event = {...p,response:{...p.response,headers:{},headersText:undefined,
        requestHeaders:undefined,requestHeadersText:undefined}}
      pending.push(()=>page.response('',event))
    } else if (method==='Network.requestServedFromCache') {
      const id = String(params.requestId)
      pending.push(()=>page.cached('',id))
    } else if (method==='Network.loadingFailed' && params.type==='Document') {
      const id = String(params.requestId)
      pending.push(()=>page.failed('',id))
    }
    return
  }
  if (session && !page.hasChild(session)) return
  switch (method) {
    case 'Page.javascriptDialogOpening':
      if (!session && params.type === 'beforeunload') page.beforeUnloadOpened(String(params.frameId))
      break
    case 'Page.javascriptDialogClosed':
      if (!session) page.dialogClosed(String(params.frameId),params.result === true)
      break
    case 'Target.attachedToTarget': {
      const {sessionId,targetInfo} = params as unknown as Protocol.Target.AttachedToTargetEvent
      registerChild(s.tabId!,page,sessionId,session,targetInfo.type === 'iframe' ? targetInfo.targetId : undefined)
      break
    }
    case 'Target.detachedFromTarget':
      page.detachChild(String(params.sessionId))
      break
    case 'Page.frameStartedNavigating': {
      const n = params as unknown as Protocol.Page.FrameStartedNavigatingEvent
      externalStart.delete(page)
      if (externalScheme(n.url)) {
        externalStart.set(page,Date.now())
        break
      }
      if (!session && !['sameDocument','historySameDocument'].includes(n.navigationType)) {
        page.navigating(n.frameId,n.loaderId,Date.now())
        // A new tab can miss requestWillBeSent while the frame tree is loading.
        if (!page.root || (n.frameId === page.root && n.loaderId === page.loader))
          prepareNavigation(page,n.url)
      }
      break
    }
    case 'Page.frameNavigated': {
      const n = params as unknown as Protocol.Page.FrameNavigatedEvent
      externalStart.delete(page)
      if (!session) page.commit(n.frame,n.type === 'BackForwardCacheRestore')
      break
    }
    case 'Page.frameAttached':
      if (!session) page.attachFrame(String(params.frameId),String(params.parentFrameId))
      break
    case 'Page.frameDetached':
      page.detachFrame(String(params.frameId))
      break
    case 'Network.requestWillBeSent': {
      const request = params as unknown as Protocol.Network.RequestWillBeSentEvent
      page.request(session,request)
      if (!session && request.type === 'Document' && request.frameId === page.root && request.loaderId === page.loader)
        prepareNavigation(page,request.request.url)
      break
    }
    case 'Network.requestServedFromCache':
      page.cached(session,String(params.requestId))
      break
    case 'Network.responseReceived':
      page.response(session,params as unknown as Protocol.Network.ResponseReceivedEvent)
      break
    case 'Network.loadingFinished':
      if (!session) page.loaded(String(params.requestId))
      break
    case 'Network.loadingFailed':
      page.failed(session,String(params.requestId),!!params.canceled || params.errorText === 'net::ERR_ABORTED')
      break
  }
})

function status() {
  return {scope:scope ?? null, enabled:sessions.enabled, manual:sessions.manual,
    issue:sessions.enabled ? undefined : 'stopped'}
}

type SettingsChange = {consent?:Scope; revoke?:boolean; enabled?:boolean; manual?:boolean}
let changing = Promise.resolve()
function changeSettings(change:SettingsChange) {
  const job = changing.then(async()=>{
    const grant = change.consent
    if (grant !== undefined && grant !== 'manual' && grant !== 'automatic') throw Error()
    if (!scope && !grant && !change.revoke) return
    const manual = grant ? grant === 'manual' : change.manual ?? sessions.manual
    if (!grant && scope === 'manual' && !manual && !change.revoke) return
    generation++
    if (change.revoke) scope = undefined
    else if (grant) scope = grant
    const enabled = !change.revoke && (!!grant || (change.enabled ?? sessions.enabled))
    try {
      await sessions.set(enabled,manual)
    } catch {
      scope = undefined
      await sessions.set(false).catch(()=>{})
      throw Error('Preferences unavailable')
    } finally {
      if (!sessions.enabled) {
        await Promise.all([chrome.alarms.clearAll(),chrome.storage.session.clear()])
      }
    }
    if (change.revoke && !ENABLE_SECURITY_INFO) {
      const {origins} = await chrome.permissions.getAll()
      if (origins?.length) await chrome.permissions.remove({origins})
    }
  })
  changing = job.catch(()=>{})
  return job
}

async function details(id: number) {
  await sessions.slots.get(id)?.recovering
  if (!sessions.enabled) return status()
  const tab = await chrome.tabs.get(id)
  const origin = site(tab.url || tab.pendingUrl)
  // A popup read starts a missing listener but never waits in the attach
  // queue. Show the current observation or a pending state immediately.
  if (sessions.enabled && !sessions.manual && !tab.incognito && !tab.discarded && origin && !sessions.slots.has(id))
    void sessions.watch(id)
  const slot = sessions.slots.get(id)
  const loading = sessions.enabled && !!origin && (tab.status === 'loading' || !!tab.pendingUrl)
  const base = {enabled:sessions.enabled, manual:sessions.manual, running:slot?.once === 'running', loading, origin, issue:!sessions.enabled ? 'stopped' :
    !origin || tab.incognito || tab.discarded ? 'outside' : slot?.problem ?? slot?.page.snapshot.issue}
  if (!slot || !sessions.enabled || !origin || tab.incognito) return base
  const page = slot.page
  const snapshot = page.displayed
  const retained = slot.retained
  if (retained && !snapshot.main) {
    const frame = await chrome.webNavigation.getFrame({tabId:id,frameId:0})
    if (sessions.slots.get(id) !== slot || slot.retained !== retained || frame?.documentLifecycle !== 'active' ||
        frame.documentId !== retained.documentId || retained.main.origin !== origin) return base
    if (retained.historical && frame.errorOccurred) return base
    return {...base,...snapshot,main:retained.main,retained:!retained.historical,restored:retained.historical,pending:page.navigatingAway}
  }
  const main = snapshot.main
  const epoch = page.epoch
  let warning
  if (main && main.origin !== origin) return {...base,issue:'waiting'}
  if (page.settled && main?.origin.startsWith('https://') && main.context.evidence === 'network' && main.chain.source !== 'web') {
    warning = !await permitted(origin) ? 'noPermission' : ENABLE_SECURITY_INFO ? main.chain.reason : undefined
  }
  if (sessions.slots.get(id) !== slot || epoch !== page.epoch || snapshot !== page.displayed || main !== snapshot.main)
    return {...base,issue:'waiting'}
  const pending = !sessions.manual && !base.issue && (page.navigatingAway ||
    (!main && (!slot.owned || !!slot.preparing)) ||
    (main?.context.evidence === 'network' ? !page.settled : loading))
  const issue = base.issue ?? (!pending && !main && !sessions.manual ? page.missingReason : undefined)
  return {...base,...snapshot,summaryOnly:slot.summaryOnly,issue,warning,pending,recovering:page.recovering}
}
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (sender.id !== chrome.runtime.id || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('popup.html') ||
      !message || typeof message !== 'object') return
  void ready.then(async () => {
    if (message.status === true) return status()
    if (message.consent || message.revoke === true || typeof message.enabled === 'boolean' || typeof message.manual === 'boolean') {
      await changeSettings(message)
      if (automatic()) await scan(message.id)
    }
    if (!sessions.enabled || !Number.isInteger(message.id)) return status()
    const epoch = generation
    if (message.retry === true && automatic()) {
      const tab = await chrome.tabs.get(message.id)
      if (generation===epoch && !tab.incognito && !tab.discarded && site(tab.url) && !tab.pendingUrl && tab.status !== 'loading')
        await sessions.retry(message.id)
    } else if (message.inspect === true && sessions.enabled) {
      const tab = await chrome.tabs.get(message.id)
      if (generation===epoch && !tab.incognito && !tab.discarded && site(tab.url) && !tab.pendingUrl && tab.status !== 'loading') {
        const manual = sessions.manual
        await sessions.inspect(message.id,async () => {
          const page = current(message.id)
          if (!page) return
          const epoch = page.epoch
          const origin = site(tab.url)
          if (origin.startsWith('https://')) {
            const check = prepareAccess(page,origin)
            if (await check.allowed && access.get(page) === check && current(message.id) === page && page.epoch === epoch) {
              const target = {tabId:message.id}
              page.favicon = new FaviconHold(origin,(method,args) => send(target,method,args))
              await Promise.all([page.favicon.enable(),bypassWorker(target,page,manual)])
            }
          }
          const live = await chrome.tabs.get(message.id)
          if (current(message.id) !== page || page.epoch !== epoch || live.url !== tab.url || live.pendingUrl ||
              sessions.manual !== manual || !sessions.enabled) throw Error()
          page.waitForReload(() => stillOnPrevious(message.id,page))
          await chrome.tabs.reload(message.id,{bypassCache:true})
        })
      } else return {...await details(message.id),issue:'waiting'}
    }
    const result = await details(message.id)
    return generation===epoch ? {...result,scope} : status()
  }).then(respond,() => respond({...status(),issue:'failed'}))
  return true
})
