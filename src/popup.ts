import type { Axis } from './assessment.ts'
import { mtcReasons, type Cert, type Chain } from './certificates.ts'
import type { Observation, Snapshot } from './page.ts'
import { canReconnect } from './retry-policy.ts'
import { authTitle, colors, iconFor, icons, language, mark, msg, otherTrafficWarning, positions, PopupUpdates, resultTitle, type Mark } from './presentation.ts'
import { maxLogBytes, mtcTarget, readMtcLog, type Report } from './netlog.ts'

const locale = language(chrome.i18n.getUILanguage())
document.documentElement.lang = locale
const main = document.querySelector('main')!
const welcome = location.search === '?welcome'
const reportTab = /^#mtc-(\d+)$/.exec(location.hash)
const date = new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'medium'})
const number = new Intl.NumberFormat(locale)
let id: number
let enabled = false
type Model = Partial<Snapshot> & { scope?:'manual'|'automatic'|null; enabled: boolean; manual:boolean; running?:boolean; pending?:boolean; loading?:boolean; recovering?:boolean; origin?: string; warning?: string; summaryOnly?:boolean; retained?:boolean }
let poll: ReturnType<typeof setTimeout> | undefined
let watchTab = false

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', style = '') {
  const node = document.createElement(tag)
  node.className = style
  node.textContent = text
  return node
}
const label = (s: string) => s[0].toUpperCase() + s.slice(1)
const status = (a: Pick<Axis,'status'>) => msg('status'+label(a.status))
const isMtc = (cert?: Cert) => cert?.mtc !== undefined && cert.mtc.format !== 'unrecognized'
function disclosure(title: string, key: string) {
  const d = el('details')
  d.dataset.panel = key
  d.append(el('summary',title))
  return d
}
function certificates(c: Chain, owner:string) {
  const title = c.estimate && !c.reason ? (c.match === 'fingerprint' ? 'estimate' : 'attributeEstimate') : c.source
  const d = disclosure(c.leafEstimate ? msg('leafEstimateTitle') : msg(title,number.format(c.certs.length)),owner+'-'+c.source)
  if (c.source === 'reference') {
    const proof = c.certs[0]?.mtc
    const evidence = proof && proof.format !== 'unrecognized' ? proof.evidence : undefined
    if (c.match) d.append(el('p',msg(c.match === 'fingerprint' ? 'fingerprintMatch' : 'attributeMatch')))
    if (c.leafEstimate) d.append(el('p',msg(c.leafEstimate),'note'))
    else if (c.estimate || c.match !== 'fingerprint')
      d.append(el('p',msg(!c.eligible ? 'referenceOnly' : !proof ? 'estimateOnly' :
        evidence ? mtcReasons[evidence] : 'mtcClassicEstimate'),'note'))
    if (c.reason && c.reason !== 'mtcMalformed') d.append(el('p',msg(c.reason)))
  } else d.append(el('p',msg(c.scope)))
  c.certs.forEach((cert,i) => {
    const group = el('div','','cert')
    group.append(el('h2',msg('certTitle',number.format(i+1),msg(cert.role))))
    for (const [title,a] of [['publicKey',cert.key],['certSignature',cert.signature]] as const) {
      if (title === 'certSignature' && cert.mtc) {
        const proof = cert.mtc
        if (proof.format === 'unrecognized') group.append(el('p',msg('mtcMalformed'),'note'))
        else {
          group.append(el('code',msg(proof.format === 'current' ? 'mtcProof' : 'mtcLegacy')),
            el('p',msg('mtcStats',number.format(proof.nodes),number.format(proof.cosignatures))))
          if (!proof.evidence) group.append(el('p',msg('mtcUnverified'),'note'))
        }
        continue
      }
      group.append(el('code',msg('algorithm',msg(title),a.name ?? '—',status(a))))
      if (a.status === 'unknown') group.append(el('p',msg(a.reason)))
    }
    if (cert.fingerprint) group.append(el('p',`SHA-256 · ${cert.fingerprint}`))
    d.append(group)
  })
  return d
}

