// Wire format from MiFitnessCloudAdapter. Only use the legacy cipher for
// Xiaomi protocol interoperability inside TLS, never for our own storage.
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8',{fatal:true})
const bytes = s => Uint8Array.from(atob(s),c=>c.charCodeAt(0))
function base64(a) {
  let s=''
  for (let i=0;i<a.length;i+=8192) s+=String.fromCharCode(...a.subarray(i,i+8192))
  return btoa(s)
}
const path = '/app/v1/data/get_fitness_data_by_time'
const digest = async (name,data)=>new Uint8Array(await crypto.subtle.digest(name,data))

export function wire(key,data) {
  const s=Uint8Array.from({length:256},(_,i)=>i)
  let j=0
  for(let i=0;i<256;i++){
    j=(j+s[i]+key[i%key.length])&255
    const v=s[i];s[i]=s[j];s[j]=v
  }
  j=0
  const out=new Uint8Array(data.length)
  for(let n=-1024;n<data.length;n++){
    const i=(n+1025)&255
    j=(j+s[i])&255
    const v=s[i];s[i]=s[j];s[j]=v
    if(n>=0) out[n]=data[n]^s[(v+s[i])&255]
  }
  return out
}
export async function signedForm(secret,nonce,payload,endpoint=path) {
  const key=await digest('SHA-256',new Uint8Array([...secret,...nonce]))
  const sign=async fields=>base64(await digest('SHA-1',enc.encode('POST&'+endpoint+'&'+fields+'&'+base64(key))))
  const encrypt=text=>base64(wire(key,enc.encode(text)))
  const plain=JSON.stringify(payload)
  const data=encrypt(plain)
  const rc4_hash__=encrypt(await sign('data='+plain))
  const signature=await sign('data='+data+'&rc4_hash__='+rc4_hash__)
  return {key,form:new URLSearchParams({data,rc4_hash__,signature,_nonce:base64(nonce)})}
}

