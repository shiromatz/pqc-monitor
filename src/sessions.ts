import { Page, type Observation } from './page.ts'
import type { RecentEstimate } from './chain-probe.ts'
import { canReconnect, iconFor, type ConnectionProblem, type Icon } from './presentation.ts'
import { DocumentHistory, fromSummary, summarize, type Summary } from './summary.ts'

export interface Driver {
  securityInfo?: boolean
  attach(id: number): Promise<void>
  detach(id: number): Promise<void>
  startNetwork?(id:number):Promise<unknown>
  configure(id: number, page: Page, network?:Promise<unknown>): Promise<void>
  saveAttached?(id:number, attached:boolean):Promise<void>
  icon(id: number, value: Icon, estimated?: boolean, label?:string): Promise<void>
  save(enabled: boolean, manual: boolean): Promise<void>
  saveSummary?(id:number, summary?:Summary): Promise<void>
  saveHistory?(id:number, history:Summary[]): Promise<void>
  saveProblem?(id:number, problem?:ConnectionProblem, retry?:RetryState): Promise<void>
  saveRetry?(id:number, retry?:RetryState): Promise<void>
  activeDocument?(id:number):Promise<string | undefined>
}
type Retained = {documentId:string; main:Observation; historical?:boolean}
const maxImmediate = 3
const minute = 60_000
export type RetryState = {documentId?:string; attempts:number[]; due?:number; resumed?:number; navigationUsed?:boolean}
type TabState = RetryState & {history:DocumentHistory}
function retryState({documentId,attempts,resumed,due,navigationUsed}:TabState):RetryState {
  return {documentId,attempts:[...attempts],resumed,due,navigationUsed}
}
const newTab = (history = new DocumentHistory()):TabState => ({attempts:[],history})
function resetRetries(tab:TabState) {
  tab.attempts = []
  tab.resumed = tab.due = undefined
  tab.navigationUsed = undefined
}
function available(tab:TabState) {
  const now = Date.now()
  tab.attempts = tab.attempts.filter(at=>at > now-minute)
  if (tab.resumed && !tab.attempts.length) tab.resumed = undefined
  return tab.attempts.length < maxImmediate
}
const retriesOnNavigation = (issue?:string) =>
  issue === 'disconnected' || issue === 'retryLimited' || issue === 'reconnectFailed'
type WatchOptions = {created?:boolean; recover?:boolean; once?:boolean; background?:boolean; reconnected?:boolean; retained?:Retained; tab?:TabState; retry?:RetryState}
interface Slot {
  tab: TabState
  page: Page
  owned: boolean
  detached?: boolean
  committedWhileAttaching?: string
  recoveryPending?: boolean
  beforeAttach?: Array<() => void>
  preparing?: Promise<void>
  cancelSetup?: () => void
  cancelQueue?: () => void
  problem?: string
  icon?: Icon
  estimated?: boolean
  label?: string
  retained?: Retained
  priorFrame?: {root:string; loader:string; documentId:string; pendingLoader?:string; estimate?:RecentEstimate}
  priorCheck?: Retained
  recovering?: Promise<void>
  once?: 'running' | 'finished'
  leavingCheck?: boolean
  summaryOnly?: boolean
  retryOnCommit?: boolean
  early?: 'trying'|'committed'|'waiting'|'aborted'|'attached'
  limitedAttempt?: boolean
  deferredExternal?: boolean
  reconnected?: boolean
  deadline?: ReturnType<typeof setTimeout>
}

export class Sessions {
  enabled = false
  manual = false
  slots = new Map<number, Slot>()
  private histories = new Map<number,DocumentHistory>()
  private work = new Map<number,Promise<void>>()
  private waiting: (() => void)[] = []
  private background: (() => void)[] = []
  private active = 0
  private driver: Driver
  private saving = Promise.resolve()

  constructor(driver: Driver) { this.driver = driver }

  history(id:number, saved?:Summary[]) {
    let history = this.histories.get(id)
    if (!history) {
      const save = this.driver.saveHistory
      history = new DocumentHistory(saved, entries=>{
        if (save && this.histories.get(id)===history) void this.serial(id,()=>save(id,entries))
      })
      this.histories.set(id,history)
    }
    return history
  }