function symbol(code: Mark) {
  const sign = el('span','','symbol '+colors[code])
  sign.setAttribute('aria-hidden','true')
  return sign
}

// Before a result exists the cells are neutral, not yellow: yellow means an
// observation was expected but its evidence is missing or provisional.
type Cells = 'result' | 'example' | 'idle' | 'checking'
function matrix(item?: Observation, cells: Cells = 'result') {
  const example = cells === 'example'
  const neutral = cells === 'idle' || cells === 'checking'
  const grid = el('div','','matrix')
  const help = el('section','','help')
  help.hidden = true
  const current = item?.context.evidence === 'network'
  for (const k of positions) {
    const code = mark(item,k)
    const tile = el('section','',example ? 'tile' : neutral ? 'tile neutral' : 'tile '+colors[code])
    const title = el('h2')
    const button = el('button',msg(k),'topic')
    button.dataset.axis = k
    button.setAttribute('aria-expanded','false')
    button.addEventListener('click',() => {
      const expanded = button.getAttribute('aria-expanded') === 'true'
      for (const b of grid.querySelectorAll('button')) b.setAttribute('aria-expanded','false')
      button.setAttribute('aria-expanded',String(!expanded))
      help.hidden = expanded
      help.replaceChildren(el('h2',msg(k)),el('p',msg('about'+label(k))))
    })
    title.append(button)
    tile.append(title)
    if (neutral) {
      const state = el('div','','line state')
      const sign = el('span','','symbol')
      sign.setAttribute('aria-hidden','true')
      state.append(sign,msg(cells === 'idle' ? 'cellNone' : 'cellChecking'))
      tile.append(state)
    } else if (!example) {
      const state = el('div','','line state')
      const axis = item?.axes[k]
      state.append(symbol(code),current && axis && code !== 'y' ? status(axis) : msg('cell'+code))
      tile.append(state)
      // The details list keeps the TLS SignatureScheme code point.
      if (current && axis?.name) tile.append(el('code',axis.name.replace(/ · 0x[0-9a-f]{4}$/,'')))
      if (current && axis?.tlsSpec) tile.append(el('p',msg('tls'+label(axis.tlsSpec))))
      if (current && k === 'chain') {
        const c = item.candidate
        if (axis?.estimated) state.append(el('span',msg('estimateLabel'),'estimate'))
        if (item.chain.certs.some(isMtc) || (c?.match === 'fingerprint' && isMtc(c.certs[0])))
          tile.append(el('code',msg('mtcMatched')))
        else if (c?.certs.some(isMtc)) tile.append(el('p',msg('mtcObserved')))
        if (c?.estimate && !c.reason && !axis?.estimated) {
          const key = c.match === 'fingerprint' ? 'estimatedStatus' : 'attributeStatus'
          tile.append(el('p',msg(key,status({status:c.estimate}))))
        }
      }
    }
    grid.append(tile)
  }
  grid.append(help)
  return grid
}

function legend() {
  const key = el('div','','legend')
  for (const code of ['g','y','r'] as const) {
    const entry = el('span','','line')
    entry.append(symbol(code),msg('cell'+code))
    key.append(entry)
  }
  return key
}

