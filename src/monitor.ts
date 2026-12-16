import type { Protocol } from 'devtools-protocol'
import { referenceChain } from './certificates.ts'
import { Page, site } from './page.ts'
import { icons, iconTitle, type Icon } from './presentation.ts'
import { Sessions } from './sessions.ts'

const send = <T extends object = object>(target: chrome.debugger.DebuggerSession, method: string, args = {}) =>
  chrome.debugger.sendCommand<object,T>(target,method,args)

const autoAttach = {autoAttach:true, waitForDebuggerOnStart:false, flatten:true,
  filter:[{type:'iframe'},{type:'worker'},{type:'shared_worker'},{exclude:true}]}
async function children(target: chrome.debugger.DebuggerSession, page: Page) {
  try { await send(target,'Target.setAutoAttach',autoAttach) }
  catch { page.snapshot.omitted = true }
}

// PNGs load asynchronously. Keep the most recent action last across rapid
// navigation, certificate updates and stopping the monitor.
const painting = new Map<number,Promise<void>>()
function setAction(tabId: number, value: Icon) {
  const previous = painting.get(tabId) ?? Promise.resolve()
  const update = previous.catch(() => {}).then(async () => {
    if (painting.get(tabId) !== update) return
    await Promise.all([
      chrome.action.setIcon({tabId,path:icons(value)}),
      chrome.action.setTitle({tabId,title:iconTitle(value)})
    ])
  })
  painting.set(tabId,update)
  return update.finally(() => {
    if (painting.get(tabId) === update) painting.delete(tabId)
  })
}

const sessions = new Sessions({
  attach: id => chrome.debugger.attach({tabId:id},'1.3'),
  detach: async id => {
    await chrome.debugger.detach({tabId:id})
    await chrome.storage.session.remove(String(id))
  },
  configure: async (tabId,page) => {
    const target = {tabId}
    await send(target,'Page.enable')
    const epoch = page.epoch
    const tree = await send<Protocol.Page.GetFrameTreeResponse>(target,'Page.getFrameTree')
    if (tree && !page.root) {
      if (epoch === page.epoch) page.commit(tree.frameTree.frame)
      else page.root = tree.frameTree.frame.id
    }
    await send(target,'Network.enable')
    await children(target,page)
    await chrome.storage.session.set({[String(tabId)]:true})
  },
  icon: setAction,
  save: enabled => chrome.storage.local.set({enabled})
})
const current = (id: number) => sessions.slots.get(id)?.page
function targetTab(tab: chrome.tabs.Tab, url = tab.pendingUrl ?? tab.url) {
  if (tab.id === undefined) return
  if (tab.incognito || tab.discarded || !site(url)) {
    void sessions.remove(tab.id)
    return
  }
  void sessions.watch(tab.id)
}

async function scan() {
  const [tabs, targets, stored] = await Promise.all([
    chrome.tabs.query({}), chrome.debugger.getTargets(), chrome.storage.session.get(null)
  ])
  const attached = new Set(targets.filter(t => t.attached).map(t => t.tabId))
  for (const t of tabs) {
    if (t.id === undefined || t.incognito) continue
    // A target can also belong to DevTools. Never detach or take over that session.
    let owned = false
    if (stored[String(t.id)] && attached.has(t.id) && !sessions.slots.has(t.id)) {
      owned = await send({tabId:t.id},'Page.getFrameTree').then(() => true,() => false)
    }
    if (sessions.enabled && !t.discarded && site(t.pendingUrl ?? t.url))
      void sessions.watch(t.id, owned)
    else {
      if (owned) await chrome.debugger.detach({tabId:t.id}).catch(() => {})
      void setAction(t.id,'neutral').catch(() => {})
    }
  }
}

let canceled = false
const ready = chrome.storage.local.get({enabled:true}).then(async s => {
  sessions.enabled = !!s.enabled && !canceled
  await scan()
})
chrome.runtime.onInstalled.addListener(details => {
  if (details.reason === 'install') void chrome.tabs.create({url:chrome.runtime.getURL('popup.html?welcome')})
  void ready.then(scan)
})
chrome.runtime.onStartup.addListener(() => void ready.then(scan))
chrome.tabs.onCreated.addListener(t => void ready.then(() => targetTab(t)))
chrome.tabs.onUpdated.addListener((id,change,t) => {
  if (change.url !== undefined || change.discarded !== undefined || change.status === 'loading')
    void ready.then(() => targetTab(t))
})
function closed(id: number) {
  void sessions.remove(id,true)
  void chrome.storage.session.remove(String(id))
}
chrome.tabs.onRemoved.addListener(closed)
chrome.tabs.onReplaced.addListener((added,removed) => {
  closed(removed)
  current(added)?.reset()
  void chrome.tabs.get(added).then(t => targetTab(t)).catch(() => {})
})
chrome.webNavigation.onBeforeNavigate.addListener(d => {
  if (d.frameId !== 0 || d.documentLifecycle !== 'active') return
  const page = current(d.tabId)
  if (!site(d.url)) {
    void sessions.remove(d.tabId)
  } else if (!page) {
    void ready.then(() => chrome.tabs.get(d.tabId)).then(t => targetTab(t,d.url)).catch(() => {})
  } else page.beforeNavigate(d.timeStamp)
})
chrome.webNavigation.onCommitted.addListener(d => {
  if (d.frameId !== 0 || d.documentLifecycle !== 'active') return
  const page = current(d.tabId)
  if (!page) return
  if (!site(d.url)) { void sessions.remove(d.tabId); return }
  page.documentId = d.documentId
  sessions.repaint(d.tabId)
})
chrome.webNavigation.onErrorOccurred.addListener(d => {
  const page = current(d.tabId)
  if (page && d.frameId === 0 && !page.snapshot.main && d.timeStamp >= page.started)
    page.snapshot.issue = 'failed'
})

