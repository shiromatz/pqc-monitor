import type { Protocol } from 'devtools-protocol'

type Command = (method:string, params?:object) => Promise<unknown>

// One explicit inspection, one tab, one exact URL. Never retain a request's
// headers or body. All other paused requests must be continued immediately.
export class FaviconHold {
  readonly origin: string
  private send: Command
  private requestId?: string
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  private disabling?: Promise<boolean>

  constructor(origin:string, send:Command) {
    this.origin = origin
    this.send = send
  }

  async enable() {
    const pattern: Protocol.Fetch.RequestPattern = {
      urlPattern:this.origin+'/favicon.ico', resourceType:'Other', requestStage:'Request'
    }
    try {
      await this.send('Fetch.enable',{patterns:[pattern]})
      if (!this.closed) this.timer = setTimeout(() => this.release(),200)
    } catch {
      // Inspection should still work if interception is unavailable.
      this.closed = true
    }
  }

  pause(event:Protocol.Fetch.RequestPausedEvent) {
    if (!this.timer || this.closed || this.requestId || event.resourceType !== 'Other' ||
        event.request.method !== 'GET' || event.request.url !== this.origin+'/favicon.ico') return false
    this.requestId = event.requestId
    return true
  }

  async resume(requestId:string) {
    // Chrome can deliver an already queued pause while disabling Fetch.
    // A successful disable has released it. Only retry on disable failure.
    if (this.disabling && await this.disabling) return
    await this.send('Fetch.continueRequest',{requestId}).catch(() => {})
  }

  release() {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    // Send both commands in order without waiting for a reply. A failed or
    // cancelled request must never prevent disabling interception on this tab.
    if (this.requestId) {
      void this.resume(this.requestId)
      this.requestId = undefined
    }
    this.disabling = this.send('Fetch.disable').then(() => true,() => false)
  }
}