class Stop extends Error {}
function requireOk(ok,stage='format') { if(!ok) throw new Stop(stage) }
function validatePair(pair) {
  requireOk(typeof pair?.uid==='string' && /^[1-9][0-9]{0,23}$/.test(pair.uid) &&
    typeof pair.token==='string' && /^[!-~]{1,4096}$/.test(pair.token) && !/[;,"]/.test(pair.token),'identity')
}
export function trusted(raw) {
  requireOk(typeof raw==='string' && /^https:\/\//.test(raw) && !/[\x00-\x20\x7f"\\]/.test(raw) &&
    !raw.slice(8).split(/[/?#]/)[0].includes('@'),'redirect')
  const u=new URL(raw)
  requireOk(!u.port && !u.hash && /(^|\.)(xiaomi\.com|io\.mi\.com)$/.test(u.hostname)
    && u.hostname.split('.').every(x=>/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(x)),'redirect')
  return u
}
async function call(url,opts,stage) {
  const r=await fetch(url,{...opts,redirect:'manual',signal:AbortSignal.timeout(15000)})
  requireOk(r.ok,stage+'-http-'+r.status)
  return r
}
async function exchange(pair,agent,login) {
  validatePair(pair)
  const r=await call(login,{headers:{'User-Agent':agent,Cookie:'userId='+pair.uid+'; passToken='+pair.token}},'login')
  const text=await r.text()
  requireOk(text.startsWith('&&&START&&&'),'login-format')
  const body=JSON.parse(text.slice('&&&START&&&'.length))
  requireOk(body.code===0,'login-rejected')
  requireOk(String(body.userId)===pair.uid,'identity')
  const next={uid:pair.uid,token:body.passToken}
  validatePair(next)
  const secret=bytes(body.ssecurity)
  requireOk(secret.length>0,'session')
  const redirect=await call(trusted(body.location),{headers:{'User-Agent':agent}},'session')
  const cookies=redirect.headers.getSetCookie?.() ?? redirect.headers.getAll('Set-Cookie')
  const cookie=cookies.map(v=>v.split(';')[0]).filter(Boolean).join('; ')
  requireOk(cookie.length>0,'session')
  return {secret,cookie,next,agent}
}

export function shanghai(now) {
  // Shanghai has used UTC+08 throughout the supported recent observation window.
  return Math.floor((now/1000+28800)/86400)*86400-28800
}
export async function pages(request) {
  const rows=[],seen=new Set()
  let cursor
  for(let i=0;i<10;i++){
    const result=await request(cursor)
    requireOk(Array.isArray(result?.data_list) && result.data_list.every(row=>row &&
      typeof row==='object' && 'time' in row && 'value' in row),'page')
    rows.push(...result.data_list)
    if([false,0].includes(result.has_more)) return rows
    const next=result.next_key
    requireOk([true,1].includes(result.has_more) && (Number.isSafeInteger(next) ||
      typeof next==='string' && next.trim()) && !seen.has(String(next)),'cursor')
    cursor=String(next)
    seen.add(cursor)
  }
  throw new Stop('limit')
}

export async function read(session,key,start,end,cnRead) {
  const sport=key==='workouts'
  const endpoint=sport?'/app/v1/data/get_sport_records_by_time':path
  return pages(async cursor=>{
    const nonce=crypto.getRandomValues(new Uint8Array(12))
    new DataView(nonce.buffer).setUint32(8,Math.floor(Date.now()/60000))
    const payload={start_time:start,end_time:end,...(sport?{limit:50}:{key}),next_key:cursor}
    const signed=await signedForm(session.secret,nonce,payload,endpoint)
    const response=await call(new URL(endpoint,cnRead).href,{method:'POST',body:signed.form.toString(),
      headers:{Cookie:session.cookie,'User-Agent':session.agent,'Content-Type':'application/x-www-form-urlencoded'}},key)
    const body=JSON.parse(dec.decode(wire(signed.key,bytes(await response.text()))))
    requireOk(body?.code===0,key+'-rejected')
    return sport?{...body.result,data_list:body.result?.sport_records}:body.result
  })
}
function number(v) {
  if(v==null || v==='') return null
  requireOk(typeof v==='number'|| typeof v==='string' && /^-?\d+(\.\d+)?$/.test(v))
  requireOk(Number.isFinite(Number(v)))
  return Number(v)
}
export function summary({steps,heart_rate,weight},start,now) {
  const buckets=new Map()
  let min=null,max=null,kg=null,fat=null,weighed=null
  for(const list of [steps,heart_rate,weight]){
    for(const row of list){
      if(row.value==null || row.value==='') continue
      const value=typeof row.value==='string'?JSON.parse(row.value):row.value
      if(value===null) continue
      requireOk(typeof value==='object' && !Array.isArray(value))
      const time=number(list===steps && value.time ? value.time : row.time)
      requireOk(Number.isSafeInteger(time))
      if(time>now || time<(list===weight?start-6*86400:start)) continue
      if(list===steps){
        const n=number(value.steps)
        if(n===null || n<0) continue
        requireOk(Number.isSafeInteger(n))
        const id=Math.floor(time/1800),sid=String(row.sid||'')
        if(!buckets.has(id)) buckets.set(id,new Map())
        const sources=buckets.get(id)
        sources.set(sid,(sources.get(sid)||0)+n)
      } else if(list===heart_rate){
        const bpm=number(value.bpm)
        if(!(bpm>0)) continue
        requireOk(Number.isInteger(bpm))
        min=Math.min(min??bpm,bpm)
        max=Math.max(max??bpm,bpm)
      } else {
        const w=number(value.weight)
        if(!(w>0) || time<=weighed) continue
        weighed=time
        kg=w
        const f=number(value.body_fat_rate)
        fat=f>0 && f<=100?f:null
      }
    }
  }
  let total=0
  const hourly=Array(24).fill(null)
  for(const [bucket,sources] of buckets){
    const hour=Math.floor((bucket*1800-start)/3600)
    const n=Math.max(...sources.values())
    hourly[hour]=(hourly[hour]??0)+n
    total+=n
  }
  return {steps:buckets.size?total:null,min,max,kg,fat,weighed,hourly}
}

const record='private/authorization-v1'
async function aes(raw,usage) {
  const key=bytes(raw)
  requireOk(key.length===32,'secret')
  return crypto.subtle.importKey('raw',key,'AES-GCM',false,[usage])
}
async function seal(pair,env) {
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await aes(env.VAULT_KEY,'encrypt')
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(record)},key,enc.encode(JSON.stringify(pair)))
  return new Uint8Array([...iv,...new Uint8Array(data)])
}
async function open(data,secret,purpose) {
  const key=await aes(secret,'decrypt')
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12),additionalData:enc.encode(purpose)},key,data.slice(12))
  const pair=JSON.parse(dec.decode(plain))
  validatePair(pair)
  return pair
}
async function metrics(session,cnRead) {
  const now=Math.floor(Date.now()/1000),start=shanghai(now*1000)
  const steps=await read(session,'steps',start,start+86399,cnRead)
  const heart_rate=await read(session,'heart_rate',start,start+86399,cnRead)
  const weight=await read(session,'weight',start-6*86400,start+86399,cnRead)
  return {...summary({steps,heart_rate,weight},start,now),now}
}

// Only a service request through the owner-private gateway can reach here.
// An import additionally needs an authenticated, short-lived enrollment envelope.
export async function verify(req,env,agent,login,cnRead,details=false) {
  let stage='vault'
  try {
    const stored=await env.BUCKET.get(record)
    const importing=new URL(req.url).pathname==='/enroll'
    let pair
    if(importing) {
      requireOk(!stored,'occupied')
      requireOk(req.headers.get('content-type')==='application/octet-stream' &&
        Number(req.headers.get('content-length'))>28 && Number(req.headers.get('content-length'))<8192,'size')
      stage='envelope'
      pair=await open(new Uint8Array(await req.arrayBuffer()),env.ENROLL_KEY,'enroll-v1')
      requireOk(Number.isSafeInteger(pair.at) && Math.abs(Date.now()-pair.at)<60000,'expired')
    } else {
      requireOk(stored,'empty')
      pair=await open(new Uint8Array(await stored.arrayBuffer()),env.VAULT_KEY,record)
    }
    stage='exchange'
    const session=await exchange(pair,agent,login)
    stage='save'
    if(importing || pair.token!==session.next.token){
      const onlyIf=stored?{etagMatches:stored.etag}:{etagDoesNotMatch:'*'}
      requireOk(await env.BUCKET.put(record,await seal(session.next,env),{onlyIf}),'conflict')
    }
    if(importing) return {state:'saved'}
    stage='read'
    const result=typeof details==='function'
      ? await details((key,start,end)=>read(session,key,start,end,cnRead))
      : await metrics(session,cnRead)
    if(details) return {state:'read',result}
    // Return availability only. No measurements, identifiers or session details.
    return {state:'read',steps:result.steps!==null,heart:result.min!==null,
      weight:result.kg!==null,fat:result.fat!==null}
  } catch(err) {
    return {state:err instanceof Stop?err.message:stage+'-failed'}
  }
}
