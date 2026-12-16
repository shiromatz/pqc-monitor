import type { Axes, Context, Status } from './assessment.ts'

export function language(locale: string) {
  return /^ja(?:-|$)/i.test(locale) ? 'ja' : 'en'
}
export function msg(key: string, ...args: string[]) {
  return chrome.i18n.getMessage(key,args)
}

// Row-major order: confidentiality above server authentication.
export const positions = ['group','cipher','chain','handshake'] as const
export const colors = { g:'green', y:'yellow', r:'red' } as const
export type Mark = keyof typeof colors
export type Grid = `${Mark}${Mark}${Mark}${Mark}`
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

export function iconTitle(value: Icon, estimated = false) {
  if (value === 'neutral' || value === 'plain' || value === 'broken') return msg(value)
  return msg('gridTitle', ...Array.from(value, (code,i) =>
    msg('cell'+code) + (estimated && positions[i] === 'chain' ? ' · '+msg('estimateLabel') : '')))
}

export const sizes = [16,32,48,128] as const
export function icons(value: Icon) {
  return Object.fromEntries(sizes.map(size => [size, `icons/${value}-${size}.png`]))
}
