import type { Axes, Context, Status, Verdict } from './assessment.ts'

export function otherTrafficWarning(rows: readonly { item:{ overall:Verdict } }[]) {
  return rows.some(row=>row.item.overall === 'red')
}

export function language(locale: string) {
  return /^ja(?:-|$)/i.test(locale) ? 'ja' : 'en'
}
export function msg(key: string, ...args: string[]) {
  return chrome.i18n.getMessage(key,args)
}

// Each reply is a fresh structured clone. Reuse controls across updates to
// the same observation, but never carry them over to a new page or mode.
export class PopupUpdates {
  private revision = 0
  private content = ''
  private observation = ''

  begin() { return ++this.revision }
  current(request:number) { return request === this.revision }
  reset() { this.content = this.observation = '' }

  change<T extends {origin?:string; main?:{at:number}; manual:boolean; enabled:boolean}>(data:T) {
    const content = JSON.stringify(data)
    if (this.content === content) return 'unchanged'
    const key = JSON.stringify([data.origin,data.main?.at,data.manual,data.enabled])
    const same = key === this.observation
    this.content = content
    this.observation = key
    return same ? 'update' : 'replace'
  }
}

// Row-major order: confidentiality above server authentication.
export const positions = ['group','cipher','chain','handshake'] as const
export const colors = { g:'green', y:'yellow', r:'red' } as const
export type Mark = keyof typeof colors
type Grid = `${Mark}${Mark}${Mark}${Mark}`
export type Icon = Grid | 'plain' | 'broken' | 'neutral'
type Reading = { axes: Axes; context: Context }

const marks: Record<Status,Mark> = {
  hybrid:'g', pqc:'g', adequate:'g', strong:'g',
  classical:'r', weak:'r', clear:'r', unknown:'y', draft:'y'
}

export function mark(item: Reading | undefined, key: keyof Axes): Mark {
  if (!item || item.context.evidence !== 'network') return 'y'
  const status = item.axes[key].status
  if (key === 'chain' && (!item.context.secure || item.context.broken ||
    (status === 'pqc' && !item.context.verifiedPath && !item.axes.chain.estimated))) return 'y'
  return marks[status]
}

export function iconFor(item?: Reading): Icon {
  if (item?.context.evidence === 'network') {
    if (item.context.broken) return 'broken'
    if (item.context.plain) return 'plain'
  }
  return positions.map(k => mark(item,k)).join('') as Grid
}

// A red verdict can also reflect transport security or the symmetric cipher.
// Keep the same warning priority as the toolbar, including for other traffic.
export function resultTitle(item: Reading & { overall: Verdict }) {
  if (item.overall !== 'red') return item.overall
  if (item.context.broken) return 'brokenTitle'
  if (item.context.plain) return 'plainTitle'
  if (item.axes.cipher.status === 'clear') return 'clearTitle'
  if (item.axes.cipher.status === 'weak') return 'weakTitle'
  return 'red'
}

export function authTitle(item: { auth: Verdict; context: Context }) {
  if (item.auth === 'red') return item.context.broken ? 'brokenTitle' : 'authRed'
  return item.auth === 'green' ? 'authGreen' : 'authYellow'
}

export function iconTitle(value: Icon, estimated = false) {
  if (value === 'neutral' || value === 'plain' || value === 'broken') return msg(value)
  return msg('gridTitle', ...Array.from(value, (code,i) => {
    const key = code === 'r' && positions[i] !== 'cipher' ? 'cellClassical' : 'cell'+code
    return msg(key) + (estimated && positions[i] === 'chain' ? ' · '+msg('estimateLabel') : '')
  }))
}

export const sizes = [16,32,48,128] as const
export function icons(value: Icon) {
  return Object.fromEntries(sizes.map(size => [size, `icons/${value}-${size}.png`]))
}
