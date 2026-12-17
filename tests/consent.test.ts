import test from 'node:test'
import assert from 'node:assert/strict'
import { preferences, consentVersion } from '../src/consent.ts'

test('only a valid, current decision authorizes the saved monitoring mode',()=>{
  const old = {enabled:true,manual:false}
  const saved = {...old,consentVersion,scope:'automatic'}
  for (const invalid of [{},old,{...saved,scope:'manual'},{...saved,scope:true},
    {...saved,enabled:'yes'},{...saved,manual:undefined},{...saved,consentVersion:0}])
    assert.equal(preferences(invalid),undefined)
  assert.equal(preferences(saved)?.enabled,true)
  assert.equal(preferences({...saved,manual:true,scope:'manual'})?.manual,true)
  assert.equal(preferences({...saved,enabled:false})?.enabled,false)
})
