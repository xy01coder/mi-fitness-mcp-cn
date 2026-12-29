import {addDays,todayStr} from './format.js'
import {state} from '../state.js'
import * as stats from './stats.js'

const routes={'/api/activity-samples':'activity','/api/heart-rate':'heart','/api/body-measurements':'body',
  '/api/sleep':'sleep','/api/workouts':'workouts','/api/spo2':'spo2','/api/stress':'stress','/api/abnormal-heart-beat':'events'}
const cache=new Map()
const unavailable=new Set()
let chain=Promise.resolve(),generation=0,failure=null
const status=text=>document.getElementById('status').textContent=text
export function reset(clear=true){
  if(clear)cache.clear()
  unavailable.clear()
  failure=null
  generation++
}
if(typeof window!=='undefined'){
  window.addEventListener('pagehide',()=>reset())
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
}
function active(epoch){
  if(epoch!==generation)throw Error('已切换日期')
  if(failure)throw failure
}
// The overview and trends already share the same in-memory daily rows.
export function seedCache(){}
async function fetchWindow(category,start_date,end_date,epoch){
  const body={category,start_date,end_date},rows=[]
  let queried,complete=true
  do{
    active(epoch)
    status('正在读取 '+start_date+' 至 '+end_date+' …')
    const response=await fetch('/health',{method:'POST',cache:'no-store',redirect:'error',
      headers:{'X-Read':'range','Content-Type':'application/json'},body:JSON.stringify(body)})
    const page=await response.json()
    if(!response.ok)throw Error(page.error||'无法读取，请检查授权后刷新。')
    if(epoch!==generation)throw Error('已切换日期')
    queried??=page.queried_at
    if(page.unavailable.length)complete=false
    for(const key of page.unavailable)unavailable.add(key)
    rows.push(...page.rows)
    body.offset=page.next_offset
  }while(body.offset!=null)
  return {rows,queried,complete}
}
// Serialize cache planning with reads so overlapping callers never race to fill a day.
async function collect(category,start,end,epoch){
  active(epoch)
  const today=todayStr(),recent=addDays(today,-2),now=Date.now()
  const key=d=>category+'/'+d
  for(const [k,item] of cache){
    if(item.until<=now||item.at>now||item.today!==today)cache.delete(k)
  }
  const parts=[],times=[],misses=[]
  let hits=0
  for(let b=end;b>=start;){
    const hit=cache.get(key(b))
    if(hit){
      parts.push(hit.rows)
      times.push(hit.queried)
      hits++
      b=addDays(b,-1)
      continue
    }
    const dates=[b]
    let a=b
    while(a>start&&dates.length<7){
      const prev=addDays(a,-1)
      if(cache.has(key(prev)))break
      dates.push(prev)
      a=prev
    }
    misses.push({a,b,dates,index:parts.length})
    parts.push(null)
    b=addDays(a,-1)
  }
  for(const {a,b,dates,index} of misses){
    const {rows,queried,complete}=await fetchWindow(category,a,b,epoch)
    active(epoch)
    parts[index]=rows
    times.push(queried)
    if(!complete)continue
    const at=Date.now()
    for(const d of dates){
      const ttl=d===today?20000:d>=recent?300000:1800000
      cache.set(key(d),{rows:rows.filter(r=>r.date===d),queried,at,today,until:at+ttl})
      if(cache.size>1100)cache.delete(cache.keys().next().value)
    }
  }
  const clock=s=>s.slice(5,19).replace('T',' ')
  times.sort()
  const span=times.length?clock(times[0])+(times.at(-1)!==times[0]?' 至 '+clock(times.at(-1)):''):''
  status('最近查询 '+start.slice(5)+' 至 '+end.slice(5)+' · '+(hits?'复用 '+hits+' 天 · ':'')+'云端查询时间 '+span+
    (unavailable.size?' · 部分类别解析失败，统计可能不全。'+[...unavailable].join('、'):' · 缺测显示为 —'))
  return parts.reverse().flat()
}
function load(category,start,end,epoch){
  const task=chain.then(()=>collect(category,start,end,epoch))
  chain=task.catch(error=>{
    if(epoch===generation){
      cache.clear()
      failure??=error
    }
  })
  return task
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
