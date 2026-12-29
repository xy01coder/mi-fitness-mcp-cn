import {addDays,todayStr,parseDay} from './format.js'
const values=(days,key)=>days.map(d=>d[key]).filter(Number.isFinite)
const sum=a=>a.length?a.reduce((v,n)=>v+n,0):null
const avg=a=>a.length?sum(a)/a.length:null
const best=(days,k,sign=1)=>days.filter(d=>d[k]!=null).sort((a,b)=>sign*(b[k]-a[k]))[0]
const points=(days,k)=>days.filter(d=>d[k]!=null).map(d=>({date:d.date,value:d[k]}))
function weighted(days,key,n){
  const valid=days.filter(d=>d[key]!=null&&n(d))
  return valid.length?sum(valid.map(d=>d[key]*n(d)))/sum(valid.map(n)):null
}
export function series(days,key,gran='day',aggregation){
  const all=points(days,key)
  const data=gran==='day'?all:Array.from(Map.groupBy(all,p=>gran==='month'?p.date.slice(0,7)+'-01':
    addDays(p.date,-((parseDay(p.date).getDay()+6)%7))),([date,rows])=>({
      date,value:(aggregation==='sum'?sum:avg)(values(rows,'value'))
    }))
  const coverage={observed_days:all.length,missing_days:days.length-all.length,days_in_range:days.length}
  return {data,evidence:{coverage,data_through:all.at(-1)?.date,source:all.length?'cloud':'none',
    day_mean:avg(values(all,'value')),includes_in_progress_day:days.at(-1)?.date===todayStr()}}
}

function association(days,left,right,lag_days=0){
  const pairs=days.map((d,i)=>[d[left],days[i+lag_days]?.[right]]).filter(p=>p.every(Number.isFinite))
  const x=avg(pairs.map(p=>p[0])),y=avg(pairs.map(p=>p[1]))
  let a=0,b=0,c=0
  for(const [u,v] of pairs){a+=(u-x)**2;b+=(v-y)**2;c+=(u-x)*(v-y)}
  return {left,right,lag_days,pairs:pairs.length,reason:pairs.length<7?'few':!a||!b?'constant':null,
    pearson_r:pairs.length>=7&&a&&b?c/Math.sqrt(a*b):null}
}
export function personal(days,window){
  const last=days.at(-1),prior=days.slice(-window-1,-1)
  const evidence={},baseline={}
  for(const key of ['steps','sleep_minutes','stress','workout_minutes']){
    const e=series(prior,key).evidence
    evidence[key]={...e,start_date:prior[0]?.date??'—',end_date:prior.at(-1)?.date??'—'}
    const value=last[key],mean=e.coverage.observed_days>=7?e.day_mean:null
    const reason=last.date===todayStr()?'day_not_closed':value==null?'missing_current':mean==null?'insufficient_data':null
    baseline[key]={value,mean,delta_suppressed:reason,delta:reason?null:value-mean}
  }
  return {baseline,evidence,date:last.date,window,min_days:7,min_pairs:7,
    associations:[association(prior,'steps','sleep_minutes',1),association(prior,'stress','sleep_minutes')],
    note:'仅对有记录的日期配对，不表示因果关系。'}
}

