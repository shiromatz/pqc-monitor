import type { Axis } from './assessment.ts'
import type { Cert, Chain } from './certificates.ts'
import type { Observation, Snapshot } from './page.ts'
import { colors, iconFor, icons, language, mark, msg, positions, type Mark } from './presentation.ts'
import { maxLogBytes, mtcTarget, readMtcLog, type Report } from './netlog.ts'

const locale = language(chrome.i18n.getUILanguage())
document.documentElement.lang = locale
const main = document.querySelector('main')!
const toggle = document.querySelector('button')!
const welcome = location.search === '?welcome'
const reportTab = /^#mtc-(\d+)$/.exec(location.hash)
const date = new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'medium'})
const number = new Intl.NumberFormat(locale)
let id: number
let enabled = true
type Model = Partial<Snapshot> & { enabled: boolean; manual:boolean; running?:boolean; pending?:boolean; loading?:boolean; origin?: string; warning?: string }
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
function disclosure(title: string) {
  const d = el('details')
  d.append(el('summary',title))
  return d
}
function certificates(c: Chain) {
  const title = c.estimate && !c.reason ? (c.match === 'fingerprint' ? 'estimate' : 'attributeEstimate') : c.source
  const d = disclosure(c.leafEstimate ? msg('leafEstimateTitle') : msg(title,number.format(c.certs.length)))
  if (c.source === 'reference') {
    if (c.match) d.append(el('p',msg(c.match === 'fingerprint' ? 'fingerprintMatch' : 'attributeMatch')))
    if (c.leafEstimate) d.append(el('p',msg(c.leafEstimate),'note'))
    else if (c.estimate || c.match !== 'fingerprint')
      d.append(el('p',msg(c.eligible ? (c.certs[0]?.mtc ? 'mtcClassicEstimate' : 'estimateOnly') : 'referenceOnly'),'note'))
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
            el('p',msg('mtcStats',number.format(proof.nodes),number.format(proof.cosignatures))),
            el('p',msg('mtcUnverified'),'note'))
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

function matrix(item?: Observation, example = false) {
  const grid = el('div','','matrix')
  const help = el('section','','help')
  help.hidden = true
  const current = item?.context.evidence === 'network'
  for (const k of positions) {
    const code = mark(item,k)
    const tile = el('section','',example ? 'tile' : 'tile '+colors[code])
    const title = el('h2')
    const button = el('button',msg(k),'topic')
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
    if (!example) {
      const state = el('div','','line state')
      const axis = item?.axes[k]
      state.append(symbol(code),current && axis && code !== 'y' ? status(axis) : msg('cell'+code))
      tile.append(state)
      if (current && axis?.name) tile.append(el('code',axis.name))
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

function lines(item: Observation, warning?:string, pending = false) {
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
  if (!current) body.append(el('p',msg(context.evidence),'note'))
  else if (item.responseOnly) body.append(el('p',msg('responseOnly'),'note compact'))
  if (item.missingTls) body.append(el('p',msg('noTlsDetails'),'note compact'))
  if (current && context.broken) body.append(el('p',msg('broken'),'note alert'))
  body.append(matrix(item))
  if (current && item.role === 'main' && !item.missingTls && axes.chain.status === 'unknown') {
    const why = pending ? 'checking' : warning === 'noPermission' ? warning : item.candidate?.reason ?? axes.chain.reason
    body.append(el('p',msg('chain')+' · '+msg(why),'note compact'))
  }
  if (axes.chain.estimated) body.append(el('p',msg(item.candidate?.leafEstimate ??
    (axes.chain.reason === 'mtcClassicEstimate' ? 'mtcClassicEstimate' : 'estimateCaution')),'note compact'))
  const auth = el('div','','group line')
  auth.append(el('h2',msg('auth')),el('span',msg('auth'+label(item.auth)),'tag '+item.auth))
  body.append(auth)
  const fields = [item.protocol,item.transport,item.keyExchange,item.mac].filter(Boolean)
  if (current && fields.length) body.append(el('code',fields.join(' · ')))
  if (item.protocol && ['TLS 1.0','TLS 1.1','SSL 3.0'].includes(item.protocol))
    body.append(el('p',msg('oldTls'),'note alert'))
  if (axes.group.status === 'hybrid' && item.auth === 'red' && !context.broken)
    body.append(el('p',msg('partialAuth'),'note alert'))
  const reasons = disclosure(msg(current ? 'explain' : 'saved'))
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
  if (item.chain.certs.length) body.append(certificates(item.chain))
  if (item.candidate?.certs.length) body.append(certificates(item.candidate))
  return body
}

function render(data: Model) {
  enabled = data.enabled
  toggle.textContent = msg(enabled ? 'stop' : 'resume')
  toggle.disabled = false
  main.replaceChildren()
  if (welcome) {
    document.body.classList.add('welcome')
    main.append(el('h1',msg('intro')), el('p',msg('welcomeText')),
      el('h2',msg('mapTitle')),matrix(undefined,true),legend(),el('p',msg('layoutTip')),
      el('p',msg('warningBar'),'note alert'),el('p',msg('welcomePrivacy')))
    if (!enabled) main.append(el('p',msg('stopped')))
    return
  }
  const controls = el('div','','line controls')
  if (data.origin) controls.append(el('div',data.origin,'host'))
  if (enabled) {
    const automatic = el('button',msg('automatic'),'automatic')
    automatic.setAttribute('role','switch')
    automatic.setAttribute('aria-checked',String(!data.manual))
    automatic.addEventListener('click',() => void refresh({manual:!data.manual}))
    controls.append(automatic)
  }
  if (controls.childElementCount) main.append(controls)
  const item = data.main
  const inactive = !enabled || data.issue === 'outside'
  const busy = data.running || data.pending
  if (!inactive && (data.manual || data.issue !== 'conflict')) {
    const run = el('button',msg(busy ? 'checking' : 'inspectFresh'),'inspect')
    run.disabled = !!(busy || data.loading)
    run.addEventListener('click',() => void refresh({inspect:true}))
    main.append(run)
    if (!busy) main.append(el('p',msg(data.manual ? 'manualHint' : 'freshHint'),'manual-hint'))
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
  const title = icon === 'plain' || icon === 'broken' ? icon+'Title' : color
  info.append(el('h1',msg(inactive ? (enabled?'outside':'stopped') : idle ? 'manualIdle' :
    busy && !item ? 'checking' : !item ? 'notCaptured' :
    allEstimated ? 'allEstimated' : title)))
  if (!inactive && !data.running && item)
    info.append(el('p',msg(data.manual ? 'inspected' : 'monitoring')))
  if (item) info.append(el('p',msg('observed',date.format(item.at))))
  hero.append(img,info)
  main.append(hero)
  if (inactive) return
  if (!data.running && !data.pending && ((!item && !idle) || data.issue))
    main.append(el('p',msg(data.issue ?? 'waiting'),'note'))
  if (item) main.append(lines(item,data.warning,data.pending))
  else main.append(matrix())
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
  if (rows.some(r=>r.item.overall !== 'green')) main.append(el('p',msg('mixed'),'note'))
  if (data.omitted) main.append(el('p',msg('omitted'),'note alert'))
  const other = disclosure(msg('observations',number.format(rows.length)))
  for (const {item:r,count} of rows) {
    const row = disclosure(r.origin)
    row.querySelector('summary')!.append(el('p',msg('row',msg(r.role),number.format(count),msg(r.overall))))
    row.append(el('p',msg('observed',date.format(r.at))),lines(r))
    other.append(row)
  }
  const foot = el('footer')
  foot.append(el('p',msg('scope')),el('p',msg('limits')))
  main.append(other,foot)
}

async function refresh(change: {enabled?:boolean; manual?:boolean; inspect?:boolean} = {}) {
  clearTimeout(poll)
  watchTab = false
  for (const b of document.querySelectorAll('button')) b.disabled = true
  try {
    const model: Model = await chrome.runtime.sendMessage({id,...change})
    render(model)
    watchTab = !welcome && model.enabled && !model.manual
    if (model.running || model.pending || model.loading || (change.inspect && watchTab))
      poll = setTimeout(() => void refresh(),500)
  } catch {
    toggle.disabled = false
    main.replaceChildren(el('p',msg('failed'),'note'))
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
  toggle.hidden = true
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

if (reportTab) await logPage(Number(reportTab[1]))
else {
  toggle.addEventListener('click',() => void refresh({enabled:!enabled}))
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
  id = tab.id!
  chrome.tabs.onUpdated.addListener((tabId,change) => {
    if (watchTab && tabId === id && change.status) {
      clearTimeout(poll)
      poll = setTimeout(() => void refresh(),150)
    }
  })
  await refresh()
}