  private forgetHistory(id:number) {
    const save = this.driver.saveHistory
    if (this.histories.delete(id) && save) return this.serial(id,()=>save(id,[]))
    return Promise.resolve()
  }

  close(id:number) {
    void this.remove(id,true)
    void this.forgetHistory(id)
  }

  // An ineligible page owns no debugger. Keep only this tab's bounded history.
  suspend(id:number) {
    const slot = this.slots.get(id)
    if (slot && !slot.once) {
      const {documentId,snapshot,settled} = slot.page.displayedDocument
      if (documentId && settled && snapshot.main) slot.tab.history.remember(documentId,snapshot.main)
      else if (slot.retained) slot.tab.history.remember(slot.retained.documentId,slot.retained.main)
    }
    return this.remove(id)
  }

  private serial(id: number, task: () => Promise<void>) {
    const next = (this.work.get(id) ?? Promise.resolve()).then(task).catch(() => {})
    this.work.set(id,next)
    return next.finally(() => {
      if (next === this.work.get(id)) this.work.delete(id)
    })
  }

  private async paint(id: number, slot: Slot) {
    if (this.slots.get(id) !== slot) return
    const main = slot.page.displayed.main ?? slot.retained?.main
    const label = slot.once && slot.problem && main ? 'recheckFailed' :
      slot.retained?.historical ? 'historyResult' :
      slot.retained ? slot.problem ? 'disconnectedResult' : 'reconnectedResult' :
      slot.page.displayed.restored ? 'historyResult' : undefined
    const icon = !main && slot.once === 'finished' && !slot.problem ? 'neutral' : iconFor(main)
    const estimated = !!main?.axes.chain.estimated
    if (slot.icon === icon && slot.estimated === estimated && slot.label === label) return
    slot.label = label
    slot.icon = icon
    slot.estimated = estimated
    await this.driver.icon(id,icon,estimated,label).catch(() => { slot.icon = undefined })
  }

  repaint(id: number) {
    const slot = this.slots.get(id)
    if (!slot) return
    // Chrome clears per-tab action overrides when a new document commits.
    slot.icon = undefined
    void this.paint(id,slot)
  }

  restore(id:number, origin:string, documentId:string, saved:Summary) {
    if (!this.enabled || !origin || saved.documentId !== documentId) return false
    const existing = this.slots.get(id)
    if (!this.manual && existing?.problem) {
      existing.tab.documentId = documentId
      existing.retained = {documentId,main:fromSummary(saved,origin)}
      void this.paint(id,existing)
      return true
    }
    if (!this.manual || existing) return false
    const page = new Page(() => {})
    page.documentId = documentId
    page.snapshot.main = fromSummary(saved,origin)
    const slot:Slot = {tab:newTab(),page,owned:false,once:'finished',summaryOnly:true}
    this.slots.set(id,slot)
    void this.paint(id,slot)
    return true
  }

  private remember(id:number, slot:Slot) {
    const {documentId,snapshot} = slot.page
    const save = this.driver.saveSummary
    if (!documentId || !snapshot.main || !save) return
    const summary = summarize(documentId,snapshot.main)
    void this.serial(id,() => save(id,summary))
  }

  // When the last debugger disconnects Chrome can stop the worker. Opening
  // the popup afterwards must not count as a navigation or retry an error.
  restoreProblem(id:number, problem:ConnectionProblem, retry?:RetryState) {
    if (!this.enabled || this.manual || this.slots.has(id)) return
    const tab = newTab(this.history(id))
    if (retry) Object.assign(tab,retry)
    const slot:Slot = {tab,page:new Page(()=>{}),owned:false,problem,retryOnCommit:retriesOnNavigation(problem)}
    this.slots.set(id,slot)
    void this.paint(id,slot)
  }

