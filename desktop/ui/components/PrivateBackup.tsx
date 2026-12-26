import {useState} from 'react'
import type {BackupList, BackupItem, Transfer} from '../../core/privateSync'
import {callBridge} from '../bridge'

export function PrivateBackup({refreshLocal}:{refreshLocal:()=>Promise<void>}){
  const [list,setList]=useState<BackupList|null>(null)
  const [selection,setSelection]=useState<{item:BackupItem;direction:Transfer}|null>(null)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  async function load(){
    setBusy(true);setSelection(null);setMessage('');setList(null)
    try {setList(await callBridge({kind:'reviewBackup'}))}
    catch(e){setMessage(e instanceof Error?e.message:'Unable to load private backup.')}
    finally{setBusy(false)}
  }
  async function confirm(){
    if(!selection || busy)return
    const {item,direction}=selection
    setBusy(true)
    try{
      const result=await callBridge({kind:'transferBackup',direction,type:item.type,id:item.value.id})
      setMessage(result);setSelection(null);setList(null)
      if(direction==='restore')await refreshLocal()
    }catch(e){setSelection(null);setList(null);setMessage(e instanceof Error?e.message:'Transfer failed. Refresh and try again.')}
    finally{setBusy(false)}
  }
  const labels:Record<Transfer,string>={backup:'Back up',restore:'Restore a copy',delete:'Delete cloud copy'}
  return <section className="glass-panel panel-pad">
    <h3>Private cloud backup</h3>
    <p className="muted-small">Choose individual workflows and approved memories. Access is tied to this installation’s encrypted token. Cloud copies remain until you delete them.</p>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={load}>{list?'Refresh items':'Review backup items'}</button>
    {list&&<><p>Convex deployment · {list.destination}</p>
      {(['local','remote'] as const).map(side=><details key={side} open><summary>{side==='local'?'On this device':'Cloud copies'} ({list[side].length})</summary>
        {list[side].map(item=><div key={item.type+'/'+item.value.id} className="row gap-sm wrap">
          <span>{item.type==='workflow'?item.value.name:item.value.title} · {item.type}</span>
          {(side==='local'?['backup'] as const:['restore','delete'] as const).map(direction=><button className="pill-btn" type="button" disabled={busy} key={direction} onClick={()=>setSelection({direction,item})}>{labels[direction]}</button>)}
        </div>)}</details>)}
    </>}
    {selection&&<div className="glass-panel panel-pad">
      <h4>{labels[selection.direction]}</h4>
      <p>{selection.direction==='backup'?'This sends the selected record to the deployment above and replaces its previous cloud copy.':selection.direction==='restore'?'This creates a new local copy. Restored memories require approval for planning.':'Only this cloud copy will be deleted.'}</p>
      <pre style={{maxHeight:190,overflow:'auto',whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(selection.item.value,null,2)}</pre>
      <button className="btn btn-primary" disabled={busy} onClick={confirm}>Confirm {labels[selection.direction].toLowerCase()}</button>
      <button className="btn btn-secondary" disabled={busy} onClick={()=>setSelection(null)}>Cancel</button>
    </div>}
    <p role="status">{busy?'Working…':message}</p>
  </section>
}
