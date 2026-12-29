import {test} from 'node:test'
import assert from 'node:assert/strict'
import worker, {region} from './worker.mjs'
const base = {qr:'https://account.xiaomi.com/qr',lp:'https://account.xiaomi.com/poll'}
test('only a consistent CN ticket passes',()=>{
  for(const [dc,result] of [['cn','cn'],['us','mismatch'],['ak','unknown'],['','unknown']])
    assert.equal(region({...base,dc}),result)
  assert.equal(region({...base,dc:'cn',lp:base.lp+'?dc=us'}),'conflict')
  for(const qr of ['http://account.xiaomi.com','https://xiaomi.com.example.org','https://a@account.xiaomi.com'])
    assert.throws(()=>region({...base,qr,dc:'cn'}))
})
test('browser and unmarked calls cannot trigger the service probe',async()=>{
  for(const headers of [{},{'X-Probe':'1',Origin:'https://example.org'},{'X-Probe':'1','oai-authenticated-user-id':'test'}]){
    const response=await worker.fetch(new Request('https://example.org/probe',{method:'POST',headers}),{ENROLL_KEY:'test'})
    assert.equal(response.status,403)
  }
})
test('preflight outputs only coarse status and never follows a redirect',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls.push({url,opts})
    return Response.json({_sign:'hidden',code:2,message:'private'},{status:calls.length===1?200:401})
  })
  const response=await worker.fetch(new Request('https://example.org/paths',{method:'POST',headers:{'X-Probe':'1'}}),{ENROLL_KEY:'test'})
  assert.deepEqual(await response.json(),{account:{http:200,code:2,challenge:true},healthCN:{http:401,code:2}})
  assert.equal(calls.length,2)
  for(const {opts} of calls) {
    assert.equal(opts.redirect,'manual')
    assert.equal(new Headers(opts.headers).has('cookie'),false)
  }
  assert.equal(calls[1].opts.body,'')
})

import {signedForm,trusted,shanghai,pages,summary,verify} from './cloud.mjs'
test('wire output agrees with the Python adapter for an empty object',async()=>{
  const seq=n=>Uint8Array.from({length:n},(_,i)=>i)
  const {form}=await signedForm(seq(16),seq(12),{})
  assert.equal(form.get('data'),'Gmg=')
  assert.equal(form.get('signature'),'UO+F/C0sFE+VapHJFvFOGZ5C8QE=')
})
test('reject non-Xiaomi and ambiguous redirect targets',()=>{
  assert.equal(trusted('https://sts.io.mi.com/sts').hostname,'sts.io.mi.com')
  for(const u of ['http://account.xiaomi.com','https://xiaomi.com.example.net','https://a@account.xiaomi.com','https://bad.io.mi.com:8000','https://account.xiaomi.com\\@example.org'])
    assert.throws(()=>trusted(u))
})
test('Shanghai midnight and empty data',()=>{
  const midnight=Date.parse('2026-12-29T00:00:00+08:00')
  assert.equal(shanghai(midnight),midnight/1000)
  assert.equal(shanghai(midnight-1),midnight/1000-86400)
  assert.ok(Object.values(summary({steps:[],heart_rate:[],weight:[]},0,0)).flat().every(x=>x===null))
})
test('require explicit end of pagination',async()=>{
  await assert.rejects(pages(async()=>({data_list:[]})))
  await assert.rejects(pages(async()=>({data_list:[],has_more:true,next_key:'same'})))
  assert.deepEqual(await pages(async()=>({data_list:[],has_more:false})),[])
})
test('empty vault and invalid enrollment stop before login',async t=>{
  const env={BUCKET:{get:async()=>null}}
  const spy=t.mock.method(globalThis,'fetch',async()=>{throw Error()})
  for(const [route,state] of [['verify','empty'],['enroll','size']]){
    const req=new Request('https://example.org/'+route,{method:'POST'})
    assert.deepEqual(await verify(req,env),{state})
  }
  assert.equal(spy.mock.callCount(),0)
})

