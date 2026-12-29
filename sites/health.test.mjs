import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validQuery,normalize,queryHealth,domains} from './health.mjs'
import {dashboard} from './dashboard.mjs'
const start=Date.parse('2025-01-01T00:00:00+08:00')/1000
const q={category:'daily',start_date:'2025-01-01',end_date:'2025-01-02'}
const row=(value,time=start,sid='a')=>({value:JSON.stringify(value),time,sid})
const input={
  steps:[row({steps:1}),row({steps:1}),row({steps:0},start+1800),row({steps:2,distance:5,calories:4},start,'b')],
  calories:[row({calories:7})],heart_rate:[row({bpm:70}),row({bpm:90},start+1)],resting_heart_rate:[row({bpm:50})],
  sleep:[row({bedtime:start-3600,wake_up_time:start,items:[{state:2,start_time:start-3600,end_time:start}]})],
  weight:[row({weight:60,body_fat_rate:23,uid:'secret'}),row({weight:61},start+1)],
  workouts:[row({duration:600,total_steps:9})],spo2:[row({value:99})],stress:[row({score:0})],
  abnormal_heart_beat:[row({end_time:start+30})]
}
test('strict range and category allowlist',()=>{
  assert.ok(validQuery(q))
  for(const bad of [{category:'constructor'},{category:'__proto__'},{offset:-1},{end_date:'2025-01-08'},
    {start_date:'2024-02-30'},{end_date:'2024-12-31'},{key:'steps'},{end_date:'2099-01-01'}])
    assert.equal(validQuery({...q,...bad}),false)
})
test('all eight domains, duplicate sources, no historical carry or invented zeros',async()=>{
  const {rows:[a,b]}=await queryHealth(async k=>input[k],q)
  assert.deepEqual(Object.keys(a.counts),Object.keys(domains))
  assert.deepEqual([a.steps,a.distance_m,a.active_kcal,a.avg_heart_rate,a.resting_heart_rate],[2,5,7,80,50])
  assert.deepEqual([a.total_sleep_minutes,a.spo2,a.stress,a.workout_minutes,a.counts.events],[60,99,0,10,1])
  assert.equal(a.body_fat_pct,null)
  assert.equal(b.steps,null)
  assert.equal(b.weight_kg,null)
  for(const category of Object.keys(domains)){
    const result=await queryHealth(async k=>input[k],{...q,category})
    assert.ok(result.total)
    assert.doesNotMatch(JSON.stringify(result),/secret|sid|uid/)
  }
})
test('sleep gap, unknown stages, overlap and future filtering',async()=>{
  const sleep=[...input.sleep,row({bedtime:start-900,wake_up_time:start+60,awake_duration:1,
    items:[{state:8,start_time:start-900,end_time:start+60}]})]
  const r=normalize('sleep',{sleep},start,start+60)
  assert.deepEqual(r[1].stages,[])
  assert.equal(r[1].is_nap,null)
  assert.equal(normalize('sleep',{sleep},start,start).length,1)
  const daily=await queryHealth(async k=>k==='sleep'?sleep:[],q)
  assert.equal(daily.rows[0].overlap_excluded,1)
  assert.equal(daily.rows[0].total_sleep_minutes,60)
})
test('sample continuation and incomplete requests',async()=>{
  const read=async k=>k==='heart_rate'?Array.from({length:401},(_,i)=>row({bpm:70},start+i)):[]
  const args={...q,category:'heart'}
  const first=await queryHealth(read,args)
  assert.equal(first.next_offset,400)
  assert.equal((await queryHealth(read,{...args,offset:400})).rows.length,1)
  await assert.rejects(queryHealth(async()=>{throw Error('cursor')},q))
})
test('range HTTP and MCP validate before cloud access, errors redact details',async()=>{
  const origin='https://example.org',env={OWNER_EMAIL:'a@example.org'}
  const owner={'oai-authenticated-user-id':'a','oai-authenticated-user-email':env.OWNER_EMAIL}
  let count=0
  const load=async args=>{count++;return queryHealth(async k=>input[k],args)}
  const request=(path,headers,body,fn=load)=>dashboard(new Request(origin+path,{method:'POST',headers,body:JSON.stringify(body)}),env,fn)
  const headers={...owner,origin,'X-Read':'range'}
  assert.equal((await request('/health',{...headers,origin:'https://evil.example'},q)).status,404)
  assert.equal((await request('/health',{},q)).status,403)
  const call={jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'read_health_range',arguments:q}}
  assert.equal((await (await request('/mcp',{},call)).json()).error.code,-32001)
  assert.equal(count,0)
  const data=await (await request('/health',headers,q)).json()
  const result=(await (await request('/mcp',owner,call)).json()).result
  assert.deepEqual(JSON.parse(result.content[0].text).rows,data.rows)
  const fail=await request('/mcp',owner,call,async()=>{throw Error('private')})
  assert.doesNotMatch(await fail.text(),/private/)
})
