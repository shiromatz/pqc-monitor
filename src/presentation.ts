import type { Verdict } from './assessment.ts'
export function language(locale: string) {
  return /^ja(?:-|$)/i.test(locale) ? 'ja' : 'en'
}
export function icons(value: Verdict | 'neutral') {
  return Object.fromEntries([16,32,48,128].map(size => [size, `icons/${value}-${size}.png`]))
}
export function msg(key: string, ...args: string[]) {
  return chrome.i18n.getMessage(key,args)
}