function lines(item: Observation, warning?:string, pending = false, owner = 'main') {
  const body = el('div')
  const {context, axes} = item
  if (context.plain) {
    body.append(el('p',msg('plain'),'note alert'))
    return body
  }
  const current = context.evidence === 'network'
  if (context.evidence === 'worker') {
    body.append(el('p',msg(item.chain.reason ?? 'worker'),'note'),matrix(item))
    if (item.role === 'main') body.append(el('p',msg('workerRetry'),'note compact'))
    return body
  }
  if (context.evidence === 'prefetch' && item.role === 'main' && !pending)
    body.append(el('p',msg('prefetchInspect',msg('inspectFresh')),'note'))
  else if (!current) body.append(el('p',msg(context.evidence),'note'))
  else if (item.responseOnly && !item.recovery) body.append(el('p',msg('responseOnly'),'note compact'))
  if (item.missingTls) body.append(el('p',msg('noTlsDetails'),'note compact'))
  if (current && context.broken) body.append(el('p',msg('broken'),'note alert'))
  body.append(matrix(item))
  if (current && item.role === 'main' && !item.missingTls && axes.chain.status === 'unknown') {
    const why = pending ? 'checking' : warning === 'noPermission' ? warning : item.candidate?.reason ?? axes.chain.reason
    body.append(el('p',msg('chain')+' · '+msg(why),'note compact'))
  }
  if (item.recovery) body.append(el('p',msg(item.recovery==='resource'?'resourceEstimate':'previousEstimate'),'note compact'))
  else if (axes.chain.estimated) body.append(el('p',msg(
    axes.chain.reason === 'estimatedPath' ? 'estimateCaution' : axes.chain.reason),'note compact'))
  const auth = el('div','','group line')
  auth.append(el('h2',msg('auth')),el('span',msg(authTitle(item)),'tag '+item.auth))
  body.append(auth)
  const fields = [item.protocol,item.transport,item.keyExchange,item.mac].filter(Boolean)
  if (current && fields.length) body.append(el('code',fields.join(' · ')))
  if (context.evidence !== 'prefetch' && item.protocol && ['TLS 1.0','TLS 1.1','SSL 3.0'].includes(item.protocol))
    body.append(el('p',msg('oldTls'),'note alert'))
  const reasons = disclosure(msg(current ? 'explain' : 'saved'),owner+'-reasons')
  if (!current && fields.length) reasons.append(el('code',fields.join(' · ')))
  if (item.reused) reasons.append(el('p',msg('reused')))
  for (const k of positions) {
    const a = axes[k]
    const row = el('section','','axis')
    const head = el('div','','line')
    const color = colors[mark(item,k)]
    head.append(el('h2',msg(k)),el('span',status(a),'tag '+color))
    row.append(head,el('p',msg('about'+label(k))))
    if (a.name) row.append(el('code',a.name))
    row.append(el('p',msg(a.reason)))
    if (a.tlsSpec) row.append(el('p',msg('tls'+label(a.tlsSpec))))
    reasons.append(row)
  }
  body.append(reasons)
  if (item.chain.certs.length) body.append(certificates(item.chain,owner))
  if (item.candidate?.certs.length) body.append(certificates(item.candidate,owner))
  return body
}

function siteControls(origin?:string) {
  const panel = disclosure(msg('siteChecks'),'site-access')
  const result = el('p')
  result.setAttribute('role','status')
  const current = el('p')
  panel.append(current,el('p',msg('siteInfo')))
  const pattern = origin?.startsWith('https://') ? 'https://'+new URL(origin).hostname+'/*' : undefined
  async function describe() {
    const all = await chrome.permissions.contains({origins:['https://*/*']})
    const allowed = pattern && await chrome.permissions.contains({origins:[pattern]})
    current.textContent = msg(all ? 'allGranted' : allowed ? 'grantState' : 'noGrant')
  }
  panel.addEventListener('toggle',()=>{ if (panel.open) void describe().catch(()=>{}) })
  function button(key:string, host?:string) {
    const action = el('button',msg(key))
    action.addEventListener('click',async()=>{
      action.disabled = true
      try {
        const changed = host ? await chrome.permissions.request({origins:[host]}) :
          await chrome.permissions.getAll().then(({origins})=>origins?.length ? chrome.permissions.remove({origins}) : false)
        if (host && changed && !(await chrome.runtime.sendMessage({status:true})).scope) {
          await chrome.permissions.remove({origins:[host]})
          return
        }
        await describe()
        result.textContent = msg(changed ? 'nextCheck' : 'accessDenied')
      } catch { result.textContent = msg('accessDenied') }
      finally { action.disabled = false }
    })
    panel.append(action)
  }
  if (pattern) button('allowHost',pattern)
  button('allowHttps','https://*/*')
  button('removeHttps')
  panel.append(result)
  return panel
}

