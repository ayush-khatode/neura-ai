import type {Action,Context,Driver,Provider,Surface} from './types'
export type Update={phase:'observing'|'planning'|'approval'|'acting'|'verified'|'complete'|'failed'|'stopped'|'paused';message:string;detail?:string}
type Gate={emit:(e:Update)=>void;approve:(message:string,detail:string)=>Promise<void>;wait:()=>Promise<void>}

function describe(action:Action,context:Context){
 if(action.kind==='organize'){
  if(context.surface!=='folder')throw new Error('File access is outside this session.')
  return ['Move files into extension folders?',context.observation.text]
 }
 if(action.kind==='scroll')return ['Scroll '+action.direction+'?',context.observation.title]
 if(!('target' in action))throw new Error('Unsupported action')
 const targets=context.observation.controls.filter(t=>t.id===action.target)
 if(targets.length!==1)throw new Error('The target is missing or ambiguous.')
 const label=targets[0].label
 if(/password|credit card|one.time code|passcode|secret|api key|cvv|bank account/i.test(label))throw new Error('Sensitive control blocked.')
 const value=action.kind==='type'?JSON.stringify(action.text):''
 return [action.kind==='type'?'Enter text in “'+label+'”?':action.kind+' “'+label+'”?',context.observation.title+(value?'\n'+value:'')]
}

export async function runTask(goal:string,surface:Surface,driver:Driver,provider:Provider,images:boolean,gate:Gate,signal:AbortSignal){
 const history:string[]=[]
 const checkpoint=async()=>{signal.throwIfAborted();await gate.wait();signal.throwIfAborted()}
 let failures=0
 let previous=''
 for(let i=0;i<12;i++){
  await checkpoint()
  gate.emit({phase:'observing',message:'Reading the selected '+surface})
  const observation=await driver.observe(images,signal)
  await checkpoint()
  const context={goal,surface,observation,history:[...history]}
  gate.emit({phase:'planning',message:'Deciding the next step'})
  const action=await provider.next(context,signal)
  await checkpoint()
  if(action.kind==='answer'){
   gate.emit({phase:'complete',message:action.text})
   return
  }
  const [message,detail]=describe(action,context)
  if(previous===JSON.stringify([action,observation.text]))throw new Error('Repeated action without progress. Take over or change the request.')
  previous=JSON.stringify([action,observation.text])
  await gate.approve(message,detail)
  await checkpoint()
  gate.emit({phase:'acting',message:message.replace(/\?$/,'')})
  try{
   const result=await driver.act(action,signal)
   signal.throwIfAborted()
   history.push(message+' '+result)
   gate.emit({phase:'verified',message:result})
   if(action.kind==='organize'||action.kind==='highlight'){
    gate.emit({phase:'complete',message:result})
    return
   }
  }catch(e){
   signal.throwIfAborted()
   // Never repeat an uncertain write. Only replan if the driver rejected a stale target before acting.
   if(!(e instanceof Error)||!e.message.startsWith('Stale target')||failures++>=1)throw e
   history.push('Stale target. Read the new controls and adapt.')
  }
 }
 throw new Error('Reached the 12-step limit. Review the progress before continuing.')
}

// Explicit local commands remain available without any model credentials.
export const direct:Provider={
 async next({goal,surface,observation,history}){
  if(history.length)return {kind:'answer',text:history.at(-1)!}
  if(surface==='folder'&&/^(organize|sort|group)\b/i.test(goal)&&!/(delete|erase|remove|except|only|exclude)/i.test(goal))return {kind:'organize'}
  if(/^(read|list|inspect|describe|explain|what)\b/i.test(goal))return {kind:'answer',text:[observation.title,observation.text,...observation.controls.map(x=>x.role+' · '+x.label)].join('\n').slice(0,3500)}
  const scroll=goal.match(/^scroll (up|down)$/i)
  if(scroll)return {kind:'scroll',direction:scroll[1].toLowerCase() as 'up'|'down'}
  const match=goal.match(/^(click|double click|highlight|show me|type) (.+)$/i)
  if(!match)throw new Error('Use a direct command or select a reasoning model in Settings.')
  const kind=match[1].toLowerCase()
  const typed=kind==='type'?match[2].match(/^(.+) (?:in|into) (.+)$/i):null
  const label=typed?.[2]??match[2]
  const choices=observation.controls.filter(c=>c.label.toLowerCase()===label.toLowerCase())
  if(choices.length!==1)throw new Error('Use the exact, unique control label from “List controls”.')
  const target=choices[0].id
  if(kind==='type'){
   if(!typed)throw new Error('Use “Type text into field name”.')
   return {kind:'type',target,text:typed[1]}
  }
  return {kind:kind==='click'?'click':kind==='double click'?'doubleClick':'highlight',target}
 }
}
