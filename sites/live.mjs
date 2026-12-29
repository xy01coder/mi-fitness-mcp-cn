import {queryHealth} from './health.mjs'
import {verify} from './cloud.mjs'
import {dashboard} from './dashboard.mjs'

// Daily deployment: no QR, enrollment, password, or preflight routes.
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const login = 'https://account.xiaomi.com/pass/serviceLogin?_json=true&sid=miothealth'
const cnRead = 'https://hlth.io.mi.com/app/v1/data/get_fitness_data_by_time'
export default {
  async fetch(req,env) {
    const route=new URL(req.url).pathname
    if(route==='/verify' && req.method==='POST' && req.headers.get('X-Probe')==='1' &&
       !req.headers.has('origin') && !req.headers.has('oai-authenticated-user-id')){
      const state=await verify(req,env,agent,login,cnRead)
      return Response.json({...state,ownerConfigured:!!env.OWNER_EMAIL},{headers:{'Cache-Control':'no-store'}})
    }
    if(!route.startsWith('/dashboard/') && !['/','/summary','/mcp','/health'].includes(route)) return new Response(null,{status:404})
    return dashboard(req,env,async q=>{
      const response=await verify(req,env,agent,login,cnRead,q?read=>queryHealth(read,q):true)
      if(response.result)return response.result
      if(/^(login-rejected|identity|.*-http-40[13])$/.test(response.state))throw Error('auth')
      if(['limit','page','cursor'].includes(response.state))throw Error('pagination')
      if(response.state.endsWith('-timeout'))throw Error('timeout')
      if(response.state.endsWith('-http-429'))throw Error('limited')
      if(response.state==='conflict')throw Error('conflict')
      if(/^(login-|session|exchange-)/.test(response.state))throw Error('exchange')
      if(/^(read-|.*-http-|.*-rejected)/.test(response.state))throw Error('cloud')
      throw Error('unavailable')
    },typeof siteAssets==='undefined'?null:siteAssets)
  }
}
