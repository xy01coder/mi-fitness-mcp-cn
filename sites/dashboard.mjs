import {domains,validQuery} from './health.mjs'
const privateHeaders={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'}
const respond=(v,status=200)=>Response.json(v,{headers:privateHeaders,status})
function localTime(seconds){
  if(seconds===null) return null
  return new Date((seconds+28800)*1000).toISOString().slice(0,16).replace('T',' ')
}
function report(r){
  return {time_zone:'Asia/Shanghai',queried_at:localTime(r.now),steps:r.steps,
    heart_rate_min_bpm:r.min,heart_rate_max_bpm:r.max,
    latest_measurement_at:localTime(r.weighed),weight_kg:r.kg,body_fat_percent:r.fat}
}
const tool={name:'read_daily_health',description:'只读查询小米运动健康。北京时间今日步数和心率范围，近七天最新一次体重与同次体脂率。称重以实际时间为准，不得把历史称重当作当天测量。缺项为 null。',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true}}
const historyTool={
  name:'read_health_range',description:'只读查询北京时间最多七天，daily 为每日统计，activity 半小时活动、heart 心率与静息、body 体成分、sleep 睡眠、workouts 运动、spo2 血氧、stress 压力、events 异常心跳。按 next_offset 继续，缺测为 null，unavailable 为未成功解析的类别。历史测量不得作为今日值。',
  inputSchema:{type:'object',required:['category','start_date','end_date'],additionalProperties:false,
    properties:{category:{type:'string',enum:['daily',...Object.keys(domains)]},
      start_date:{type:'string',format:'date'},end_date:{type:'string',format:'date'},
      offset:{type:'integer',minimum:0,maximum:1000000}}},
  annotations:tool.annotations
}
async function safeLoad(load,args){
  try{return {data:await load(args)}}catch(e){
    const reasons=new Map([
      ['auth','小米认证失败，请本人检查授权。'],
      ['pagination','分页未完成，请缩短日期范围重试。'],
      ['timeout','网络超时，请稍后刷新。'],
      ['limited','请求受限，请稍后再试。'],
      ['conflict','授权状态刚刚更新，请刷新重试。'],
      ['exchange','小米会话交换未完成，请稍后再试。'],
      ['cloud','小米云端响应异常，请稍后再试。']
    ])
    return {error:reasons.get(e.message)??unavailable}
  }
}
const unavailable='暂时无法读取小米云。请稍后刷新，若持续失败请检查授权。'
async function rpc(req,owner,load) {
  let msg
  try{msg=await req.json()}catch{}
  const id=typeof msg?.id==='string'||Number.isSafeInteger(msg?.id)?msg.id:null
  const reply=result=>respond({jsonrpc:'2.0',id,result})
  const error=(code,message)=>respond({jsonrpc:'2.0',id,error:{code,message}})
  if(msg?.jsonrpc!=='2.0') return error(-32600,'Invalid request')
  const capabilities={tools:{}}
  if(msg.method==='server/discover') return reply({supportedVersions:['2026-07-28'],capabilities})
  if(msg.method==='initialize') return reply({protocolVersion:'2025-06-18',serverInfo:{name:'daily-health',version:'1.0.0'},capabilities})
  if(msg.method==='notifications/initialized') return new Response(null,{status:202})
  if(msg.method==='tools/list') return reply({tools:[tool,historyTool]})
  if(msg.method!=='tools/call') return error(-32601,'Method not found')
  if(!owner) return error(-32001,'Forbidden')
  const args=msg.params?.arguments??{}
  const range=msg.params?.name===historyTool.name
  if(range?!validQuery(args):msg.params?.name!==tool.name||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length)
    return error(-32602,'Invalid parameters')
  const {data,error:reason}=await safeLoad(load,range?args:undefined)
  return reply({isError:!data,content:[{type:'text',text:data?JSON.stringify(range?data:report(data)):reason??unavailable}]})
}