  beforeNavigate(id:number, time:number) {
    const slot = this.slots.get(id)
    if (!slot) return
    if (slot.once === 'finished') {
      slot.leavingCheck = true
      return
    }
    if (retriesOnNavigation(slot.problem)) {
      slot.retryOnCommit = true
      if (slot.problem === 'disconnected' && !slot.early) void this.retry(id,'early')
      if (slot.problem === 'retryLimited' && !slot.early) void this.retry(id,'limited')
    }
    else if (!slot.problem) slot.page.beforeNavigate(time)
  }

  aborted(id:number) {
    const slot = this.slots.get(id)
    if (slot?.early === 'trying') slot.early = 'aborted'
    if (slot?.early === 'waiting' || slot?.early === 'attached') slot.early = undefined
  }

  private newDocument(id:number, slot:Slot, documentId:string) {
    const save = this.driver.saveRetry
    if (save && (slot.tab.navigationUsed || slot.tab.due)) void this.serial(id,()=>save(id))
    slot.tab.documentId = documentId
    resetRetries(slot.tab)
  }

  // Chrome can replace a tab with an error document and clear its action
  // overrides without sending webNavigation.onCommitted.
  errorDocument(id:number, documentId:string) {
    const slot = this.slots.get(id)
    if (!slot || slot.retained?.documentId === documentId) return
    if (slot.once === 'finished' && slot.leavingCheck) {
      if (slot.page.documentId!==documentId && slot.tab.documentId!==documentId) void this.remove(id)
      return
    }
    if (slot.tab.documentId !== documentId) {
      this.newDocument(id,slot,documentId)
      slot.deferredExternal = false
      slot.reconnected = false
      if (slot.retained) slot.tab.history.remember(slot.retained.documentId,slot.retained.main)
      slot.retained = undefined
      slot.priorCheck = undefined
      const clear = this.driver.saveSummary
      if (clear) void this.serial(id,() => clear(id))
      slot.page.errorDocument(documentId)
      if (slot.once) slot.problem = 'failed'
    }
    this.repaint(id)
  }

  // The CDP result and webNavigation commit may arrive in either order.
  committed(id:number, documentId:string, origin = '') {
    const slot = this.slots.get(id)
    if (!slot) return
    if (slot.once==='finished' && slot.leavingCheck) {
      if (slot.page.documentId!==documentId) void this.remove(id)
      return
    }
    const changed = slot.tab.documentId !== documentId
    // Chrome can restore a document while CDP is unavailable. The active
    // top-level commit supplies its identity even before the next attach.
    const historical = changed && origin && !slot.once &&
      (slot.problem || slot.early || slot.reconnected || !slot.tab.documentId) ?
      slot.tab.history.take(documentId) : undefined
    if (changed) {
      this.newDocument(id,slot,documentId)
      if (!slot.owned && !slot.problem && !slot.once) slot.committedWhileAttaching = documentId
      if (slot.early === 'trying') slot.early = 'committed'
      else if (slot.early === 'attached') slot.early = undefined
    }
    if (slot.retained && slot.retained.documentId !== documentId) {
      slot.tab.history.remember(slot.retained.documentId,slot.retained.main)
      slot.retained = undefined
      const clear = this.driver.saveSummary
      if (clear) void this.serial(id,() => clear(id))
    }
    if (historical) slot.retained = {documentId,main:fromSummary(historical,origin),historical:true}
    if (slot.problem && !slot.once) {
      if (changed && slot.retryOnCommit && retriesOnNavigation(slot.problem)) void this.retry(id,'navigation')
      else this.repaint(id)
      return
    }
    slot.reconnected = false
    if (slot.priorCheck?.documentId !== documentId) slot.priorCheck = undefined
    if (slot.once === 'running' && slot.page.displayedDocument.documentId !== documentId) {
      const clear = this.driver.saveSummary
      if (clear) void this.serial(id,() => clear(id))
    }
    if (slot.once === 'finished' && slot.page.documentId) {
      if (slot.page.documentId !== documentId) void this.remove(id)
      return
    }
    slot.page.documentId = documentId
    if (slot.once === 'finished') this.remember(id,slot)
    this.repaint(id)
  }

