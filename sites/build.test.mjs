import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assets,build} from './build.mjs'
import {signedForm,wire} from './cloud.mjs'

const bundle=build()
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle).toString('base64'))).default
const root='https://example.org',env={OWNER_EMAIL:'owner@example.org'}
const owner={'oai-authenticated-user-id':'test','oai-authenticated-user-email':env.OWNER_EMAIL}
const get=(route,headers)=>worker.fetch(new Request(root+route,{headers}),env)
test('built module protects asset paths, excludes enrollment, exports and third parties',async()=>{
  const list=assets()
  assert.match(await (await get('/',owner)).text(),/\/dashboard\//)
  for(const [file,text] of Object.entries(list)){
    const route='/dashboard/'+file
    assert.equal((await get(route)).status,403)
    const response=await get(route,owner)
    assert.equal(response.status,200)
    assert.match(response.headers.get('Cache-Control'),/no-store/)
    assert.equal(await response.text(),text)
    if(file!=='chart.js')assert.doesNotMatch(text,/passToken|OWNER_EMAIL|VAULT_KEY|localStorage|sessionStorage|\/api\/export|window\.print|data-annual-save/)
    for(const m of text.matchAll(/from ['"](\.\.?\/[^'"]+)['"]/g)){
      const target=new URL(m[1],root+route).pathname
      assert.ok(Object.hasOwn(list,target.slice('/dashboard/'.length)),target)
    }
  }
  for(const route of ['/dashboard/cloud.mjs','/dashboard/__proto__','/enroll','/probe','/paths','/api/export'])
    assert.equal((await get(route,owner)).status,404)
})
test('built Worker routes signed sport pages and original daily query through isolated vault',async t=>{
  const bytes=crypto.getRandomValues(new Uint8Array(32))
  const key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12)),enc=new TextEncoder()
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('private/authorization-v1')},
    key,enc.encode(JSON.stringify({uid:'1',token:'fixture'})))
  const vault={...env,VAULT_KEY:Buffer.from(bytes).toString('base64'),
    BUCKET:{get:async()=>({arrayBuffer:async()=>Uint8Array.from([...iv,...new Uint8Array(cipher)]).buffer})}}
  const seen=[]
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const u=new URL(url)
    assert.equal(opts.redirect,'manual')
    if(u.hostname==='account.xiaomi.com')return new Response('&&&START&&&'+JSON.stringify({code:0,userId:1,
      passToken:'fixture',ssecurity:vault.VAULT_KEY,location:'https://sts.io.mi.com/sts'}))
    if(u.hostname==='sts.io.mi.com')return new Response('',{headers:{'Set-Cookie':'sample=value; Secure'}})
    assert.equal(u.hostname,'hlth.io.mi.com')
    const form=new URLSearchParams(opts.body)
    const nonce=Buffer.from(form.get('_nonce'),'base64')
    const {key}=await signedForm(bytes,nonce,{})
    const payload=JSON.parse(new TextDecoder().decode(wire(key,Buffer.from(form.get('data'),'base64'))))
    const expected=await signedForm(bytes,nonce,payload,u.pathname)
    assert.equal(form.get('signature'),expected.form.get('signature'))
    seen.push(payload.key??'workouts')
    const sport=u.pathname==='/app/v1/data/get_sport_records_by_time'
    if(sport)assert.equal(payload.limit,50)
    const result=sport?payload.next_key?{sport_records:[],has_more:false}:
      {sport_records:[{time:payload.start_time,value:{duration:600,private:'hidden'}}],has_more:true,next_key:'page2'}:
      {data_list:[{time:payload.end_time-86399,value:{steps:123,bpm:70,weight:60,body_fat_rate:22}}],has_more:false}
    return new Response(Buffer.from(wire(key,enc.encode(JSON.stringify({code:0,result})))).toString('base64'))
  })
  const call=async(name,args,headers=owner)=>{
    const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
    return worker.fetch(new Request(root+'/mcp',{method:'POST',headers,body}),vault)
  }
  assert.equal((await call('read_daily_health',{},{...owner,Origin:'https://evil.example'})).status,403)
  assert.equal(seen.length,0)
  const query={category:'workouts',start_date:'2025-01-01',end_date:'2025-01-02'}
  const sport=await (await call('read_health_range',query)).json()
  assert.equal(JSON.parse(sport.result.content[0].text).rows[0].duration_minutes,10)
  assert.doesNotMatch(JSON.stringify(sport),/hidden|fixture|sample=/)
  const original=await (await call('read_daily_health',{})).json()
  const daily=JSON.parse(original.result.content[0].text)
  assert.deepEqual([daily.steps,daily.heart_rate_min_bpm,daily.weight_kg,daily.body_fat_percent],[123,70,60,22])
  assert.deepEqual(seen,['workouts','workouts','steps','heart_rate','weight'])
})

