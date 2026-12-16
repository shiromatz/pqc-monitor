import { Page } from './page.ts'
import type { Verdict } from './assessment.ts'

type Icon = Verdict | 'neutral'
export interface Driver {
  attach(id: number): Promise<void>
  detach(id: number): Promise<void>
  configure(id: number, page: Page): Promise<void>
  icon(id: number, value: Icon): Promise<void>
  save(enabled: boolean): Promise<void>
}
interface Slot {
  page: Page
  owned: boolean
  problem?: string
  icon?: Icon
}

export class Sessions {
  enabled = false
  slots = new Map<number, Slot>()
  private work = new Map<number,Promise<void>>()
  private waiting: (() => void)[] = []
  private active = 0
  private driver: Driver
  private saving = Promise.resolve()

  constructor(driver: Driver) { this.driver = driver }

  private serial(id: number, task: () => Promise<void>) {
    const next = (this.work.get(id) ?? Promise.resolve()).then(task).catch(() => {})
    this.work.set(id,next)
    return next.finally(() => {
      if (next === this.work.get(id)) this.work.delete(id)
    })
  }

  private async paint(id: number, slot: Slot) {
    if (this.slots.get(id) !== slot) return
    const icon = slot.page.snapshot.main?.overall ?? 'yellow'
    if (slot.icon === icon) return
    slot.icon = icon
    await this.driver.icon(id,icon).catch(() => { slot.icon = undefined })
  }

  repaint(id: number) {
    const slot = this.slots.get(id)
    if (!slot) return
    // Chrome clears per-tab action overrides when a new document commits.
    slot.icon = undefined
    void this.paint(id,slot)
  }

  watch(id: number, recover = false) {
    if (!this.enabled || this.slots.has(id)) return Promise.resolve()
    const page = new Page(() => void this.paint(id,slot))
    const slot: Slot = {page,owned:recover}
    this.slots.set(id,slot)
    return this.serial(id,async () => {
      const current = () => this.slots.get(id) === slot
      if (!current()) return
      await this.paint(id,slot)
      if (this.active >= 4) await new Promise<void>(resolve => this.waiting.push(resolve))
      else this.active++
      try {
        if (!current()) return
        if (!slot.owned) {
          await this.driver.attach(id)
          slot.owned = true
        }
        if (current()) await this.driver.configure(id,page)
      } catch {
        if (current()) {
          slot.problem = 'conflict'
          page.reset()
          if (slot.owned) await this.release(id,slot)
        }
      } finally {
        const resume = this.waiting.shift()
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

  remove(id: number, closed = false) {
    const slot = this.slots.get(id)
    if (!slot) return Promise.resolve()
    this.slots.delete(id)
    slot.page.cancelTimers()
    if (!closed) void this.driver.icon(id,'neutral').catch(() => {})
    return this.serial(id,async () => {
      await this.release(id,slot)
      if (!closed && !this.slots.has(id)) await this.driver.icon(id,'neutral')
    })
  }

  detached(id: number, reason: string) {
    const slot = this.slots.get(id)
    if (!slot) return Promise.resolve()
    slot.owned = false
    if (reason === 'canceled_by_user') return this.set(false)
    slot.problem = 'conflict'
    slot.page.reset()
    return Promise.resolve()
  }

  async set(enabled: boolean) {
    this.enabled = enabled
    this.saving = this.saving.catch(() => {}).then(() => this.driver.save(enabled))
    const jobs = enabled ? [] : [...this.slots.keys()].map(id => this.remove(id))
    await Promise.all([this.saving,...jobs])
  }
}