// Keep the switch mounted across mode changes. Only its checked state and
// action change, so the browser can retain focus and animate the thumb.
function monitorControls({enabled,origin,manual,scope}: Model) {
  if (welcome || !enabled) return
  let row = main.querySelector<HTMLElement>('.controls')
  if (!row) {
    row = el('div','','line controls')
    const button = el('button',msg('automatic'),'automatic')
    button.setAttribute('role','switch')
    row.append(el('div','','host'),button)
  }
  const host = row.querySelector<HTMLElement>('.host')!
  host.hidden = !origin
  host.textContent = origin ?? ''
  const button = row.querySelector('button')!
  button.setAttribute('aria-checked',String(!manual))
  button.onclick = () => {
    if (scope==='manual') choose(true)
    else void refresh({manual:!manual})
  }
  return row
}

function draw(data: Model, main: DocumentFragment) {
  enabled = data.enabled
  if (welcome) {
    document.body.classList.add('welcome')
    main.append(el('h1',msg('intro')),el('p',msg(data.manual?'singleMode':'automatic'),'mode-label'),
      el('p',msg('welcomeText')),
      el('h2',msg('mapTitle')),matrix(undefined,'example'),legend(),el('p',msg('layoutTip')),
      el('p',msg('warningBar'),'note alert'),el('p',msg('welcomePrivacy')))
    if (enabled) main.append(siteControls())
    else main.append(el('p',msg('stopped')),resumeButton())
    return
  }
  const item = data.main
  const inactive = !enabled || data.issue === 'outside'
  const busy = data.running || data.pending
  // With Auto-monitor on and a result to show, the result answers why the
  // popup was opened, so the fresh inspection becomes a secondary action.
  const later: HTMLElement[] = []
  if (!inactive && !data.manual && canReconnect(data.issue)) {
    const retry = el('button',msg('retryTab'),'inspect retry')
    retry.disabled = !!data.loading
    retry.addEventListener('click',() => void refresh({retry:true}))
    main.append(retry,el('p',msg('retryHint'),'manual-hint'))
  } else if (!inactive) {
    const secondary = !data.manual && !!item
    const run = el('button',msg(busy ? 'checking' : 'inspectFresh'),secondary ? 'inspect secondary' : 'inspect')
    run.disabled = !!(busy || data.loading)
    run.addEventListener('click',() => void refresh({inspect:true}))
    const block: HTMLElement[] = [run]
    if (!busy) {
      const missed = !item && !data.loading &&
        ['waiting','lateStart','requestOnly','unmatchedResponse'].includes(data.issue ?? '')
      const hint = data.manual ? 'manualHint' : missed ? 'missedHint' : 'freshHint'
      block.push(el('p',msg(hint),'manual-hint'))
    }
    if (secondary) later.push(...block)
    else main.append(...block)
  }
  const idle = data.manual && !item && !data.running && !data.issue
  const icon = inactive || idle ? 'neutral' : iconFor(item)
  const allEstimated = icon === 'gggg' && item?.axes.chain.estimated
  const color = inactive || idle ? 'neutral' : allEstimated ? 'green' : item?.overall ?? 'yellow'
  const hero = el('div','','hero '+color)
  const img = el('img')
  img.src = icons(icon)[48]
  img.width = img.height = 48
  img.alt = ''
  const info = el('div')
  info.append(el('h1',msg(inactive ? (enabled?'outside':'stopped') : idle ? 'manualIdle' :
    busy && !item ? 'checking' : !item ? 'notCaptured' :
    allEstimated ? 'allEstimated' : resultTitle(item))))
  if (!inactive && !data.running && item)
    info.append(el('p',msg(data.manual && data.issue ? 'recheckFailed' :
      data.retained ? (canReconnect(data.issue) ? 'disconnectedResult' : 'reconnectedResult') :
      data.restored ? 'historyResult' : data.manual ? 'inspected' : 'monitoring')))
  if (item) info.append(el('p',msg('observed',date.format(item.at))))
  hero.append(img,info)
  main.append(hero)
  if (!enabled) main.append(resumeButton())
  if (inactive) return
  if (!data.running && !data.pending && ((!item && !idle) || data.issue))
    main.append(el('p',msg(data.issue ?? 'waiting'),'note'))
  if (item) main.append(lines(item,data.warning,data.pending))
  else main.append(matrix(undefined,idle ? 'idle' : busy ? 'checking' : 'result'))
  main.append(...later)
  if (enabled) main.append(siteControls(data.origin))
  if (data.restored) main.append(el('p',msg('restored'),'note compact'))
  if (!data.issue && mtcTarget(item)) {
    const link = el('a',msg('logOpen'),'log-link')
    link.href = chrome.runtime.getURL('popup.html#mtc-'+id)
    link.target = '_blank'
    link.rel = 'noopener'
    main.append(link)
  }
  if (idle) { main.append(el('p',msg('helpTip'),'note')); return }
  if (data.warning && data.warning !== item?.chain.reason && item?.axes.chain.status !== 'unknown')
    main.append(el('p',msg(data.warning),'note'))
  const rows = data.rows ?? []
  if (otherTrafficWarning(rows)) main.append(el('p',msg('mixed'),'note'))
  if (data.retained && !data.restored && !data.summaryOnly)
    main.append(el('p',msg(canReconnect(data.issue) ? 'lostTraffic' : 'trafficSinceReconnect'),'note compact'))
  if (data.omitted) main.append(el('p',msg('omitted'),'note alert'))
  const other = disclosure(msg('observations',number.format(rows.length)),'traffic')
  // Rows are appended in observation order for the lifetime of a document.
  for (const [index,{item:r,count}] of rows.entries()) {
    const key = 'row-'+index
    const row = disclosure(r.origin,key)
    row.querySelector('summary')!.append(el('p',msg('row',msg(r.role),number.format(count),msg(resultTitle(r)))))
    row.append(el('p',msg('observed',date.format(r.at))),lines(r,undefined,false,key))
    other.append(row)
  }
  const foot = el('footer')
  foot.append(el('p',msg('scope')),el('p',msg('limits')))
  main.append(data.summaryOnly ? el('p',msg('summaryOnly'),'note compact') : other,foot)
}