import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
function clientModules(t){
  const root=mkdtempSync(join(tmpdir(),'sites-ui-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  writeFileSync(join(root,'package.json'),'{"type":"module"}')
  for(const [name,code] of Object.entries(assets())){
    const file=join(root,name)
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,code)
  }
  return file=>import(pathToFileURL(join(root,file)).href)
}
test('queued reads stop on first error until explicit refresh',async t=>{
  const api=await clientModules(t)('lib/api.js')
  const el={}
  globalThis.document={getElementById:()=>el}
  t.after(()=>delete globalThis.document)
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({error:'认证失败'},{status:503}))
  const results=await Promise.all([api.get('/api/sleep'),api.get('/api/sleep-summary')])
  assert.ok(results.every(r=>!r.ok&&r.error==='认证失败'))
  assert.equal(el.textContent,'认证失败')
  assert.equal(mock.mock.callCount(),1)
  api.reset()
  await api.get('/api/summary')
  assert.equal(mock.mock.callCount(),2)
})
test('metric series retain explicit zero and omit missing days in day and week averages',async t=>{
  const stats=await clientModules(t)('lib/stats.js')
  const days=[0,null,60].map((steps,i)=>({date:'2025-01-0'+(i+1),steps}))
  assert.equal(stats.series(days,'steps','week','avg').data[0].value,30)
  assert.equal(stats.series(days,'steps','week','sum').data[0].value,60)
  assert.equal(stats.series(days,'steps').evidence.coverage.missing_days,1)
  assert.equal(stats.series(days,'steps').data[0].value,0)
})

test('Shanghai day cache shares overlapping ranges, expires in tiers and clears on refresh',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-05-01T16:30:00Z')})
  const api=await clientModules(t)('lib/api.js')
  const el={}
  globalThis.document={getElementById:()=>el}
  t.after(()=>delete globalThis.document)
  const calls=[]
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const {category,start_date,end_date}=JSON.parse(opts.body)
    calls.push([category,start_date,end_date])
    const rows=[]
    for(let i=Date.parse(start_date);i<=Date.parse(end_date);i+=86400000)
      rows.push({date:new Date(i).toISOString().slice(0,10),steps:0})
    return Response.json({rows,unavailable:[],queried_at:'2026-05-02T00:30:00+08:00'})
  })
  const read=start_date=>api.get('/api/annual-report',{start_date,end_date:'2026-05-02'})
  const seven=()=>read('2026-04-26')
  const first=await seven()
  assert.equal(first.data.length,7)
  api.reset(false)
  const month=await read('2026-04-03')
  assert.equal(month.data.length,30)
  assert.deepEqual(month.data.slice(-7),first.data)
  assert.deepEqual(calls.map(c=>c.slice(1)),[['2026-04-26','2026-05-02'],['2026-04-19','2026-04-25'],
    ['2026-04-12','2026-04-18'],['2026-04-05','2026-04-11'],['2026-04-03','2026-04-04']])
  api.reset(false)
  assert.deepEqual(await seven(),first)
  assert.match(el.textContent,/复用 7 天/)
  assert.equal(calls.length,5)
  t.mock.timers.tick(20000)
  await Promise.all([seven(),seven()])
  assert.equal(calls.length,6)
  assert.deepEqual(calls.at(-1).slice(1),['2026-05-02','2026-05-02'])
  t.mock.timers.tick(280000)
  await seven()
  assert.deepEqual(calls.at(-1).slice(1),['2026-04-30','2026-05-02'])
  api.reset()
  await seven()
  assert.deepEqual(calls.at(-1),calls[0])
  t.mock.timers.tick(1800000)
  await seven()
  assert.equal(calls.length,9)
  assert.deepEqual(calls.at(-1),calls[0])
})
test('invalidated, partial and incomplete pages never poison subsequent ranges',async t=>{
  const api=await clientModules(t)('lib/api.js')
  globalThis.document={getElementById:()=>({})}
  t.after(()=>delete globalThis.document)
  let release,started
  const ready=new Promise(r=>{started=r})
  let n=0
  t.mock.method(globalThis,'fetch',async()=>{
    n++
    if(n===1)await new Promise(r=>{release=r;started()})
    if(n===4)return Response.json({error:'失败'},{status:503})
    return Response.json({rows:[],queried_at:'2026-01-01T01:01:01+08:00',unavailable:n===2?['heart']:[],next_offset:n===3?400:null})
  })
  const read=()=>api.get('/api/annual-report')
  const pending=read()
  await ready
  api.reset(false)
  release()
  assert.equal((await pending).ok,false)
  assert.equal((await read()).ok,true)
  assert.equal((await read()).ok,false)
  api.reset(false)
  await read()
  await read()
  assert.equal(n,5)
})