  private finish(id:number, slot:Slot, issue?:string) {
    if (this.slots.get(id) !== slot || slot.once !== 'running') return
    slot.once = 'finished'
    slot.cancelSetup?.()
    const prior = slot.priorCheck
    slot.priorCheck = undefined
    clearTimeout(slot.deadline)
    slot.page.onReloadDialog = slot.page.onRollback = undefined
    if (issue) {
      slot.problem = issue
      slot.page.reset()
    }
    slot.page.finish()
    if (!issue) this.remember(id,slot)
    void this.serial(id,() => this.release(id,slot))
    if (!issue) return
    // A failed attach never reaches beginInspection. A timed-out reload may
    // still commit later. In either case verify the original document first.
    slot.recovering = this.serial(id,async()=>{
      const documentId = prior && await this.driver.activeDocument?.(id).catch(()=>undefined)
      if (this.slots.get(id) !== slot) return
      if (prior && documentId === prior.documentId && (!slot.tab.documentId || slot.tab.documentId === documentId)) {
        slot.page.documentId = documentId
        slot.page.snapshot.main = prior.main
        slot.summaryOnly = true
        this.repaint(id)
      } else await this.driver.saveSummary?.(id)
    })
  }

  private startDeadline(id:number, slot:Slot) {
    let remaining = 15000
    let started = Date.now()
    const resume = () => {
      started = Date.now()
      slot.deadline = setTimeout(() => this.finish(id,slot,'inspectTimeout'),remaining)
    }
    slot.page.onReloadDialog = open => {
      if (slot.once !== 'running' || this.slots.get(id) !== slot) return
      if (open) {
        clearTimeout(slot.deadline)
        remaining = Math.max(0,remaining - (Date.now() - started))
      } else resume()
    }
    resume()
  }

  async inspect(id:number, reload:() => Promise<void>) {
    if (!this.enabled || this.slots.get(id)?.once === 'running') return
    const once = this.manual
    const previous = once ? this.slots.get(id) : undefined
    if (previous) {
      // The finished slot has already queued its detach. Keep the saved
      // summary until the next document commits or the check completes.
      this.slots.delete(id)
      previous.page.cancelTimers()
    }
    const pending = this.watch(id,{once})
    const slot = this.slots.get(id)
    if (!slot) return
    if (previous?.page.documentId && previous.page.snapshot.main) {
      const {documentId} = previous.page
      const main = previous.page.snapshot.main
      slot.priorCheck = {documentId,main:fromSummary(summarize(documentId,main),main.origin)}
    }
    if (once) this.startDeadline(id,slot)
    await pending
    // Only an explicit reload needs the complete protocol setup.
    await slot.preparing
    if (this.slots.get(id) !== slot || !slot.owned || slot.problem || slot.once === 'finished' ||
        once !== this.manual || !this.enabled) return
    // Both kinds of inspection start with a fresh navigation. Do not attribute
    // the document seen during attachment to the user's explicit reload.
    if (once) {
      if (previous?.page.documentId && previous.page.snapshot.main && !slot.page.documentId) {
        slot.page.documentId = previous.page.documentId
        Object.assign(slot.page.snapshot,previous.page.snapshot)
      }
      const summaryOnly = previous?.summaryOnly
      slot.page.onRollback = () => {
        slot.summaryOnly = summaryOnly
        this.finish(id,slot)
      }
    }
    slot.page.beginInspection()
    const epoch = slot.page.epoch
    try { await reload() } catch {
      if (this.slots.get(id) === slot && slot.page.epoch === epoch && !slot.page.snapshot.main) {
        if (once) this.finish(id,slot,'failed')
        else slot.page.failedNavigation()
      }
    }
  }