function resumeButton() {
  const resume = el('button',msg('resume'),'primary')
  resume.addEventListener('click',()=>void decide({enabled:true}))
  return resume
}

// Pausing, reviewing and withdrawing change the extension rather than this
// page's result, so they share the footer row instead of the header.
function tools() {
  const actions = el('div','','consent-tools')
  if (enabled) {
    const stop = el('button',msg('stop'),'power')
    stop.addEventListener('click',()=>void decide({enabled:false}))
    actions.append(stop)
  }
  const review = el('button',msg('viewChoice'),'review')
  review.addEventListener('click',()=>choose(true))
  const withdraw = el('button',msg('withdraw'),'withdraw')
  withdraw.addEventListener('click',()=>void decide({revoke:true}))
  actions.append(review,withdraw)
  return actions
}

function controlSelector(node: Element) {
  const panel = node.closest('details')?.dataset.panel
  const prefix = panel ? 'details[data-panel="'+panel+'"] ' : ''
  if (node.matches('summary')) return prefix+'summary'
  if (node.matches('.topic')) return prefix+'.topic[data-axis="'+node.getAttribute('data-axis')+'"]'
  return node.matches('.automatic,.inspect,.log-link,.power,.review,.withdraw') ? '.'+node.classList[0] : ''
}

function retainControls(next:DocumentFragment) {
  const open = new Set(Array.from(main.querySelectorAll('details[open]'),d => d.getAttribute('data-panel')))
  for (const panel of next.querySelectorAll('details')) panel.open = open.has(panel.dataset.panel!)
  for (const old of main.querySelectorAll('.topic[aria-expanded=true]'))
    next.querySelector<HTMLButtonElement>(controlSelector(old))?.click()
}

