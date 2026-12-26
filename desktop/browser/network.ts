import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import type { Page, Route } from 'playwright'
import { catalogHtml, catalogUrl } from './catalog'

const nonPublic = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],
  ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3],
] as const) nonPublic.addSubnet(network, prefix)

export function publicIP(address:string) {
  return isIPv4(address) && !nonPublic.check(address)
}

export type Target = {url:URL; address:string | null}
const denied = /(?:^|[./?&=:#_-])(?:auth|oauth2?|login|sign[-_]?in|password|register|account|banking|bank|pay|payment|checkout|card|billing|wallet|transfer|secrets?|credentials?|private|token|code|inbox|mail|admin|delete|remove|logout|publish|send|purchase|order|buy|download|settings|session|api[-_]?key|access[-_]?token)(?:[./?&=:#_-]|$)/i

export function publicUrl(url: URL) {
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2048) return false
  if (!/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(url.hostname) || /\.(local|localdomain|localhost|internal|home|lan|test|invalid|onion)$/.test(url.hostname)) return false
  try {
    return !denied.test(decodeURIComponent(url.href)) && !/%[\da-f]{2}/i.test(decodeURIComponent(url.href))
  } catch {
    return false
  }
}

// Resolve once per session. Pin every outbound TLS connection to this checked IPv4 address.
export async function resolveTarget(input:string):Promise<Target> {
  if (!input.trim() || input.trim() === catalogUrl) return {url:new URL(catalogUrl), address:null}
  const url = new URL(input)
  if (!publicUrl(url)) throw new Error('Choose a public HTTPS page without credentials or sensitive actions.')
  const addresses = await lookup(url.hostname,{family:4, all:true})
  if (!addresses.length || !addresses.every(({address})=>publicIP(address))) {
    throw new Error('Only public internet destinations are supported.')
  }
  return {url, address:addresses[0].address}
}

export async function browserUrlAllowed(input:string) {
  try { await resolveTarget(input); return true } catch { return false }
}

const securityPolicy = "default-src 'none'; script-src 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; form-action 'self'"

// Serve only public, static resources. Do not forward cookies, browser headers,
// redirects, credentials or POST bodies. The browser itself has no network fallback.
async function fetchPublic(target:Target,url:URL,resource:string) {
  return new Promise<{body:Buffer,contentType:string}>((resolve,reject)=>{
    const req = request({
      hostname:target.address!,servername:target.url.hostname,port:443,path:url.pathname+url.search,
      headers: {Host:target.url.hostname, 'User-Agent':'NEURA/0.1 (public read-only browser)'},
      agent:false,signal:AbortSignal.timeout(10000)
    },response=>{
      const contentType=response.headers['content-type'] || ''
      const type=contentType.split(';')[0].trim().toLowerCase()
      const valid = resource==='document' ? ['text/html','text/plain'].includes(type)
        : resource==='stylesheet' ? type==='text/css'
        : resource==='image' ? /^image\/(png|jpeg|gif|webp|avif)$/.test(type)
        : false
      if (!valid || response.statusCode!==200 || response.headers['content-disposition']?.includes('attachment')) {
        response.destroy()
        reject(new Error('Unsupported resource.'))
        return
      }
      const chunks: Buffer[]=[]
      let size=0
      response.on('data',(data:Buffer)=>{
        size+=data.length
        if (size>4_000_000) response.destroy(new Error('Resource too large.'))
        else chunks.push(data)
      })
      response.on('error',reject)
      response.on('end',()=>resolve({body:Buffer.concat(chunks),contentType}))
    })
    req.on('error',reject)
    req.end()
  })
}

export async function routePage(route:Route, page:Page, target:Target) {
  const req=route.request()
  try {
    if (req.method()!=='GET' || req.frame()!==page.mainFrame()) return await route.abort()
    if (!target.address) {
      if(req.url()===catalogUrl && req.resourceType()==='document')
        return await route.fulfill({contentType:'text/html; charset=utf-8',body:catalogHtml})
      return await route.abort()
    }
    const url=new URL(req.url())
    if (!publicUrl(url) || url.origin!==target.url.origin || !['document','stylesheet','image'].includes(req.resourceType())) return await route.abort()
    const response=await fetchPublic(target,url,req.resourceType())
    await route.fulfill({...response,headers:{'Content-Security-Policy':securityPolicy,'X-Content-Type-Options':'nosniff'}})
  }catch{
    await route.abort().catch(()=>{})
  }
}
