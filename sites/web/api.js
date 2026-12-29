import {addDays,daysBetween} from './format.js'
import {state} from '../state.js'
import * as stats from './stats.js'

const routes={'/api/activity-samples':'activity','/api/heart-rate':'heart','/api/body-measurements':'body',
  '/api/sleep':'sleep','/api/workouts':'workouts','/api/spo2':'spo2','/api/stress':'stress','/api/abnormal-heart-beat':'events'}
const cache=new Map()
const unavailable=new Set()
let chain=Promise.resolve(),generation=0,failure=null
const status=text=>document.getElementById('status').textContent=text
export function reset(){cache.clear();unavailable.clear();failure=null;generation++}
// The overview and trends already share the same in-memory daily rows.
export function seedCache(){}
async function fetchWindow(category,start_date,end_date,epoch){
  const body={category,start_date,end_date},rows=[]
  do{
    if(epoch!==generation)throw Error('已切换日期')
    if(failure)throw failure
    status('正在读取 '+start_date+' 至 '+end_date+' …')
    const response=await fetch('/health',{method:'POST',cache:'no-store',redirect:'error',
      headers:{'X-Read':'range','Content-Type':'application/json'},body:JSON.stringify(body)})
    const page=await response.json()
    if(!response.ok)throw Error(page.error||'无法读取，请检查授权后刷新。')
    if(epoch!==generation)throw Error('已切换日期')
    for(const key of page.unavailable)unavailable.add(key)
    rows.push(...page.rows)
    body.offset=page.next_offset
    status('查询于 '+page.queried_at.slice(0,16).replace('T',' ')+(unavailable.size?' · 部分类别解析失败，统计可能不全。'+[...unavailable].join('、'):' · 缺测显示为 —'))
  }while(body.offset!=null)
  return rows
}
function windowRows(category,start,end,epoch){
  const key=[category,start,end].join('/')
  if(!cache.has(key)){
    const task=chain.then(()=>fetchWindow(category,start,end,epoch))
    chain=task.catch(error=>{if(epoch===generation)failure??=error})
    cache.set(key,task)
  }
  return cache.get(key)
}
async function load(category,start,end,epoch){
  const rows=[]
  for(let b=end;b>=start;){
    if(epoch!==generation)throw Error('已切换日期')
    const a=daysBetween(start,b)>6?addDays(b,-6):start
    rows.unshift(await windowRows(category,a,b,epoch))
    b=addDays(a,-1)
  }
  return rows.flat()
}
export async function get(path,p={}){
  const epoch=generation
  const start=p.start_date??state.range.start,end=p.end_date??state.range.end
  const read=(category,a=start,b=end)=>load(category,a,b,epoch)
  try{
    if(routes[path])return {ok:true,data:await read(routes[path])}
    if(path==='/api/personal-insights')
      return {ok:true,data:stats.personal(await read('daily',addDays(end,-p.window),end),p.window)}
    const days=await read('daily')
    let data
    switch(path){
      case '/api/annual-report':data=days;break
      case '/api/summary':data=days.filter(d=>d.counts.activity);break
      case '/api/dashboard':data=stats.overview(days);break
      case '/api/metric-series':{
        const s=stats.series(days,p.metric,p.granularity,p.aggregation)
        return {ok:true,data:s.data,raw:{evidence:{[p.metric]:s.evidence}}}
      }
      case '/api/sleep-summary':data=stats.sleepSummary(days,await read('sleep'));break
      case '/api/gaps':data=stats.gaps(days);break
      case '/api/heart-rate-summary':data=stats.heart(days);break
      case '/api/records':data=stats.records(days,p.step_goal);break
      case '/api/report':data=stats.report(days,await read('daily',addDays(start,-days.length),addDays(start,-1)));break
      default:throw Error('不支持此查询')
    }
    return {ok:true,data}
  }catch(e){
    const error=e instanceof TypeError?'连接失败，请稍后刷新。':e.message
    if(epoch===generation)status(error)
    return {ok:false,error}
  }
}