  async retry(id:number, trigger:'manual'|'navigation'|'external'|'early'|'limited'|'alarm' = 'manual', pending = false) {
    const slot = this.slots.get(id)
    if (!this.enabled || this.manual || !slot || !canReconnect(slot.problem) || slot.owned || slot.once) return
    if (trigger === 'navigation' && (!slot.retryOnCommit || !retriesOnNavigation(slot.problem))) return
    const tab = slot.tab
    const limited = trigger === 'limited'
    if (limited) {
      if (slot.problem !== 'retryLimited' || slot.early || !tab.documentId || tab.navigationUsed) return
      // Persist before attaching. Never add this exception to the rolling
      // window or consume the alarm that belongs to the original document.
      tab.navigationUsed = true
      const save = this.driver.saveRetry
      const state = retryState(tab)
      if (save) void this.serial(id,()=>save(id,state))
    }
    if (trigger === 'external' || trigger === 'alarm' || trigger === 'early') {
      if (trigger === 'external' && (!slot.deferredExternal || slot.problem !== 'disconnected')) return
      if (trigger === 'alarm' && (slot.problem !== 'retryLimited' || !tab.due || Date.now()<tab.due)) return
      if (trigger === 'early' && (slot.early || slot.problem !== 'disconnected')) return
      if (!available(tab)) return
      tab.attempts.push(Date.now())
      if (trigger === 'alarm') tab.resumed = Date.now()
      tab.due = undefined
    }
    // Replace the slot synchronously. Both operations use the same per-tab
    // queue, so tab updates and popup reads cannot start a second attempt.
    const prior = slot.priorFrame
    const resume = trigger==='external' && pending && prior?.pendingLoader && prior.documentId===tab.documentId
    const estimate = resume ? prior.estimate : undefined
    if (estimate) prior!.estimate = undefined
    // A rejected manual attach must not consume the old alarm or erase the
    // used exception. Keep both until the replacement actually owns the tab.
    const renewing = trigger==='manual' && !!tab.navigationUsed
    // Claim the new document before attaching. A waking worker may receive
    // the same commit, but a scan or a popup read must not retry it.
    const recovery = trigger==='navigation' && slot.problem==='reconnectFailed'
    const save = this.driver.saveProblem
    if (recovery && save) {
      const state = retryState(tab)
      void this.serial(id,()=>save(id,'reconnectFailed',state))
    }
    void this.remove(id,!!slot.retained,limited || renewing || recovery)
    const watching = this.watch(id,{reconnected:trigger === 'navigation' || trigger === 'alarm' ||
      (trigger === 'external' && !pending),retained:slot.retained,tab})
    const next = this.slots.get(id)!
    next.recoveryPending = recovery
    if (renewing && slot.problem==='retryLimited') next.limitedAttempt = true
    if (trigger === 'early' || limited || pending) {
      next.limitedAttempt = limited
      next.early = 'trying'
      if (prior && prior.documentId===tab.documentId) {
        next.page.resumeNavigation(prior.root,prior.loader,prior.documentId,estimate)
        if (trigger==='external' && prior.pendingLoader) next.page.start(prior.pendingLoader,Date.now())
      }
    }
    await watching
    if (this.slots.get(id) !== next) return
    if (next.owned && !next.problem) {
      next.early = next.early === 'trying' ? 'attached' : undefined
      if (recovery && this.driver.saveRetry) {
        next.recoveryPending = false
        void this.serial(id,()=>this.driver.saveRetry!(id))
      }
      if (trigger === 'manual') {
        resetRetries(tab)
        next.limitedAttempt = undefined
        // Remove just the retry record and alarm, after the ownership write.
        const save = this.driver.saveRetry
        if (renewing && save) void this.serial(id,()=>save(id))
      } else if (tab.navigationUsed) {
        tab.due = undefined
        const state = retryState(tab)
        const save = this.driver.saveRetry
        if (save) void this.serial(id,()=>save(id,state))
      }
    } else if (next.early === 'committed' || (next.problem==='reconnectFailed' &&
        next.committedWhileAttaching && next.committedWhileAttaching===tab.documentId)) void this.retry(id,'navigation')
    else if (next.early === 'aborted') next.early = undefined
    else if (next.early === 'trying') next.early = 'waiting'
  }

