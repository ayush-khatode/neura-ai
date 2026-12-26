import {expect,it,vi} from 'vitest'
import {direct} from './agent'
import {Session} from './session'
import type {Driver,Provider} from './types'
import {mkdir,mkdtemp,readFile,writeFile,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openFolder,sampleFolder} from './folder'

const screen={title:'Editor',text:'',controls:[{id:'1',role:'button',label:'Search'}]}
function fake(){
 const act=vi.fn(async()=> 'Confirmed')
 const observe=vi.fn(async()=>screen)
 const driver:Driver={act,observe,close:async()=>{}}
 const emit=vi.fn()
 return {session:new Session(emit),driver,observe,act,emit}
}
it('requires human approval, verifies and observes again',async()=>{
 const {session,driver,observe,act,emit}=fake()
 const task=session.run('Click Search','browser',driver,direct,false)
 await vi.waitFor(()=>expect(session.waiting).toBe(true))
 expect(act).not.toHaveBeenCalled()
 session.approve()
 await task
 expect(act).toHaveBeenCalledOnce()
 expect(observe).toHaveBeenCalledTimes(2)
 expect(emit).toHaveBeenCalledWith(expect.objectContaining({phase:'complete'}))
})
it('rejects a sensitive or nonexistent target even when a provider requests it',async()=>{
 const {session,driver,act}=fake()
 const malicious:Provider={next:async()=>({kind:'click',target:'2'})}
 await session.run('Explain','browser',driver,malicious,false)
 const password={...driver,observe:async()=>({...screen,controls:[{id:'2',role:'input',label:'Password'}]})}
 await session.run('Explain','browser',password,malicious,false)
 expect(act).not.toHaveBeenCalled()
})
it('stops a pending approval, even when replaced immediately',async()=>{
 const {session,driver,act}=fake()
 const task=session.run('Click Search','browser',driver,direct,false)
 await vi.waitFor(()=>expect(session.waiting).toBe(true))
 session.stop()
 await session.run('List controls','browser',driver,direct,false)
 await task
 expect(act).not.toHaveBeenCalled()
})
it('pauses before the proposal and cancels late inference',async()=>{
 const {session,driver,emit,act}=fake()
 let release!:()=>void
 const pending=new Promise<void>(r=>{release=r})
 const provider:Provider={next:async()=>{await pending;return {kind:'click',target:'1'}}}
 const task=session.run('Click Search','browser',driver,provider,false)
 await vi.waitFor(()=>expect(emit).toHaveBeenCalledWith(expect.objectContaining({phase:'planning'})))
 session.pause();release()
 await new Promise(r=>setImmediate(r))
 expect(session.waiting).toBe(false)
 session.stop()
 await task
 expect(act).not.toHaveBeenCalled()
})
it('organizes a disposable directory and checks contents',async()=>{
 const root=await sampleFolder()
 const folder=await openFolder(root)
 const signal=new AbortController().signal
 await folder.observe(false,signal)
 expect(await folder.act({kind:'organize'},signal)).toContain('4 file moves')
 expect(await readFile(join(root,'TXT','Readme.txt'),'utf8')).toBe('Synthetic practice file')
})
it.each(['collision','symlink'])('never overwrites a file in case of %s',async mode=>{
 const base=await mkdtemp(join(tmpdir(),'neura-test'))
 const root=await mkdtemp(join(base,'scope'))
 const dir=join(root,'TXT')
 if(mode==='collision')await mkdir(dir)
 else await symlink(base,dir)
 await writeFile(join(dir,'a.txt'),'original')
 await writeFile(join(root,'a.txt'),'new')
 const folder=await openFolder(root)
 const signal=new AbortController().signal
 await folder.observe(false,signal)
 await expect(folder.act({kind:'organize'},signal)).rejects.toThrow()
 expect(await readFile(join(dir,'a.txt'),'utf8')).toBe('original')
 expect(await readFile(join(root,'a.txt'),'utf8')).toBe('new')
})
