import {readFileSync,existsSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {iconFor,icons,language,otherTrafficWarning,PopupUpdates} from '../src/presentation.ts'
import type {Axis,Context,Status} from '../src/assessment.ts'

function messages(locale:string) {
  return JSON.parse(readFileSync(`public/_locales/${locale}/messages.json`,'utf8'))
}
test('the extension manifest and package declare the same version', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.json','utf8'))
  const pkg = JSON.parse(readFileSync('package.json','utf8'))
  assert.ok(pkg.version)
  assert.equal(manifest.version,pkg.version)
})

test('only a failed assessment in other traffic triggers a warning', () => {
  const good = {item:{overall:'green'}} as const
  const incomplete = {item:{overall:'yellow'}} as const
  const failed = {item:{overall:'red'}} as const
  assert.equal(otherTrafficWarning([]),false)
  assert.equal(otherTrafficWarning([good,incomplete]),false)
  assert.equal(otherTrafficWarning([incomplete,failed,good]),true)
})
test('popup skips identical polls, retains controls only for the same observation and discards stale replies', () => {
  const updates = new PopupUpdates()
  const data = {origin:'https://example.org',enabled:true,manual:false,main:{at:100},loading:true,rows:[]}
  const slow = updates.begin()
  const latest = updates.begin()
  assert.equal(updates.current(slow),false)
  assert.equal(updates.current(latest),true)
  assert.equal(updates.change(data),'replace')
  assert.equal(updates.change(structuredClone(data)),'unchanged')
  const more = {...data,rows:[{count:1}]}
  assert.equal(updates.change(more),'update')
  assert.equal(updates.change({...more,loading:false}),'update')
  assert.equal(updates.change({...data,main:{at:101}}),'replace')
  assert.equal(updates.change(data),'replace')
  assert.equal(updates.change({...data,manual:true}),'replace')
  updates.reset()
  assert.equal(updates.change({...data,manual:true}),'replace')
})
test('locale choice, paired content keys, substitutions and visible classifications', () => {
  assert.deepEqual(['ja','ja-JP','en','en-GB','de','fr'].map(language),['ja','ja','en','en','en','en'])
  const en = messages('en')
  const ja = messages('ja')
  assert.equal(en.appName.message,'PQC monitor')
  assert.equal(ja.appName.message,en.appName.message)
  assert.deepEqual(Object.keys(en).sort(),Object.keys(ja).sort())
  for (const [key,entry] of Object.entries<any>(en)) {
    assert.deepEqual(ja[key].placeholders,entry.placeholders)
    for (const x of [entry,ja[key]]) {
      assert.ok(x.message.length)
      assert.deepEqual([...x.message.matchAll(/\$(\w+)\$/g)].map(m=>m[1].toLowerCase()).sort(),
        Object.keys(entry.placeholders ?? {}).sort())
    }
  }
  for (const file of ['popup','monitor','certificates','chain-probe','assessment','sessions','collector','page']) {
    const source = readFileSync(`src/${file}.ts`,'utf8')
    for (const [,key] of source.matchAll(/(?:msg\(|reason: |issue = |missing\(|noChain\()'(\w+)'(?!\+)/g))
      assert.ok(en[key],key)
  }
  for (const k of ['green','yellow','red','neutral','statusPqc','statusDraft','authGreen','authYellow','authRed',
    'cellg','cellr','celly','gridTitle','brokenTitle','plainTitle','tlsDraft','tlsRfcQueue','tlsPublished',
    'estimate','lateCapture','connectionConflict','chainChanged','incompleteChain','leafMismatch',
    'mtcProof','mtcLegacy','mtcStats','mtcMalformed','mtcUnverified','mtcMatched','mtcObserved','mtcReference',
    'fingerprintMatch','attributeMatch','attributeEstimate','attributeStatus','issuerMismatch','estimatedPath','pqLeafOnly',
    'classicFingerprint','logInvalid','logMismatch','logNoPolicy','caVerified','caNotRecorded',
    'mirrorAccepted','sameOperator','mirrorOther','mirrorUnchecked','mirrorSatisfied','mirrorBypassed','privateAnchor',
    'aboutGroup','aboutHandshake','aboutChain','aboutCipher','allEstimated','inspectTimeout','mtcPolicyMet',
    'mtcPolicyUnknown','automatic','manualIdle','checking','inspected','manualHint',
    'notCaptured','inspectFresh','freshHint','missedHint','lateStart','requestOnly','unmatchedResponse',
    'restored','responseOnly','noTlsDetails','prefetch','prefetchInspect','workerNetwork','workerCache','workerFallback','workerRetry',
    'leafEstimateTitle','partialLeaf','parallelLeaf','cachedLeaf','partialPath','invalidIssuer',
    'missingNames','noCapture','readTimeout','staticRsa','staticRsaSignature','aesCbc','retryTab','retryHint','mixed',
    'lostTraffic','trafficSinceReconnect'])
    assert.ok(ja[k] && en[k])
  assert.equal(ja.yellow.message,'未確認あり')
  assert.equal(en.yellow.message,'Assessment incomplete')
})
test('four independent toolbar cells in reading order, with dedicated warnings and neutral default', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.json','utf8'))
  assert.equal(manifest.default_locale,'en')
  assert.deepEqual(manifest.icons,{...icons('neutral'),128:'icons/store-128.png'})
  assert.ok(existsSync('public/'+manifest.icons[128]))
  for (const path of Object.values(icons('neutral'))) assert.ok(existsSync('public/'+path))
  const context: Context = {evidence:'network',secure:true,verifiedPath:true,plain:false,broken:false}
  const axis = (status:Status):Axis => ({status,reason:'fixture'})
  const states = ['g','y','r'] as const
  const status = {g:'pqc',y:'unknown',r:'classical'} as const
  const cipher = {g:'strong',y:'unknown',r:'weak'} as const
  for (const a of states) for (const b of states) for (const c of states) for (const d of states) {
    const axes = {group:axis(status[a]),cipher:axis(cipher[b]),chain:axis(status[c]),handshake:axis(status[d])}
    assert.equal(iconFor({axes,context}),a+b+c+d)
  }
  const axes = {group:axis('hybrid'),handshake:axis('classical'),chain:axis('pqc'),cipher:axis('adequate')}
  assert.equal(iconFor({axes,context:{...context,verifiedPath:false}}),'ggyr')
  const estimated = {...axes,handshake:axis('pqc'),chain:{...axis('pqc'),estimated:true}}
  assert.equal(iconFor({axes:estimated,context:{...context,verifiedPath:false}}),'gggg')
  assert.equal(iconFor({axes:estimated,context:{...context,secure:false}}),'ggyg')
  assert.equal(iconFor({axes:{...axes,handshake:axis('draft'),cipher:axis('clear')},context}),'grgy')
  assert.equal(iconFor({axes,context:{...context,plain:true}}),'plain')
  assert.equal(iconFor({axes,context:{...context,broken:true}}),'broken')
  assert.equal(iconFor(),'yyyy')
  for (const evidence of ['cache','prefetch','worker','unobserved'] as const)
    assert.equal(iconFor({axes,context:{...context,evidence}}),'yyyy')
})