  private connectionProblem(id:number, slot:Slot, problem:ConnectionProblem) {
    slot.problem = problem
    // Preserve a top-level load already under way before resetting CDP state.
    slot.retryOnCommit = problem==='reconnectFailed' ||
      (retriesOnNavigation(problem) && (slot.page.navigatingAway || !!slot.deferredExternal || !!slot.early))
    const {documentId,snapshot,settled,root,loader} = slot.page.displayedDocument
    if (documentId && root && loader) {
      const pendingLoader = slot.page.navigatingAway ? slot.page.loader : undefined
      slot.priorFrame = {documentId,root,loader,pendingLoader,
        estimate:pendingLoader && problem==='disconnected' && slot.deferredExternal && settled
          ? slot.page.displayedDocument.takeEstimate() : undefined}
    }
    if (documentId && settled && snapshot.main) {
      const main = fromSummary(summarize(documentId,snapshot.main),snapshot.main.origin)
      slot.retained = {documentId,main}
    }
    slot.page.reset()
    const store = this.driver.saveSummary
    if (slot.retained && store) {
      const summary = summarize(slot.retained.documentId,slot.retained.main)
      void this.serial(id,() => store(id,summary))
    }
    const save = this.driver.saveProblem
    const state = retryState(slot.tab)
    if (save) void this.serial(id,() => save(id,problem,state))
  }

  // Protocol replies can be deferred until a navigation commits. Never put
  // them on the per-tab queue that owns attach, detach and storage writes.
  private configure(id:number, slot:Slot, subscription?:Promise<boolean>) {
    const current = () => this.slots.get(id) === slot && slot.owned && !slot.problem && slot.once !== 'finished'
    const gate = Promise.withResolvers<void>()
    slot.preparing = gate.promise
    const done = () => {
      slot.cancelSetup = slot.preparing = undefined
      gate.resolve()
    }
    slot.cancelSetup = done
    // Retry a rejected early command only after ownership is established.
    const network = subscription?.then(ok => {
      if (!ok && current()) return this.driver.startNetwork!(id)
    })
    const setup = this.driver.configure(id,slot.page,network)
    const save = this.driver.saveAttached
    if (save) void this.serial(id,async()=>{ if (current()) await save(id,true) })
    void setup.then(done,()=>{
      if (current()) {
        if (slot.once) this.finish(id,slot,'conflict')
        else {
          // Clear the attachment marker before writing the failure reason.
          void this.serial(id,()=>this.release(id,slot))
          this.connectionProblem(id,slot,'conflict')
          void this.paint(id,slot)
        }
      }
      done()
    })
  }

  watch(id: number, {created = false, recover = false, once = false, background = false, reconnected = false, retained, tab:existing, retry}:WatchOptions = {}) {
    if (!this.enabled || this.manual !== once) return Promise.resolve()
    // A slot exists while attach and Network.enable are still pending.
    if (this.slots.has(id)) return this.work.get(id) ?? Promise.resolve()
    // Only onCreated supplies a new tab ID. A scan, retry or pending detach
    // could otherwise send the command to an existing debugger session.
    const fresh = created && !once && !recover && !reconnected && !background &&
      !this.work.has(id) && !this.histories.has(id)
    const tab = existing ?? newTab(once ? undefined : this.history(id))
    if (recover && retry) Object.assign(tab,retry)
    const page:Page = new Page(() => {
      void this.paint(id,slot)
      if (page.settled || page.snapshot.issue) this.finish(id,slot,page.snapshot.issue)
    },this.driver.securityInfo,once ? undefined : tab.history)
    const slot: Slot = {tab,page,owned:recover,once:once ? 'running' : undefined,reconnected,retained}
    this.slots.set(id,slot)
    return this.serial(id,async () => {
      const current = () => this.slots.get(id) === slot && slot.once !== 'finished' && !slot.problem
      if (!current()) return
      // Live navigations take precedence over the backlog of already open tabs.
      const queue = background ? this.background : this.waiting
      if (this.active >= 4) {
        const granted = await new Promise<boolean>(resolve=>{
          const resume = () => resolve(true)
          queue.push(resume)
          slot.cancelQueue = () => {
            const index = queue.indexOf(resume)
            if (index < 0) return
            queue.splice(index,1)
            resolve(false)
          }
        })
        slot.cancelQueue = undefined
        if (!granted) return
      } else this.active++
      try {
        if (!current()) return
        const attaching = slot.owned ? undefined : this.driver.attach(id)
        let subscription:Promise<boolean>|undefined
        if (attaching && fresh && this.driver.startNetwork) {
          slot.beforeAttach = []
          // Observe both rejections independently. An enable reply never
          // grants ownership, and cannot delay a stop or consume a queue slot.
          try { subscription = this.driver.startNetwork(id).then(()=>true,()=>false) }
          catch { subscription = Promise.resolve(false) }
        }
        void this.paint(id,slot)
        if (attaching) {
          await attaching
          // onDetach can arrive before the attach promise resolves. A stale
          // reply must not block the next eligible document's retry.
          slot.owned = !slot.detached
        }
        if (current()) {
          this.configure(id,slot,subscription)
          for (const dispatch of slot.beforeAttach ?? []) dispatch()
        }
      } catch {
        if (current()) {
          if (once) this.finish(id,slot,'conflict')
          else if (slot.limitedAttempt && tab.navigationUsed) this.connectionProblem(id,slot,'retryLimited')
          else this.connectionProblem(id,slot,slot.early ? 'disconnected' : reconnected ? 'reconnectFailed' : 'conflict')
          if (slot.owned) await this.release(id,slot)
        }
      } finally {
        slot.beforeAttach = undefined
        const resume = this.waiting.shift() ?? this.background.shift()
        if (resume) resume()
        else this.active--
      }
    })
  }