import {wire,read} from './cloud.mjs'
test('one enrollment, conditional vault, fresh exchange and three empty reads',async t=>{
  const text=new TextEncoder()
  const secret=crypto.getRandomValues(new Uint8Array(32))
  const key=await crypto.subtle.importKey('raw',secret,'AES-GCM',false,['encrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const plaintext=JSON.stringify({uid:'1',token:'fixture',at:Date.now()})
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:text.encode('enroll-v1')},key,text.encode(plaintext))
  const body=Buffer.concat([iv,new Uint8Array(cipher)])
  const enroll=()=>new Request('https://example.org/enroll',{method:'POST',body,headers:{'content-type':'application/octet-stream','content-length':String(body.length)}})
  let saved,uid=2
  const env={ENROLL_KEY:Buffer.from(secret).toString('base64'),VAULT_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
    BUCKET:{get:async()=>saved,put:async(_,data,options)=>{
      assert.equal(options.onlyIf.etagDoesNotMatch,'*')
      assert.ok(!Buffer.from(data).includes('fixture'))
      saved={arrayBuffer:async()=>data.buffer,etag:'first'}
      return saved
    }}}
  const service='https://account.xiaomi.com/pass/serviceLogin'
  const cn='https://hlth.io.mi.com/app/v1/data/get_fitness_data_by_time'
  const run=req=>verify(req,env,'test',service,cn)
  const mock=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url===service) return new Response('&&&START&&&'+JSON.stringify({code:0,userId:uid,passToken:'fixture',
      ssecurity:Buffer.from(secret).toString('base64'),location:'https://sts.io.mi.com/sts'}))
    if(url!==cn) return new Response('',{headers:{'Set-Cookie':'sample=value; Secure'}})
    const form=new URLSearchParams(opts.body)
    const nonce=Buffer.from(form.get('_nonce'),'base64')
    const {key}=await signedForm(secret,nonce,{})
    const empty={code:0,result:{data_list:[],has_more:false}}
    return new Response(Buffer.from(wire(key,text.encode(JSON.stringify(empty)))).toString('base64'))
  })
  assert.deepEqual(await run(enroll()),{state:'identity'})
  assert.equal(saved,undefined)
  uid=1
  assert.deepEqual(await run(enroll()),{state:'saved'})
  assert.deepEqual(await run(enroll()),{state:'occupied'})
  const req=new Request('https://example.org/verify',{method:'POST'})
  assert.deepEqual(await run(req),{state:'read',steps:false,heart:false,weight:false,fat:false})
  assert.equal(mock.mock.callCount(),8)
  env.VAULT_KEY=env.ENROLL_KEY
  assert.deepEqual(await run(req),{state:'vault-failed'})
  assert.equal(mock.mock.callCount(),8)
})

import {dashboard,shell} from './dashboard.mjs'
test('dashboard and MCP require owner, discovery is read-only',async()=>{
  const env={OWNER_EMAIL:'owner@example.org'}
  const owner={'oai-authenticated-user-id':'test','oai-authenticated-user-email':env.OWNER_EMAIL}
  let calls=0
  const load=async()=>{calls++;return null}
  const call=(method,headers={},params={})=>dashboard(new Request('https://example.org/mcp',{method:'POST',headers,
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),env,load).then(r=>r.json())
  assert.equal((await call('tools/list')).result.tools[0].annotations.readOnlyHint,true)
  assert.equal((await call('server/discover')).result.supportedVersions[0],'2026-07-28')
  const name='read_daily_health'
  assert.equal((await call('tools/call',{},{name})).error.code,-32001)
  assert.equal((await call('tools/call',owner,{name:'write'})).error.code,-32602)
  assert.equal((await dashboard(new Request('https://example.org/'),env,load)).status,403)
  assert.equal((await dashboard(new Request('https://example.org/summary',{method:'POST',headers:owner}),env,load)).status,404)
  assert.equal(calls,0)
  assert.ok((await call('tools/call',owner,{name})).result.isError)
  assert.equal(calls,1)
  const page=await shell().text()
  assert.doesNotMatch(page,/OWNER_EMAIL|passToken|VAULT_KEY|example.org/)
  new Function(page.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1])
})

import live from './live.mjs'
test('daily deployment rejects setup routes even with an old environment',async()=>{
  for(const route of ['enroll','paths','probe']){
    const res=await live.fetch(new Request('https://example.org/'+route,{method:'POST',headers:{'X-Probe':'1'}}),{ENROLL_KEY:'fixture'})
    assert.equal(res.status,404)
  }
})

test('transient data reads retry once with fresh signature, never on denial or throttling',async t=>{
  const session={secret:new Uint8Array(32),agent:'test',cookie:'fixture'}
  const run=()=>read(session,'steps',0,10,'https://hlth.io.mi.com/')
  let status
  const attempts=[]
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    attempts.push(new URLSearchParams(opts.body).get('_nonce'))
    if(!status)throw new DOMException('timeout','TimeoutError')
    return new Response(null,{status})
  })
  for(status of [0,502,503,504,401,403,429,500]){
    attempts.length=0
    await assert.rejects(run())
    assert.equal(attempts.length,[0,502,503,504].includes(status)?2:1)
    assert.equal(new Set(attempts).size,attempts.length)
  }
})
