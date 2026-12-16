import {readFileSync,existsSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {icons,language} from '../src/presentation.ts'

function messages(locale:string) {
  return JSON.parse(readFileSync(`public/_locales/${locale}/messages.json`,'utf8'))
}
test('locale choice, paired content keys, substitutions and visible classifications', () => {
  assert.deepEqual(['ja','ja-JP','en','en-GB','de','fr'].map(language),['ja','ja','en','en','en','en'])
  const en = messages('en')
  const ja = messages('ja')
  assert.deepEqual(Object.keys(en).sort(),Object.keys(ja).sort())
  for (const [key,entry] of Object.entries<any>(en)) {
    assert.deepEqual(ja[key].placeholders,entry.placeholders)
    for (const x of [entry,ja[key]]) {
      assert.ok(x.message.length)
      assert.deepEqual([...x.message.matchAll(/\$(\w+)\$/g)].map(m=>m[1].toLowerCase()).sort(),
        Object.keys(entry.placeholders ?? {}).sort())
    }
  }
  for (const file of ['popup','monitor','certificates','assessment','sessions','collector','page']) {
    const source = readFileSync(`src/${file}.ts`,'utf8')
    for (const [,key] of source.matchAll(/(?:msg\(|reason: |issue = |missing\(|noChain\()'(\w+)'(?!\+)/g))
      assert.ok(en[key],key)
  }
  for (const k of ['green','yellow','red','neutral','statusPqc','statusDraft','authGreen','authYellow','authRed'])
    assert.ok(ja[k] && en[k])
  assert.equal(ja.yellow.message,'未確認あり')
  assert.equal(en.yellow.message,'Assessment incomplete')
})
test('icons exist for each scale and verdict, default is neutral with no badge', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.json','utf8'))
  assert.equal(manifest.default_locale,'en')
  assert.deepEqual(manifest.icons,icons('neutral'))
  for (const key of ['green','red','yellow','neutral'] as const) {
    for (const path of Object.values(icons(key))) assert.ok(existsSync('public/'+path))
  }
})
