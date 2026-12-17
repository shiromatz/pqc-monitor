import assert from 'node:assert/strict'
import test from 'node:test'
import { afterDetach, attachFailure, planRetry, resetRetries, retryOnCommit } from '../src/retry-policy.ts'

test('the rolling window opens exactly at the deadline without changing the input',()=>{
  const tab = {documentId:'a',attempts:[1000,2000,3000]}
  const {state,problem,externalPending} = afterDetach(tab,{},'target_closed',true,false,5000)
  assert.equal(problem,'retryLimited')
  assert.equal(externalPending,false)
  assert.equal(state.due,61000)
  assert.equal(planRetry(state,{},problem,'alarm',false,60999),undefined)
  const resumed = planRetry(state,{},problem,'alarm',true,61000)!
  assert.deepEqual(resumed.state.attempts,[2000,3000,61000])
  assert.equal(resumed.state.due,undefined)
  assert.equal(resumed.state.resumed,61000)
  assert.equal(resumed.progress.early,'trying')
  assert.equal(afterDetach(resumed.state,{},'target_closed',true,false,61001).state.due,undefined)
  assert.deepEqual(tab,{documentId:'a',attempts:[1000,2000,3000]})
  assert.deepEqual(state.attempts,tab.attempts)
  assert.equal(state.due,61000)
})

test('one navigation exception preserves the timed budget until a manual retry succeeds',()=>{
  const tab = {documentId:'a',attempts:[1000,2000,3000],due:61000,history:'private'}
  const first = planRetry(tab,{},'retryLimited','limited',false,5000)!
  assert.equal(first.claim,'limited')
  assert.equal('history' in first.state,false)
  assert.equal('navigationUsed' in tab,false)
  assert.deepEqual(first.state.attempts,tab.attempts)
  assert.equal(planRetry(first.state,{},'retryLimited','limited',false,5100),undefined)
  const manual = planRetry(first.state,{},'retryLimited','manual',false,5200)!
  assert.equal(manual.claim,'renew')
  assert.equal(attachFailure(manual.state,manual.progress,false),'retryLimited')
  assert.equal(manual.state.due,61000)
  const renewed = resetRetries(manual.state.documentId)
  assert.equal(renewed.documentId,'a')
  assert.equal(renewed.navigationUsed,undefined)
  assert.equal(renewed.due,undefined)
  assert.deepEqual(renewed.attempts,[])
})

test('a second detach permits commit recovery while conflicts stay manual',()=>{
  const tab = {documentId:'a',attempts:[1000]}
  const {problem} = afterDetach(tab,{reconnected:true},'target_closed',false,false,1020)
  assert.equal(problem,'reconnectFailed')
  const onCommit = retryOnCommit(problem,{},false)
  assert.equal(onCommit,true)
  assert.equal(planRetry(tab,{onCommit},problem,'early',false,1100),undefined)
  assert.equal(planRetry(tab,{onCommit},problem,'navigation',false,1100)?.claim,'recovery')
  assert.equal(planRetry(tab,{onCommit},'conflict','navigation',false,1100),undefined)
  assert.ok(planRetry(tab,{},'conflict','manual',false,1100))
})
