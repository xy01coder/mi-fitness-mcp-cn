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
    const response=await worker.fetch(new Request('https://example.org/probe',{method:'POST',headers}),{})
    assert.equal(response.status,403)
  }
})
