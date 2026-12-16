import type { Axis, Verdict } from './assessment.ts'
import type { Chain } from './certificates.ts'
import type { Observation, Snapshot } from './page.ts'
import { language, msg } from './presentation.ts'

const locale = language(chrome.i18n.getUILanguage())
document.documentElement.lang = locale
const main = document.querySelector('main')!
const toggle = document.querySelector('button')!
const welcome = location.search === '?welcome'
const date = new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'medium'})
const number = new Intl.NumberFormat(locale)
let id: number
let enabled = true
type Model = Partial<Snapshot> & { enabled: boolean; origin?: string; reference?: Chain; warning?: string }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', style = '') {
  const node = document.createElement(tag)
  node.className = style
  node.textContent = text
  return node
}
const label = (s: string) => s[0].toUpperCase() + s.slice(1)
const status = (a: Axis) => msg('status'+label(a.status))
function disclosure(title: string) {
  const d = el('details')
  d.append(el('summary',title))
  return d
}
function certificates(c: Chain) {
  const d = disclosure(msg(c.source,number.format(c.certs.length)))
  d.append(el('p',msg(c.scope)))
  if (c.source === 'reference') d.append(el('p',msg('referenceOnly'),'note'))
  c.certs.forEach((cert,i) => {
    const group = el('div','','cert')
    group.append(el('h2',msg('certTitle',number.format(i+1),msg(cert.role))))
    for (const [title,a] of [['publicKey',cert.key],['certSignature',cert.signature]] as const) {
      group.append(el('code',msg('algorithm',msg(title),a.name ?? '—',status(a))))
      if (a.status === 'unknown') group.append(el('p',msg(a.reason)))
    }
    if (cert.fingerprint) group.append(el('p',`SHA-256 · ${cert.fingerprint}`))
    d.append(group)
  })
  return d
}

function lines(item: Observation, reference?: Chain) {
  const body = el('div')
  const {context, axes} = item
  const fields = [item.protocol,item.transport,item.keyExchange,item.mac].filter(Boolean)
  body.append(el('code',fields.join(' · ')))
  body.append(el('p',msg(context.evidence)))
  if (item.reused) body.append(el('p',msg('reused')))
  if (item.protocol && ['TLS 1.0','TLS 1.1','SSL 3.0'].includes(item.protocol))
    body.append(el('p',msg('oldTls'),'note alert'))
  if (context.plain) body.append(el('p',msg('plain'),'note alert'))
  if (context.broken) body.append(el('p',msg('broken'),'note alert'))
  if (axes.group.status === 'hybrid' && item.auth === 'red')
    body.append(el('p',msg('partialAuth'),'note alert'))
  for (const k of ['group','handshake','chain','cipher'] as const) {
    const a = axes[k]
    const row = el('section','','axis')
    const head = el('div','','line')
    const color: Verdict = ['weak','clear','classical'].includes(a.status) ? 'red'
      : ['unknown','draft'].includes(a.status) ? 'yellow' : 'green'
    head.append(el('h2',msg(k)),el('span',status(a),'tag '+color))
    row.append(head)
    if (a.name) row.append(el('code',a.name))
    row.append(el('p',msg(a.reason)))
    if (k === 'chain') {
      if (item.chain.certs.length) row.append(certificates(item.chain))
      if (reference) row.append(certificates(reference))
    }
    body.append(row)
    if (k === 'chain') {
      const auth = el('div','','group line')
      auth.append(el('h2',msg('auth')),el('span',msg('auth'+label(item.auth)),'tag '+item.auth))
      body.append(auth)
    }
  }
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
      el('p',msg('warningBar'),'note alert'),el('p',msg('welcomePrivacy')))
    if (!enabled) main.append(el('p',msg('stopped')))
    return
  }
  if (data.origin) main.append(el('div',data.origin,'host'))
  const item = data.main
  const inactive = !enabled || data.issue === 'outside'
  const color = inactive ? 'neutral' : item?.overall ?? 'yellow'
  const hero = el('div','','hero '+color)
  const img = el('img')
  img.src = `icons/${color}-48.png`
  img.width = img.height = 38
  img.alt = ''
  const info = el('div')
  info.append(el('h1',msg(inactive ? (enabled?'outside':'stopped') : color)))
  if (!inactive) info.append(el('p',msg('monitoring')))
  if (item) info.append(el('p',msg('observed',date.format(item.at))))
  hero.append(img,info)
  main.append(hero)
  if (inactive) return
  if (!item || data.issue) main.append(el('p',msg(data.issue ?? 'waiting'),'note'))
  if (data.warning && data.warning !== item?.chain.reason) main.append(el('p',msg(data.warning),'note'))
  const rows = data.rows ?? []
  if (rows.some(r=>r.item.overall !== 'green')) main.append(el('p',msg('mixed'),'note'))
  if (item) main.append(lines(item,data.reference))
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

async function refresh(change?: boolean) {
  toggle.disabled = true
  try {
    const model: Model = await chrome.runtime.sendMessage({id,enabled:change})
    render(model)
  } catch { main.replaceChildren(el('p',msg('failed'),'note')) }
}
toggle.addEventListener('click',() => void refresh(!enabled))
const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
id = tab.id!
await refresh()