export async function dashboard(req,env,load,assets=null) {
  const {pathname,origin}=new URL(req.url)
  const owner=!!env.OWNER_EMAIL && !!req.headers.get('oai-authenticated-user-id') &&
    req.headers.get('oai-authenticated-user-email')?.toLowerCase()===env.OWNER_EMAIL
  if(req.headers.has('origin')&&req.headers.get('origin')!==origin)return respond({},403)
  if(req.method==='POST' && pathname==='/mcp') return rpc(req,owner,load)
  if(!owner) return respond({error:'仅限站主访问'},403)
  if(req.method==='GET' && pathname==='/') return shell(!!assets)
  if(assets && req.method==='GET' && pathname.startsWith('/dashboard/')){
    const file=pathname.slice('/dashboard/'.length)||'index.html'
    if(!Object.hasOwn(assets,file))return respond({},404)
    const type={html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml'}[file.split('.').pop()]
    return new Response(assets[file],{headers:{...privateHeaders,'Content-Type':type+'; charset=utf-8',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}})
  }
  if(req.method==='POST' && pathname==='/health' && req.headers.get('origin')===origin &&
    req.headers.get('X-Read')==='range'){
    const args=await req.json().catch(()=>null)
    if(!validQuery(args))return respond({error:'日期或类别无效'},400)
    const {data,error}=await safeLoad(load,args)
    return data?respond(data):respond({error:error??unavailable},503)
  }
  if(req.method==='POST' && pathname==='/summary' && req.headers.get('origin')===origin &&
     req.headers.get('X-Read')==='today'){
    const {data:r,error}=await safeLoad(load)
    return r?respond({...report(r),hourly:r.hourly}):respond({error:error??unavailable},503)
  }
  return respond({},404)
}

export function shell(full=false){
  const nonce=crypto.randomUUID().replaceAll('-','')
  return new Response(`<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>今日运动健康</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#edf3f7;color:#132f48;font:16px/1.5 system-ui,"PingFang SC",sans-serif}
main{max-width:980px;margin:auto;padding:5vh 5vw 3rem}
header,section,footer,.row{display:flex;align-items:center;justify-content:space-between;gap:1rem}
h1{font-size:1.5rem;letter-spacing:.03em;margin:0}h2,p{margin:0}h2{font-size:1rem;font-weight:600}
small,footer{font-size:.89rem;color:#496478}button{font:inherit;border:1px solid #b5c7d5;border-radius:30px;padding:.5rem 1.1rem;color:inherit;background:white;cursor:pointer}
button:disabled{opacity:.6;cursor:wait}button:focus-visible{outline:3px solid #007a76}
article{margin-top:1.6rem;padding:clamp(20px,4vw,38px);background:#103c50;color:white;border-radius:28px}
article small{color:#c1dae4}b{font:600 clamp(2rem,5vw,3.25rem)/1.25 "Avenir Next",system-ui;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
article b{font-size:clamp(3.4rem,9vw,6rem);color:#8cf1c9}
svg{display:block;width:100%;height:142px;margin:1rem 0 .4rem}
section{align-items:stretch;margin:1rem 0}section>div{background:white;border-radius:22px;padding:1.6rem;flex:1;min-width:0}
section b{display:block;margin-top:.7rem}section h2{color:#496478}section>div:first-child b{color:#b33c55}
footer{flex-wrap:wrap}#status{margin-top:.4rem;color:#496478;font-size:.93rem}
@media(max-width:740px){main{padding:1.5rem 1rem}section{display:grid;grid-template-columns:1fr 1fr;gap:.7rem}section>div{padding:1.1rem}section>div:first-child{grid-column:1/-1}section b{font-size:2.05rem}article .row{gap:.4rem}article small{font-size:.86rem}svg{height:108px}}
</style></head><body><main>
<header><h1>今日运动健康</h1>${full?'<a href="/dashboard/">完整看板</a>':''}<button id="refresh">刷新</button></header>
<p id="status" role="status">正在读取小米云…</p>
<article><div class="row"><h2>今日步数</h2><small id="detail">每小时步数</small></div>
<b id="steps">—</b> 步
<svg id="chart" viewBox="0 0 480 120" preserveAspectRatio="none" role="img" aria-label="每小时步数分布"></svg>
<div class="row"><small>00</small><small>06</small><small>12</small><small>18</small><small>24 时</small></div></article>
<section><div><h2>今日心率范围</h2><b id="hr">—</b><small>次 / 分钟</small></div>
<div><h2>最近体重</h2><b id="kg">—</b><small>千克</small></div>
<div><h2>同次体脂率</h2><b id="fat">—</b><small>百分比</small></div></section>
<footer><span id="when">近七天最近一次称重</span><span>小米运动健康 · 北京时间</span></footer>
</main><script nonce="${nonce}">
const el=id=>document.getElementById(id)
const show=(id,value)=>el(id).textContent=value??'—'
function plot(hours){
  const peak=Math.max(...hours)
  const svg=el('chart')
  svg.replaceChildren()
  show('detail',peak?hours.indexOf(peak)+' 时最活跃 · '+peak+' 步':'每小时步数')
  hours.forEach((n,i)=>{
    const bar=document.createElementNS(svg.namespaceURI,'rect')
    const h=n?Math.max(4,n/peak*116):2
    for(const [k,v] of Object.entries({x:i*20+3,y:120-h,width:14,height:h,rx:5,fill:n?'#8cf1c9':'#62889a'}))bar.setAttribute(k,v)
    const title=document.createElementNS(svg.namespaceURI,'title')
    title.textContent=i+' 时 · '+(n===null?'无记录':n+' 步')
    bar.append(title);svg.append(bar)
  })
}
async function refresh(){
  const button=el('refresh')
  if(button.disabled)return
  button.disabled=true
  show('status','正在读取小米云…')
  try{
    const res=await fetch('/summary',{method:'POST',headers:{'X-Read':'today'},cache:'no-store',redirect:'error'})
    if(!res.ok)throw Error()
    const r=await res.json()
    plot(r.hourly)
    show('steps',r.steps?.toLocaleString('zh-CN'))
    show('hr',r.heart_rate_min_bpm==null?null:r.heart_rate_min_bpm+'–'+r.heart_rate_max_bpm)
    show('kg',r.weight_kg)
    show('fat',r.body_fat_percent==null?null:r.body_fat_percent+'%')
    show('when',r.latest_measurement_at?'称重时间 '+r.latest_measurement_at:'近七天无称重记录')
    show('status',r.queried_at+' 查询 · 缺项显示为 —')
  }catch{
    for(const id of ['steps','hr','kg','fat','when','detail'])show(id,null)
    el('chart').replaceChildren()
    show('status','${unavailable}')
  }finally{button.disabled=false}
}
el('refresh').onclick=refresh
refresh()
</script></body></html>`,{headers:{...privateHeaders,'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}})
}
