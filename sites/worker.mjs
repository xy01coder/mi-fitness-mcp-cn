import {verify} from './cloud.mjs'
import {dashboard} from './dashboard.mjs'
const headers = {'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"}
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export function region(data) {
  const codes = new Set()
  function add(code) {
    if (typeof code !== 'string') throw Error()
    if (code.trim()) codes.add(code.trim().toLowerCase())
  }
  add(data.dc ?? '')
  for (const raw of [data.qr, data.lp, ...(data.loginUrl ? [data.loginUrl] : [])]) {
    const u = new URL(raw)
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.xiaomi.com') ||
        u.port || u.username || u.password || u.hash) throw Error()
    for (const [key,v] of u.searchParams) if (key.toLowerCase() === 'dc') add(v)
    for (const label of u.hostname.split('.').slice(0,-2))
      if (/^(ru|cn|de|i2|sg|us|sgp|in|ak)$/.test(label)) add(label)
  }
  if (codes.size === 1 && codes.has('cn')) return 'cn'
  if (codes.size > 1) return 'conflict'
  if ([...codes].some(c=>/^(ru|de|i2|sg|us|sgp|in)$/.test(c))) return 'mismatch'
  return 'unknown'
}

async function probe() {
  const params = new URLSearchParams({_qrsize:'480', qs:'%3Fsid%3Dxiaomiio%26_json%3Dtrue',
    callback:'https://sts.api.io.mi.com/sts', _hasLogo:'false',sid:'xiaomiio',
    serviceParam:'',_locale:'zh_CN',_dc:String(Date.now())})
  const opts = {redirect:'manual', signal:AbortSignal.timeout(15000),
    headers:{'User-Agent':agent,Cookie:'deviceId='+crypto.randomUUID()}}
  const r = await fetch('https://account.xiaomi.com/longPolling/loginUrl?'+params,opts)
  if (r.status !== 200) return {ticket:r.status}
  const ticket = JSON.parse((await r.text()).replace(/^&&&START&&&/,''))
  if (!ticket.qr || !ticket.lp) return {ticket:'missing'}
  const dc = region(ticket)
  if (dc !== 'cn') return {ticket:'ok',region:dc}
  const image = await fetch(ticket.qr, {...opts,headers:{'User-Agent':agent}})
  return {ticket:'ok',region:dc,image:image.ok && image.headers.get('content-type')?.startsWith('image/') === true}
}

async function storage(env) {
  const name = 'probe/'+crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw',Uint8Array.from(atob(env.VAULT_KEY), c=>c.charCodeAt(0)),
    'AES-GCM',false,['encrypt','decrypt'])
  const alg = {name:'AES-GCM',iv}
  const value = crypto.randomUUID()
  const cipher = await crypto.subtle.encrypt(alg,key,new TextEncoder().encode(value))
  try {
    await env.BUCKET.put(name,cipher)
    const blob = await env.BUCKET.get(name)
    const plain = await crypto.subtle.decrypt(alg,key,await blob.arrayBuffer())
    if (new TextDecoder().decode(plain) !== value) throw Error()
  } finally {
    await env.BUCKET.delete(name)
  }
  return await env.BUCKET.head(name) === null ? 'verified-clean' : 'cleanup-required'
}

const login = 'https://account.xiaomi.com/pass/serviceLogin?_json=true&sid=miothealth'
const cnRead = 'https://hlth.io.mi.com/app/v1/data/get_fitness_data_by_time'

// No credentials, redirects, invented account details or time ranges.
async function preflight(url) {
  const account = url === login
  const options = {redirect:'manual', signal:AbortSignal.timeout(12000),
    headers:{'User-Agent':agent}}
  if (!account) {
    options.method = 'POST'
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded'
    options.body = ''
  }
  try {
    const r = await fetch(url, options)
    const result = {http:r.status}
    if (r.status >= 300 && r.status < 400) return result
    let body
    try {
      body = JSON.parse((await r.text()).replace(/^&&&START&&&/,''))
    } catch { return result }
    if (Number.isSafeInteger(body?.code)) result.code = body.code
    if (account) result.challenge = typeof body?._sign === 'string' && !!body._sign
    return result
  } catch { return {http:null} }
}

export async function checkPaths() {
  const account = await preflight(login)
  const healthCN = await preflight(cnRead)
  return {account,healthCN}
}

export default {
  async fetch(req,env) {
    if (['/','/summary','/mcp'].includes(new URL(req.url).pathname))
      return dashboard(req,env,async()=> (await verify(req,env,agent,login,cnRead,true)).result)
    if (new URL(req.url).pathname!=='/verify' && !env.ENROLL_KEY) return respond({},404)
    if (req.method !== 'POST' || !['/paths','/probe','/enroll','/verify'].includes(new URL(req.url).pathname) ||
        req.headers.has('origin') || req.headers.has('oai-authenticated-user-id') ||
        req.headers.get('X-Probe') !== '1')
      return new Response('仅供私有服务验证，未开放扫码。',{status:403, headers})
    if (new URL(req.url).pathname === '/paths') return Response.json(await checkPaths(),{headers})
    if (['/enroll','/verify'].includes(new URL(req.url).pathname))
      return Response.json(await verify(req,env,agent,login,cnRead),{headers})
    const [qr,vault] = await Promise.all([probe().catch(()=> 'unavailable'),storage(env).catch(()=> 'unverified')])
    return Response.json({qr,vault},{headers})
  }
}