const updates = new PopupUpdates()
function render(data:Model) {
  const change = updates.change(data)
  if (change === 'unchanged') return
  const same = change === 'update'
  const next = document.createDocumentFragment()
  draw(data,next)
  next.append(tools())
  const scroll = window.scrollY
  const active = document.activeElement
  const selector = same && active && main.contains(active) ? controlSelector(active) : ''
  if (same) retainControls(next)

  // Leave unchanged sections mounted. Each matrix owns its help buttons
  // and listeners, so replace it as a unit when its observation changes.
  const controls = monitorControls(data)
  const old = Array.from(main.children).filter(item => item !== controls)
  const sections = Array.from(next.children,node => {
    const match = same ? old.find(item => item.isEqualNode(node)) : undefined
    if (!match) return node
    old.splice(old.indexOf(match),1)
    return match
  })
  if (controls) sections.unshift(controls)
  for (const item of old) item.remove()
  for (const [index,node] of sections.entries()) {
    const current = main.children.item(index)
    if (current !== node) main.insertBefore(node,current)
  }
  if (selector && !active?.isConnected)
    main.querySelector<HTMLElement>(selector)?.focus({preventScroll:true})
  if (same && window.scrollY !== scroll) window.scrollTo(0,scroll)
}

let acting = false
async function refresh(change: {manual?:boolean; inspect?:boolean; retry?:boolean} = {}) {
  if (acting) return
  const request = updates.begin()
  clearTimeout(poll)
  const action = change.manual !== undefined ?
    main.querySelector<HTMLButtonElement>('.automatic') : change.inspect || change.retry ?
    main.querySelector<HTMLButtonElement>('.inspect') : null
  acting = !!action
  action?.setAttribute('aria-busy','true')
  try {
    const model: Model = await chrome.runtime.sendMessage({id,...change})
    if (!updates.current(request)) return
    action?.removeAttribute('aria-busy')
    if (!model.scope) return choose()
    render(model)
    // An unrelated navigation also clears a completed one-time result.
    watchTab = !welcome && model.enabled
    if (model.running || model.pending || model.loading || model.recovering || (change.inspect && watchTab && !model.manual))
      poll = setTimeout(() => void refresh(),500)
  } catch {
    if (!updates.current(request)) return
    updates.reset()
    main.replaceChildren(el('p',msg('failed'),'note'),tools())
  } finally {
    action?.removeAttribute('aria-busy')
    if (updates.current(request)) acting = false
  }
}
function showReport(out: HTMLElement, result: Report) {
  out.replaceChildren()
  if ('error' in result) {
    out.append(el('p',msg(result.error),'note alert'))
    return
  }
  const met = result.caVerified && result.decision === 'mirrorSatisfied'
  out.append(el('h2',msg('logResult')),el('strong',msg(met ? 'mtcPolicyMet' : 'mtcPolicyUnknown')),
    el('p',msg(result.decision),'note'))
  const ca = el('section','','cert')
  ca.append(el('code','CA · '+result.caId),el('p',msg(result.caVerified ? 'caVerified' : 'caNotRecorded')))
  out.append(ca)
  for (const signer of result.signers) {
    const row = el('section','','cert')
    row.append(el('code',signer.id),el('p',msg(signer.status)))
    out.append(row)
  }
  out.append(el('p',msg('mtcAlgorithms')),el('p',msg('logScope'),'note'))
}

async function logPage(tabId: number) {
  document.body.classList.add('welcome')
  document.title = msg('logTitle')+' · '+msg('appName')
  main.append(el('h1',msg('logTitle')))
  const currentTarget = async () => {
    const data: Model = await chrome.runtime.sendMessage({id:tabId})
    return data.enabled && !data.issue ? mtcTarget(data.main) : undefined
  }
  const target = await currentTarget().catch(() => undefined)
  if (!target) {
    main.append(el('p',msg('logStale'),'note'))
    return
  }
  const input = el('input')
  input.type = 'file'
  input.accept = '.json,application/json'
  const label = el('label',msg('logSelect'))
  label.append(input)
  const output = el('div')
  output.setAttribute('aria-live','polite')
  main.append(el('code',target.origin),el('p',msg('observed',date.format(target.at))),
    el('p',msg('logPrivacy'),'note alert'),el('p',msg('logInstructions')),label,output)
  input.addEventListener('change',async () => {
    const file = input.files?.[0]
    if (!file) return
    if (!input.isConnected || !await currentTarget().catch(()=>undefined)) {
      output.replaceChildren(el('p',msg('logStale'),'note'))
      return
    }
    input.disabled = true
    output.replaceChildren(el('p',msg('logReading')))
    try {
      if (file.size > maxLogBytes) {
        output.replaceChildren(el('p',msg('logLarge'),'note alert'))
        return
      }
      const result = await readMtcLog(await file.text(),target)
      const live = await currentTarget().catch(() => undefined)
      if (!live || live.origin !== target.origin || live.at !== target.at ||
          live.connectionId !== target.connectionId || live.fingerprint !== target.fingerprint)
        output.replaceChildren(el('p',msg('logStale'),'note alert'))
      else showReport(output,result)
    } catch {
      showReport(output,{error:'logInvalid'})
    } finally {
      input.value = ''
      input.disabled = false
    }
  })
}

