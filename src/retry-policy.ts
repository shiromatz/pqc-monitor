// Only RetryState is persisted. RetryProgress belongs to one debugger slot.
export type ConnectionProblem = 'disconnected' | 'retryLimited' | 'reconnectFailed' | 'conflict'
export type RetryTrigger = 'manual' | 'navigation' | 'external' | 'early' | 'limited' | 'alarm'
export interface RetryState {
  documentId?: string
  attempts: number[]
  due?: number
  resumed?: number
  navigationUsed?: boolean
}
export interface RetryProgress {
  onCommit?: boolean
  early?: 'trying' | 'committed' | 'waiting' | 'aborted' | 'attached'
  limited?: boolean
  externalPending?: boolean
  reconnected?: boolean
  committedWhileAttaching?: string
  recoveryPending?: boolean
}

const maxImmediate = 3
const minute = 60_000

export function canReconnect(issue:unknown):issue is ConnectionProblem {
  return issue === 'disconnected' || issue === 'retryLimited' || issue === 'reconnectFailed' || issue === 'conflict'
}
export function retriesOnNavigation(issue:unknown) {
  return canReconnect(issue) && issue!=='conflict'
}
export function retryOnCommit(problem:ConnectionProblem, progress:RetryProgress, navigating:boolean) {
  return problem==='reconnectFailed' ||
    (retriesOnNavigation(problem) && (navigating || !!progress.externalPending || !!progress.early))
}

// Project the fields explicitly. The caller may also hold a document history.
export function retryState({documentId,attempts,resumed,due,navigationUsed}:RetryState):RetryState {
  return {documentId,attempts:[...attempts],resumed,due,navigationUsed}
}
export function resetRetries(documentId?:string) {
  return retryState({documentId,attempts:[]})
}
function recent(tab:RetryState, now:number) {
  const state = retryState(tab)
  state.attempts = state.attempts.filter(at=>at > now-minute)
  if (!state.attempts.length) state.resumed = undefined
  return state
}

export function afterDetach(tab:RetryState, progress:RetryProgress, reason:string,
    external:boolean, navigating:boolean, now:number) {
  const state = external ? recent(tab,now) : retryState(tab)
  const externalPending = external && state.attempts.length < maxImmediate
  if (external && !externalPending && !state.resumed && state.documentId)
    state.due = state.attempts[0]+minute
  const problem:ConnectionProblem = reason !== 'target_closed' ? 'conflict' :
    external && !externalPending ? 'retryLimited' :
    progress.reconnected && !progress.early && !external && !navigating ? 'reconnectFailed' : 'disconnected'
  return {state,externalPending,problem}
}

interface RetryPlan {
  state: RetryState
  progress: RetryProgress
  // Keep the previous alarm or claim the document before attempting to attach.
  claim?: 'limited' | 'renew' | 'recovery'
}

// No clock reads, writes or attachment here. Sessions applies the reservation
// synchronously so concurrent signals cannot consume the same opportunity.
export function planRetry(tab:RetryState, progress:RetryProgress, problem:ConnectionProblem,
    trigger:RetryTrigger, pending:boolean, now:number):RetryPlan|undefined {
  let claim:RetryPlan['claim']
  let state:RetryState
  switch (trigger) {
    case 'manual':
      state = retryState(tab)
      if (tab.navigationUsed) claim = 'renew'
      break
    case 'navigation':
      if (!progress.onCommit || !retriesOnNavigation(problem)) return
      state = retryState(tab)
      if (problem==='reconnectFailed') claim = 'recovery'
      break
    case 'limited':
      if (problem!=='retryLimited' || progress.early || !tab.documentId || tab.navigationUsed) return
      // This exception neither spends a timed retry nor moves its deadline.
      state = retryState(tab)
      state.navigationUsed = true
      claim = 'limited'
      break
    case 'external':
    case 'alarm':
    case 'early':
      if (trigger==='external' && (!progress.externalPending || problem!=='disconnected')) return
      if (trigger==='alarm' && (problem!=='retryLimited' || !tab.due || now<tab.due)) return
      if (trigger==='early' && (progress.early || problem!=='disconnected')) return
      state = recent(tab,now)
      if (state.attempts.length>=maxImmediate) return
      state.attempts.push(now)
      if (trigger==='alarm') state.resumed = now
      state.due = undefined
      break
  }
  return {state,claim,progress:{
    early: trigger==='early' || trigger==='limited' || pending ? 'trying' : undefined,
    limited: claim==='limited' || (claim==='renew' && problem==='retryLimited'),
    recoveryPending: claim==='recovery',
    reconnected: trigger==='navigation' || trigger==='alarm' || (trigger==='external' && !pending)
  }}
}

export function attachFailure(tab:RetryState, progress:RetryProgress, reconnecting:boolean):ConnectionProblem {
  if (progress.limited && tab.navigationUsed) return 'retryLimited'
  return progress.early ? 'disconnected' : reconnecting ? 'reconnectFailed' : 'conflict'
}
