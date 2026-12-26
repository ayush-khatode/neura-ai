import type {Driver, Provider,Surface} from './types'
import {runTask,type Update} from './agent'

export type SessionOutcome = {completed:true} | {completed:false; reason:string}

export class Session{
 private current?:AbortController
 private approval?:()=>void
 private resumeGate?:()=>void
 private paused=false
 constructor(private emit:(evt:Update)=>void){}
 get active(){return !!this.current}
 get waiting(){return !!this.approval}
 approve(){
  if(this.paused||!this.approval)throw new Error('No pending action.')
  this.approval()
  this.approval=undefined
 }
 pause(){
  if(!this.active||this.paused||this.approval)return
  this.paused=true
  this.emit({phase:'paused',message:'Paused before the next step'})
 }
 resume(){
  this.paused=false
  this.resumeGate?.()
  this.resumeGate=undefined
 }
 stop(){
  const previous=this.current
  if(!previous)return
  this.current=undefined
  previous.abort()
  this.approval?.()
  this.approval=undefined
  this.resume()
  this.emit({phase:'stopped',message:'Stopped. Check the selected target for any completed changes.'})
 }
 async run(goal:string,surface:Surface,driver:Driver,provider:Provider,images:boolean):Promise<SessionOutcome>{
  if(this.active)throw new Error('Stop the current task first.')
  const ctrl=new AbortController()
  this.current=ctrl
  const emit=(event:Update)=>{
   if(this.current===ctrl&&!this.paused)this.emit(event)
  }
  const timer=setTimeout(()=>{if(this.current===ctrl)this.stop()},180000)
  try{
   await runTask(goal,surface,driver,provider,images,{
    emit,
    wait:async()=>{if(this.paused)await new Promise<void>(r=>{this.resumeGate=r})},
    approve:(message,detail)=>new Promise<void>((resolve)=>{
     this.approval=resolve
     emit({phase:'approval',message,detail})
    }),
   },ctrl.signal)
   ctrl.signal.throwIfAborted()
   return {completed:true}
  } catch(e) {
   const reason=ctrl.signal.aborted?'Task stopped.':e instanceof Error?e.message:'Task failed.'
   if(this.current===ctrl)this.emit({phase:'failed',message:reason})
   return {completed:false,reason}
  }finally{
   clearTimeout(timer)
   if(this.current===ctrl){this.current=undefined;this.paused=false;this.approval=undefined}
  }
 }
}