const filter = {urls:['https://*/*']}
chrome.webRequest.onBeforeRequest.addListener(d => {
  const page = current(d.tabId)
  if (page && d.frameId === 0 && d.timeStamp >= page.started - 150) {
    page.web.begin(d.requestId,d.url,d.timeStamp,d.type === 'main_frame',d.documentId)
    page.scheduleExpiry()
  }
  return undefined
},filter)
let infoApi = true
try {
  chrome.webRequest.onHeadersReceived.addListener(d => {
    if (d.frameId === 0) current(d.tabId)?.web.headers(d.requestId,d.url,d.timeStamp,d.statusCode,d.securityInfo)
    return undefined
  },filter,['securityInfo','securityInfoRawDer'])
} catch { infoApi = false }

chrome.debugger.onDetach.addListener(({tabId},reason) => {
  if (tabId === undefined) return
  void chrome.storage.session.remove(String(tabId))
  if (reason === 'canceled_by_user' && !sessions.slots.has(tabId)) {
    canceled = true
    void sessions.set(false)
  } else void sessions.detached(tabId,reason)
})

chrome.debugger.onEvent.addListener((s,method,params) => {
  const page = s.tabId === undefined ? undefined : current(s.tabId)
  if (!page || !params) return
  const session = s.sessionId ?? ''
  if (session && !page.children.has(session)) return
  switch (method) {
    case 'Target.attachedToTarget': {
      const {sessionId} = params as unknown as Protocol.Target.AttachedToTargetEvent
      page.children.add(sessionId)
      const child = {tabId:s.tabId,sessionId}
      void send(child,'Network.enable').then(() => children(child,page))
        .catch(() => { page.snapshot.omitted = true })
      break
    }
    case 'Target.detachedFromTarget':
      page.children.delete(String(params.sessionId))
      break
    case 'Page.frameStartedNavigating': {
      const n = params as unknown as Protocol.Page.FrameStartedNavigatingEvent
      if (!session && n.frameId === page.root && !['sameDocument','historySameDocument'].includes(n.navigationType))
        page.start(n.loaderId,Date.now())
      break
    }
    case 'Page.frameNavigated': {
      const n = params as unknown as Protocol.Page.FrameNavigatedEvent
      if (!session) page.commit(n.frame,n.type === 'BackForwardCacheRestore')
      break
    }
    case 'Page.frameAttached':
      if (!session) page.frames.set(String(params.frameId),'')
      break
    case 'Page.frameDetached':
      page.frames.delete(String(params.frameId))
      break
    case 'Network.requestWillBeSent':
      page.request(session,params as unknown as Protocol.Network.RequestWillBeSentEvent)
      break
    case 'Network.requestServedFromCache':
      page.cached(session,String(params.requestId))
      break
    case 'Network.responseReceived':
      page.response(session,params as unknown as Protocol.Network.ResponseReceivedEvent)
      break
    case 'Network.loadingFailed':
      page.failed(session,String(params.requestId))
      break
  }
})

async function details(id: number) {
  const tab = await chrome.tabs.get(id)
  const origin = site(tab.pendingUrl ?? tab.url)
  const slot = sessions.slots.get(id)
  const base = {enabled:sessions.enabled, origin, issue:!sessions.enabled ? 'stopped' :
    !origin || tab.incognito ? 'outside' : slot?.problem ?? slot?.page.snapshot.issue}
  if (!slot || !sessions.enabled || !origin || tab.incognito) return base
  const page = slot.page
  const main = page.snapshot.main
  const epoch = page.epoch
  let reference, warning
  if (main && main.origin !== origin) return {...base,issue:'waiting'}
  if (main?.origin.startsWith('https://') && main.chain.source !== 'web') {
    const permission = await chrome.permissions.contains({origins:['https://'+new URL(origin).hostname+'/*']})
    warning = !permission ? 'noPermission' : !infoApi ? 'noApi' : main.chain.reason
    if (permission) {
      try {
        const result = await send<Protocol.Network.GetCertificateResponse>({tabId:id},'Network.getCertificate',{origin})
        if (result?.tableNames?.length) reference = referenceChain(result.tableNames)
      } catch { /* A missing optional reference never changes the verdict. */ }
    }
  }
  if (current(id) !== page || epoch !== page.epoch || main !== page.snapshot.main)
    return {enabled:sessions.enabled,issue:'waiting'}
  return {...base,...page.snapshot,issue:base.issue,warning,reference}
}
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('popup.html'))) return
  void ready.then(async () => {
    if (typeof message.enabled === 'boolean') {
      await sessions.set(message.enabled)
      if (message.enabled) await scan()
    }
    return details(message.id)
  }).then(respond,() => respond({enabled:sessions.enabled,issue:'failed'}))
  return true
})
