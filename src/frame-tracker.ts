import type { Protocol } from 'devtools-protocol'
import { lifetime, limit } from './collector.ts'
import type { Observation, Snapshot } from './page.ts'

type InitialFrame = {parent:string; loader:string; parentLoader?:string}
export type InitialResource = {frame:string; loader:string; origin:string; start:number; cached?:boolean; item?:Observation}
interface FrameDocument {
  readonly root: string
  readonly frames: Map<string,string>
  readonly snapshot: Snapshot
  restoreResource(id:string, resource:InitialResource):void
}

// One bounded staging area per attachment. Page decides which document is
// displayed and calls resolve only after checking its identity.
export class FrameTracker {
  // Only direct children can arrive before the first frame tree. Nested
  // discovery starts after their parent session has an owner.
  private unassigned = new Map<string,string|undefined>()
  private initial?: {
    frames:Map<string,InitialFrame|null>
    resources:Map<string,InitialResource>
  }
  private childExpiry?: ReturnType<typeof setTimeout>
  private missedChild = false
  checkChildren?: () => void

  get collecting() { return !!this.initial }
  beginFrames() {
    this.initial = {frames:new Map(),resources:new Map()}
  }
  private expireChildren() {
    this.childExpiry ??= setTimeout(()=>{
      this.childExpiry = undefined
      if (this.awaitingChildren) this.missedChild = true
      this.unassigned.clear()
      this.initial = undefined
      this.checkChildren?.()
    },lifetime)
  }
  trackFrame(id:string, value:InitialFrame|null) {
    if (!this.initial) return
    const {frames} = this.initial
    if (frames.size>=limit && !frames.has(id)) {
      // Losing even a detach marker would make the remaining tree unsafe.
      this.initial = undefined
      this.missedChild = true
      return
    }
    frames.set(id,value)
    this.expireChildren()
  }
  seedFrames(nodes?:Protocol.Page.FrameTree[],parentLoader?:string) {
    // Page events can beat the snapshot. A null entry is a live detach or
    // process swap, and must not be overwritten by an older tree.
    for (const {frame,childFrames} of nodes ?? []) {
      if (!this.initial) return
      if (frame.parentId && !this.initial.frames.has(frame.id))
        this.trackFrame(frame.id,{parent:frame.parentId,loader:frame.loaderId,parentLoader})
      this.seedFrames(childFrames,frame.loaderId)
    }
  }
  private restoreFrames(doc:FrameDocument) {
    if (!this.initial) return
    const {frames,resources} = this.initial
    // Live nested attaches need not have arrived in parent-first order.
    const register = (id:string):boolean => {
      const frame = frames.get(id)
      if (frame===null) return false
      if (id===doc.root || doc.frames.has(id)) return true
      if (!frame) return false
      frames.delete(id)
      if (!register(frame.parent)) return false
      // A frame that navigated since the snapshot no longer owns the
      // descendants of its former document.
      if (frame.parentLoader && doc.frames.get(frame.parent)!==frame.parentLoader) return false
      doc.frames.set(id,frame.loader)
      return true
    }
    for (const id of frames.keys()) register(id)
    for (const [id,resource] of resources) {
      if (resource.frame===doc.root) continue
      if (resource.loader && doc.frames.get(resource.frame)===resource.loader)
        doc.restoreResource(id,resource)
      else doc.snapshot.omitted = true
    }
  }

  deferChild(id:string, frameId?:string) {
    if (this.unassigned.size < limit) this.unassigned.set(id,frameId)
    else this.missedChild = true
    this.expireChildren()
  }
  forgetChild(id:string) { this.unassigned.delete(id) }

  hold(id:string, resource:InitialResource) {
    if (!this.initial) return
    const {resources} = this.initial
    if (resources.has(id) || resources.size>=limit) this.missedChild = true
    if (resources.size<limit || resources.has(id)) resources.set(id,resource)
    this.expireChildren()
  }
  resource(id:string) { return this.initial?.resources.get(id) }
  drop(id:string, omitted=false) {
    this.initial?.resources.delete(id)
    if (omitted) this.missedChild = true
  }

  get awaitingChildren() {
    return this.unassigned.size>0 || this.missedChild || !!this.initial?.frames.size || !!this.initial?.resources.size
  }
  discardChildren() {
    clearTimeout(this.childExpiry)
    this.initial = undefined
    this.childExpiry = this.checkChildren = undefined
    this.unassigned.clear()
    this.missedChild = false
  }
  resolve(doc:FrameDocument, accept:boolean, register:(id:string,frameId?:string)=>void) {
    if (this.missedChild || (!accept && this.awaitingChildren)) doc.snapshot.omitted = true
    if (accept) {
      this.restoreFrames(doc)
      for (const [id,frameId] of this.unassigned) register(id,frameId)
    }
    this.discardChildren()
  }
}
