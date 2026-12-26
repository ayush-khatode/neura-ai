import { link, unlink, lstat, mkdir, mkdtemp, realpath, readdir, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Driver } from './types'

export async function sampleFolder() {
  const root = await mkdtemp(join(tmpdir(), 'Neura-Practice-'))
  for(const [name,content] of [['Readme.txt','Synthetic practice file'],['Meetings.csv','title,hour\nDesign,10'],['Colors.json','["blue","mint"]'],['Notes.txt','Project notes']]){
    await writeFile(join(root,name),content,{flag:'wx'})
  }
  return realpath(root)
}

async function snapshot(root:string){
  if(await realpath(root)!==root)throw new Error('Folder moved or redirected. Select it again.')
  const entries=await readdir(root,{withFileTypes:true})
  const files=entries.filter(e=>e.isFile()&&!e.name.startsWith('.')&&/^[a-z0-9 _().-]{1,100}$/i.test(e.name)&&/^\.[a-z0-9]{1,8}$/i.test(extname(e.name)))
  if(files.length>30) throw new Error('Use a practice folder with 30 or fewer files.')
  return Promise.all(files.sort((a,b)=>a.name.localeCompare(b.name)).map(async f=>{
    const group=extname(f.name).slice(1).toUpperCase()
    const stat=await lstat(join(root,f.name))
    return {name:f.name,group,ino:stat.ino,dev:stat.dev}
  }))
}

export async function openFolder(path:string):Promise<Driver>{
 const root=await realpath(path)
 const directory=await lstat(root)
 if(!directory.isDirectory())throw new Error('Choose a test folder.')
 let planned:Awaited<ReturnType<typeof snapshot>>=[]
 return {
  async observe(_,signal){
   signal.throwIfAborted()
   planned=await snapshot(root)
   return {title:basename(root),text:planned.map(f=>f.name+' → '+f.group+'/'+f.name).join('\n')||'No eligible files.',controls:[]}
  },
  async act(action,signal){
   if(action.kind!=='organize'||!planned.length)throw new Error('No file moves are available.')
   const now=await lstat(root)
   if(now.ino!==directory.ino||now.dev!==directory.dev||JSON.stringify(planned)!==JSON.stringify(await snapshot(root)))throw new Error('Folder contents changed. Review again.')
   const done:string[]=[]
   try{
    for(const item of planned){
     signal.throwIfAborted()
     const dir=join(root,item.group)
     const source=join(root,item.name)
     const destination=join(dir,item.name)
     await mkdir(dir).catch((e:NodeJS.ErrnoException)=>{if(e.code!=='EEXIST')throw e})
     if(!(await lstat(dir)).isDirectory()||await realpath(dir)!==dir)throw new Error('Unexpected destination')
     const verify=async(file:string)=>{
      const stat=await lstat(file)
      if(!stat.isFile()||stat.dev!==item.dev||stat.ino!==item.ino) throw new Error('File changed')
     }
     await verify(source)
     signal.throwIfAborted()
     // Exclusive hard link, then remove the old name only after checking both refer to the original.
     await link(source,destination)
     await verify(destination)
     await verify(source)
     await unlink(source)
     await verify(destination)
     done.push(item.name)
    }
   }catch{
    signal.throwIfAborted()
    throw new Error('Stopped after '+done.length+' verified moves. Check for an existing destination or a changed folder. No overwrite attempted.')
   }
   return 'Verified '+done.length+' file moves by extension.'
  },
  async close(){planned=[]}
 }
}