function choose(review=false) {
  updates.begin()
  clearTimeout(poll)
  updates.reset()
  acting = watchTab = false
  document.body.classList.toggle('setup',welcome)
  document.body.classList.remove('welcome')
  main.className='choice'
  const policy = el('a',msg('privacyLink'),'log-link')
  policy.href = 'https://github.com/shiromatz/pqc-monitor/blob/main/PRIVACY'+(locale==='ja'?'.ja':'')+'.md'
  policy.target = '_blank'
  policy.rel = 'noopener'
  const about=el('section','','about')
  about.append(el('h1',msg('consentTitle')),el('p',msg('consentPurpose'),'purpose'),
    el('h2',msg('consentLocal')),el('p',msg('consentData')),el('p',msg('consentStore')),
    el('p',msg('noUpload'),'private'),policy)
  const choices=el('section','','options')
  choices.append(el('p',msg('warningBar'),'note alert'))
  main.replaceChildren(about,choices)
  for (const mode of ['manual','automatic'] as const) {
    const button=el('button',msg(mode==='manual'?'consentManual':'consentAuto'),'agree-'+mode)
    button.addEventListener('click',()=>void decide({consent:mode}))
    const card = el('section','','option')
    card.append(el('h2',msg(mode==='manual'?'singleMode':'automatic')),
      el('p',msg(mode==='manual'?'scopeManual':'scopeAuto')),button)
    choices.append(card)
  }
  const deny = el('button',msg(review?'cancelChoice':'decline'),'decline')
  deny.addEventListener('click',()=>review ? void resumeView() : window.close())
  choices.append(deny)
  window.scrollTo(0,0)
}

async function decide(change:object) {
  if (acting) return
  acting = true
  clearTimeout(poll)
  updates.begin()
  try {
    const state:Model = await chrome.runtime.sendMessage(change)
    if (state.issue==='failed') throw Error()
    await start(state)
  } catch {
    main.replaceChildren(el('p',msg('decisionFailed'),'note alert'))
  } finally { acting = false }
}

async function start(state:Model) {
  clearTimeout(poll)
  updates.begin()
  updates.reset()
  main.className=''
  document.body.classList.remove('setup')
  acting = false
  if (!state.scope) return choose()
  if (welcome || !state.enabled) {
    watchTab = false
    render(state)
    return
  }
  if (reportTab) return logPage(Number(reportTab[1]))
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
  id = tab.id!
  await refresh()
}

chrome.tabs.onUpdated.addListener((tabId,change) => {
  if (watchTab && tabId === id && change.status) {
    clearTimeout(poll)
    poll = setTimeout(() => void refresh(),150)
  }
})
async function resumeView() {
  await start(await chrome.runtime.sendMessage({status:true}))
}

// A second extension page can withdraw consent while a report is open.
chrome.storage.onChanged.addListener((changes,area)=>{
  if (area!=='local') return
  if (changes.scope && !changes.scope.newValue) {
    main.replaceChildren()
    choose()
  } else if (changes.enabled?.newValue===false && !acting) {
    main.replaceChildren()
    void resumeView()
  }
})
await resumeView()