  private async release(id: number, slot: Slot) {
    if (!slot.owned) return
    slot.owned = false
    await this.driver.detach(id).catch(() => {})
  }

  remove(id: number, closed = false, keepRetry = false) {
    const slot = this.slots.get(id)
    if (!slot) return Promise.resolve()
    this.slots.delete(id)
    slot.cancelQueue?.()
    slot.cancelSetup?.()
    slot.priorFrame?.estimate?.clear()
    clearTimeout(slot.deadline)
    slot.page.cancelTimers()
    const save = this.driver.saveSummary
    if (!keepRetry && (slot.once || slot.retained) && save) void this.serial(id,() => save(id))
    const clear = this.driver.saveProblem
    if (!keepRetry && !slot.once && (canReconnect(slot.problem) || slot.tab.navigationUsed || slot.limitedAttempt || slot.recoveryPending) && clear)
      void this.serial(id,() => clear(id))
    if (!closed) void this.driver.icon(id,'neutral').catch(() => {})
    return this.serial(id,async () => {
      await this.release(id,slot)
      if (!closed && !this.slots.has(id)) await this.driver.icon(id,'neutral')
    })
  }

  detached(id: number, reason: string, external = false) {
    const slot = this.slots.get(id)
    if (!slot) return Promise.resolve()
    if (slot.once === 'finished') return Promise.resolve()
    slot.detached = true
    slot.owned = false
    slot.cancelSetup?.()
    const save = this.driver.saveAttached
    if (save) void this.serial(id,()=>save(id,false))
    if (reason === 'canceled_by_user') return this.set(false)
    if (slot.once) this.finish(id,slot,'inspectionDisconnected')
    else if (!slot.problem) {
      slot.deferredExternal = external && available(slot.tab)
      if (external && !slot.deferredExternal && !slot.tab.resumed && slot.tab.documentId)
        slot.tab.due = slot.tab.attempts[0]+minute
      const problem = reason !== 'target_closed' ? 'conflict' :
        external && !slot.deferredExternal ? 'retryLimited' :
        slot.reconnected && !slot.early && !external && !slot.page.navigatingAway ? 'reconnectFailed' : 'disconnected'
      this.connectionProblem(id,slot,problem)
    }
    return Promise.resolve()
  }

  async set(enabled: boolean, manual = this.manual) {
    const changed = manual !== this.manual
    this.manual = manual
    this.enabled = enabled
    this.saving = this.saving.catch(() => {}).then(() => this.driver.save(enabled,manual))
    const jobs = enabled && !changed ? [] : [...this.slots.keys()].map(id => this.remove(id))
    if (!enabled || changed) for (const id of this.histories.keys()) jobs.push(this.forgetHistory(id))
    await Promise.all([this.saving,...jobs])
  }
}