export function overview(days){
  const last=days.at(-1),week=days.slice(-7),steps=values(week,'steps')
  const latest=k=>days.findLast(d=>d[k]!=null)?.[k]??null
  const lines={},evidence={}
  for(const key of ['steps','resting_heart_rate','sleep_minutes','total_sleep_minutes','spo2','stress']){
    const s=series(days,key)
    lines[key]=s.data
    evidence[key]=s.evidence
  }
  const weight=days.findLast(d=>d.weight_kg!=null)
  return {series:lines,evidence,total_sleep_series:lines.total_sleep_minutes,
    personal:personal(days,30),report:{metrics:{avg_daily_steps:avg(values(days,'steps')),
      min_spo2:best(days,'min_spo2',-1)?.min_spo2,avg_stress:avg(values(days,'stress'))}},
    overview:{today:last,date:last.date,resting_heart_rate:last.resting_heart_rate,
      latest_heart_rate:latest('latest_heart_rate'),latest_spo2:latest('latest_spo2'),latest_stress:latest('latest_stress'),
      latest_weight:weight&&{weight_kg:weight.weight_kg,timestamp:weight.measured_at},
      sleep_summary:{...last,has_sleep:!!last.counts.sleep,main_sleep_minutes:last.sleep_minutes,overlap_uncertain:last.overlap_excluded>0},
      last_7_days:{avg_steps:avg(steps),days_with_data:steps.length,missing_days:week.length-steps.length}}}
}
function clock(times){
  if(!times.length)return {}
  const angles=times.map(t=>(Number(t.slice(11,13))*60+Number(t.slice(14,16)))*Math.PI/720)
  const x=avg(angles.map(Math.cos)),y=avg(angles.map(Math.sin))
  if(Math.hypot(x,y)<1e-9)return {}
  const n=(Math.round(Math.atan2(y,x)*720/Math.PI)+1440)%1440
  const sd=Math.sqrt(-2*Math.log(Math.min(1,Math.hypot(x,y))))*720/Math.PI
  return {text:[Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':'),sd}
}
export function sleepSummary(days,sessions){
  const main=sessions.filter(r=>r.is_nap===false&&!r.overlap_excluded)
  const bed=clock(main.map(r=>r.start_at)),wake=clock(main.map(r=>r.end_at))
  const parts={}
  for(const d of days)for(const [k,n] of Object.entries(d.stage_minutes))parts[k]=(parts[k]??0)+n
  const total=sum(Object.values(parts))
  return {daily:points(days,'sleep_minutes'),daily_total:points(days,'total_sleep_minutes'),
    nights:values(days,'sleep_minutes').length,total_sleep_days:values(days,'total_sleep_minutes').length,
    avg_total_sleep_minutes:avg(values(days,'total_sleep_minutes')),avg_asleep_minutes:avg(values(days,'sleep_minutes')),
    avg_score:avg(values(days,'sleep_score')),avg_bedtime:bed.text,avg_wake_time:wake.text,bedtime_variability_minutes:bed.sd,
    total_overlap_excluded:sum(values(days,'overlap_excluded')),
    total_stage_share_pct:Object.fromEntries(Object.entries(parts).map(([k,n])=>[k,total?100*n/total:null]))}
}
export function records(days,step_goal){
  const low=best(days,'resting_heart_rate',-1),score=best(days,'sleep_score')
  const weight=best(days,'weight_kg',-1)
  const top=(k,field)=>best(days.map(d=>d[k]).filter(Boolean),field)
  let streak=0,longest=0
  for(const d of days){streak=d.steps>=step_goal?streak+1:0;longest=Math.max(longest,streak)}
  return {step_goal,most_steps_day:best(days,'steps'),longest_workout:top('longest_workout','duration_minutes'),
    farthest_workout:top('farthest_workout','distance_m'),most_calories_workout:top('most_calories_workout','calories_kcal'),
    best_sleep_score:score&&{sleep_score:score.sleep_score,start_at:score.date},
    lowest_resting_heart_rate:low&&{bpm:low.resting_heart_rate,timestamp:low.date},
    lowest_weight:weight&&{weight_kg:weight.weight_kg,timestamp:weight.measured_at},
    longest_goal_streak_days:longest,current_goal_streak_days:streak}
}
export function gaps(days){
  return Object.keys(days[0].counts).filter(k=>days.every(d=>k in d.counts)).map(key=>{
    const gaps=[]
    let missing_days=0
    for(const d of days){
      if(d.counts[key])continue
      missing_days++
      const last=gaps.at(-1)
      if(last&&addDays(last.end_date,1)===d.date){last.days++;last.end_date=d.date}
      else gaps.push({days:1,start_date:d.date,end_date:d.date})
    }
    return {data_type:({activity:'daily_activity',heart:'heart_rate'})[key]??key,
      gaps,days_in_range:days.length,days_with_data:days.length-missing_days,missing_days}
  })
}
export function heart(days){
  const zones={}
  for(const d of days)for(const [k,n] of Object.entries(d.zone_samples))zones[k]=(zones[k]??0)+n
  const mean=weighted(days,'avg_heart_rate',d=>d.heart_samples)
  return {zone_samples:zones,overall:{count:sum(values(days,'heart_samples')),min:best(days,'min_heart_rate',-1)?.min_heart_rate,
    max:best(days,'max_heart_rate')?.max_heart_rate,avg:mean==null?null:Math.round(mean)}}
}
function metrics(days){
  const mean=k=>avg(values(days,k)),total=k=>sum(values(days,k))
  return {total_steps:total('steps'),avg_daily_steps:mean('steps'),total_active_kcal:total('active_kcal'),
    total_distance_km:total('distance_m')==null?null:total('distance_m')/1000,
    workout_count:sum(days.map(d=>d.counts.workouts))||null,workout_minutes:total('workout_minutes'),
    workout_kcal:total('workout_kcal'),avg_heart_rate:weighted(days,'avg_heart_rate',d=>d.heart_samples),
    avg_resting_heart_rate:mean('resting_heart_rate'),avg_spo2:weighted(days,'spo2',d=>d.counts.spo2),
    avg_stress:mean('stress'),avg_sleep_minutes:mean('sleep_minutes')}
}
export function report(days,prior){
  const period=a=>({start_date:a[0].date,end_date:a.at(-1).date,days:a.length})
  const coverage=a=>({activity_days:a.filter(d=>d.counts.activity).length,steps_days:values(a,'steps').length,
    sleep_days:values(a,'sleep_minutes').length,heart_rate_samples:sum(values(a,'heart_samples')),
    spo2_samples:sum(a.map(d=>d.counts.spo2)),stress_samples:sum(a.map(d=>d.counts.stress)),
    workout_kcal_records:sum(values(a,'workout_kcal_records'))})
  const current=metrics(days),previous=metrics(prior),daily={},change_pct={}
  for(const k of ['steps','workout_minutes','avg_heart_rate','sleep_minutes'])
    daily[k]={current:days.map(d=>d[k]),previous:prior.map(d=>d[k])}
  const complete=k=>[days,prior].every(a=>values(a,k).length===a.length)
  const ended=days.at(-1).date<todayStr()
  const source={total_steps:'steps',avg_daily_steps:'steps',total_distance_km:'distance_m',total_active_kcal:'active_kcal',
    avg_heart_rate:'avg_heart_rate',avg_resting_heart_rate:'resting_heart_rate',avg_spo2:'spo2',avg_stress:'stress',avg_sleep_minutes:'sleep_minutes'}
  for(const [k,field] of Object.entries(source))
    change_pct[k]=ended&&complete(field)&&previous[k]>0?(current[k]/previous[k]-1)*100:null
  return {period:period(days),previous_period:period(prior),metrics:current,previous_metrics:previous,
    daily,change_pct,coverage:{current:coverage(days),previous:coverage(prior),activity_comparable:complete('distance_m'),steps_comparable:complete('steps')}}
}
