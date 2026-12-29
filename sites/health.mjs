// Only these source keys can cross the cloud boundary.
export const domains={
  activity:['steps','calories'],heart:['heart_rate','resting_heart_rate'],
  body:['weight'],sleep:['sleep'],workouts:['workouts'],spo2:['spo2'],
  stress:['stress'],events:['abnormal_heart_beat']
}
const day=86400
const stamp=t=>new Date((t+28800)*1000).toISOString().slice(0,19)+'+08:00'
const date=t=>stamp(t).slice(0,10)
function check(value){if(!value) throw Error('invalid record')}
function numeric(x){
  if(x==null || x==='') return null
  check((typeof x==='number'||typeof x==='string'&&/^-?\d+(\.\d+)?$/.test(x))&&Number.isFinite(+x))
  return +x
}
function positive(x,max=Infinity){
  const n=numeric(x)
  return n>0 && n<=max?n:null
}
function nonnegative(x){
  const n=numeric(x)
  return n>=0?n:null
}
function seconds(x){
  const t=numeric(x)
  check(Number.isSafeInteger(t)&&t>0&&t<1e11)
  return t
}
const sum=values=>values.reduce((a,b)=>b==null?a:(a??0)+b,null)
const avg=v=>v.length?sum(v)/v.length:null
function midnight(s){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN
  const t=Date.parse(s+'T00:00:00+08:00')/1000
  return t>0&&date(t)===s?t:NaN
}
export function validQuery(q,now=Date.now()/1000){
  if(!q||typeof q!=='object'||Array.isArray(q)||
    Object.keys(q).some(k=>!['category','start_date','end_date','offset'].includes(k)))return false
  const start=midnight(q.start_date),end=midnight(q.end_date)
  return typeof q.category==='string' && (q.category==='daily'||Object.hasOwn(domains,q.category)) &&
    end>=start && end<=now && end-start<=6*day &&
    (q.offset===undefined || (Number.isSafeInteger(q.offset)&&q.offset>=0&&q.offset<=1000000))
}
function* decoded(rows){
  for(const r of rows){
    if(r.value==null||r.value==='')continue
    const v=typeof r.value==='string'?JSON.parse(r.value):r.value
    if(v==null)continue
    check(typeof v==='object'&&!Array.isArray(v))
    if(Object.keys(v).length)yield [r,v]
  }
}

function activity(raw,start,end){
  const buckets=new Map(),seen=new Set()
  for(const key of domains.activity){
    for(const [r,v] of decoded(raw[key])){
      const t=seconds(v.time||r.time)
      if(t<start||t>end)continue
      const bucket=Math.floor(t/1800)*1800,sid=String(r.sid??'')
      const values=[key==='steps'?nonnegative(v.steps):null,key==='steps'?nonnegative(v.distance):null,nonnegative(v.calories)]
      if(values.every(n=>n==null))continue
      check(values[0]==null||Number.isSafeInteger(values[0]))
      const id=JSON.stringify([key,t,r.time,sid,...values])
      if(seen.has(id))continue
      seen.add(id)
      if(!buckets.has(bucket))buckets.set(bucket,{steps:new Map(),calories:new Map()})
      const sources=buckets.get(bucket)[key]
      if(!sources.has(sid))sources.set(sid,{values:[null,null,null],minutes:new Set(),sid})
      const sample=sources.get(sid)
      sample.minutes.add(Math.floor(t/60))
      sample.values=values.map((v,i)=>sum([sample.values[i],v]))
    }
  }
  const winner=m=>[...m.values()].sort((a,b)=>{
    for(let i=0;i<3;i++){
      const delta=(b.values[i]??-1)-(a.values[i]??-1)
      if(delta)return delta
    }
    return Number(a.sid.startsWith('hlth.gen_'))-Number(b.sid.startsWith('hlth.gen_'))||b.sid.localeCompare(a.sid)
  })[0]
  const chosen=[...buckets].sort(([a],[b])=>a-b).map(([t,b])=>({
    date:date(t),bucket_start:stamp(t),steps:winner(b.steps),cal:winner(b.calories)
  }))
  return [...Map.groupBy(chosen,b=>b.date).values()].flatMap(group=>{
    const kcal=sum(group.map(b=>b.cal?.values[2]))
    const useCal=kcal!=null&&(kcal>0||!sum(group.map(b=>b.steps?.values[2])))
    return group.map(({date,bucket_start,steps,cal})=>({
      date,bucket_start,steps:steps?.values[0]??null,distance_m:steps?.values[1]??null,
      active_kcal:(useCal?cal:steps)?.values[2]??null,
      sample_minutes:new Set([...(steps?.minutes??[]),...(useCal&&cal?cal.minutes:[])]).size
    }))
  })
}
function sleepRecord(v,t){
  const begin=seconds(v.bedtime||v.device_bedtime||v.bed_timestamp)
  check(begin<t)
  const span=Math.floor((t-begin)/60)
  const parts=(v.items??[]).map(p=>({start:seconds(p.start_time),end:seconds(p.end_time),
    stage:({2:'deep',3:'light',4:'rem',5:'awake'})[numeric(p.state)]})).sort((a,b)=>a.start-b.start)
  const complete=parts.at(-1)?.end===t&&parts.every((p,i)=>p.stage&&p.start===(i?parts[i-1].end:begin)&&p.end>p.start)
  const stages=[],carry=[0,0]
  if(complete)for(const p of parts){
    const i=Number(p.stage==='awake')
    carry[i]+=p.end-p.start
    stages.push({stage:p.stage,minutes:Math.floor(carry[i]/60)})
    carry[i]%=60
  }
  const reported=nonnegative(v.awake_duration??v.sleep_awake_duration)
  const awake=complete?span-stages.filter(p=>p.stage!=='awake').reduce((n,p)=>n+p.minutes,0):
    reported==null?null:Math.min(span,reported)
  const score=nonnegative(v.score??v.sleep_score)
  const nap=[true,1,'1','true'].includes(v.is_nap)?true:
    [false,0,'0','false'].includes(v.is_nap)||complete?false:null
  return {sleep_id:String(begin),start_at:stamp(begin),end_at:stamp(t),stages,
    duration_minutes:span,time_asleep_minutes:awake==null?null:span-awake,time_awake_minutes:awake,
    sleep_score:score<=100?score:null,is_nap:nap}
}

function measurement(key,r,v,t){
  const timestamp=stamp(t)
  switch(key){
    case 'sleep':return sleepRecord(v,t)
    case 'heart_rate':
    case 'resting_heart_rate':{
      const bpm=positive(v.bpm)
      return bpm&&{timestamp,bpm,sample_type:key==='resting_heart_rate'?'resting':numeric(v.type)?'active':'passive'}
    }
    case 'weight':{
      const weight_kg=positive(v.weight)
      return weight_kg&&{timestamp,weight_kg,bmi:positive(v.bmi),body_fat_pct:positive(v.body_fat_rate,100),
        muscle_rate:positive(v.muscle_rate),water_pct:positive(v.moisture_rate,100),bone_mass_kg:positive(v.bone_mass),
        visceral_fat_score:positive(v.visceral_fat),basal_metabolism_kcal:positive(v.basal_metabolism),metabolic_age:positive(v.body_age)}
    }
    case 'spo2':{
      const spo2_pct=positive(v.spo2,100)??positive(v.value,100)
      return spo2_pct&&{timestamp,spo2_pct}
    }
    case 'stress':{
      const n=[v.stress,v.score,v.value].map(nonnegative).find(x=>x!=null&&x<=100)
      return n==null?null:{timestamp,stress_score:n,level:n<30?'low':n<60?'medium':'high'}
    }
    case 'abnormal_heart_beat':
    case 'workouts':{
      const duration=nonnegative(v.duration)
      const finish=v.end_time?seconds(v.end_time):duration!=null?seconds(t+duration):null
      check(finish==null||finish>=t)
      const base={start_at:timestamp,end_at:finish?stamp(finish):null,duration_seconds:duration??(finish?finish-t:null)}
      if(key==='abnormal_heart_beat')return base
      const sport=String(r.category||r.key||v.sport_type||'')
      return {...base,activity_type:/^[\w.-]{1,48}$/.test(sport)?sport:'unknown',
        duration_minutes:base.duration_seconds==null?null:Math.floor(base.duration_seconds/60),
        distance_m:nonnegative(v.distance),calories_kcal:nonnegative(v.calories??v.total_cal),
        avg_heart_rate_bpm:positive(v.avg_hrm),max_heart_rate_bpm:positive(v.max_hrm),
        avg_pace_sec_per_km:positive(v.avg_pace),max_pace_sec_per_km:positive(v.max_pace),
        total_steps:nonnegative(v.steps??v.total_steps)}
    }
  }
}
export function normalize(category,raw,start,end,now=Math.floor(Date.now()/1000)){
  if(category==='activity')return activity(raw,start,end)
  const rows=new Map()
  for(const key of domains[category])for(const [r,v] of decoded(raw[key])){
    const t=seconds(({sleep:v.wake_up_time||v.device_wake_up_time||v.out_bed_timestamp,
      workouts:v.start_time,abnormal_heart_beat:v.start_time,resting_heart_rate:v.date_time,
      spo2:v.time,stress:v.time})[key]||r.time)
    if(category==='sleep'?(t<start-day||t>end+day||t>now):(t<start||t>end))continue
    const row=measurement(key,r,v,t)
    if(!row)continue
    const id=key+':'+(row.sleep_id??t)+':'+(row.activity_type??'')
    rows.set(id,{...row,date:date(t)})
  }
  if(category==='sleep'){
    const nights=[...rows.values()]
    // Compare against the padded window before filtering by wake date.
    for(const n of nights){
      n.overlap_excluded=nights.some(p=>p!==n&&n.start_at<p.end_at&&p.start_at<n.end_at&&
        (p.duration_minutes>n.duration_minutes||(p.duration_minutes===n.duration_minutes&&p.start_at<n.start_at)))
    }
    return nights.filter(n=>n.end_at>=stamp(start)&&n.end_at<=stamp(end)).sort((a,b)=>a.end_at.localeCompare(b.end_at))
  }
  const time=r=>r.timestamp??r.end_at??r.start_at
  return [...rows.values()].sort((a,b)=>time(a).localeCompare(time(b)))
}

function dailyRow(date,groups){
  const rows=k=>groups[k]?.get(date)??[]
  const values=(list,k)=>list.map(r=>r[k]).filter(n=>n!=null)
  const total=(list,k)=>sum(values(list,k))
  const activity=rows('activity'),all=rows('heart'),heart=all.filter(r=>r.sample_type!=='resting')
  const bpms=values(heart,'bpm'),oxygen=values(rows('spo2'),'spo2_pct')
  const nights=[],stages={}
  let excluded=0
  for(const n of [...rows('sleep')].sort((a,b)=>b.duration_minutes-a.duration_minutes)){
    if(n.overlap_excluded){excluded++;continue}
    nights.push(n)
    for(const {stage,minutes} of n.stages)stages[stage]=(stages[stage]??0)+minutes
  }
  const minutes=flag=>total(nights.filter(n=>n.is_nap===flag),'time_asleep_minutes')
  const zones={rest:0,light:0,moderate:0,vigorous:0}
  for(const r of heart)if(r.sample_type==='passive'){
    zones[r.bpm<60?'rest':r.bpm<100?'light':r.bpm<140?'moderate':'vigorous']++
  }
  const best=k=>rows('workouts').filter(w=>w[k]!=null).sort((a,b)=>b[k]-a[k])[0]??null
  const body=rows('body').at(-1)
  return {date,counts:Object.fromEntries(Object.keys(groups).map(k=>[k,rows(k).length])),
    heart_samples:bpms.length,zone_samples:zones,workout_kcal_records:values(rows('workouts'),'calories_kcal').length,
    longest_workout:best('duration_minutes'),farthest_workout:best('distance_m'),most_calories_workout:best('calories_kcal'),
    steps:total(activity,'steps'),distance_m:total(activity,'distance_m'),active_kcal:total(activity,'active_kcal'),
    resting_heart_rate:avg(values(all.filter(r=>r.sample_type==='resting'),'bpm')),
    avg_heart_rate:avg(bpms),min_heart_rate:bpms.length?Math.min(...bpms):null,
    max_heart_rate:bpms.length?Math.max(...bpms):null,latest_heart_rate:bpms.at(-1)??null,
    spo2:avg(oxygen),min_spo2:oxygen.length?Math.min(...oxygen):null,latest_spo2:oxygen.at(-1)??null,
    stress:avg(values(rows('stress'),'stress_score')),latest_stress:rows('stress').at(-1)?.stress_score??null,
    sleep_minutes:minutes(false),nap_sleep_minutes:minutes(true),unknown_sleep_minutes:minutes(null),
    total_sleep_minutes:total(nights,'time_asleep_minutes'),stage_minutes:stages,overlap_excluded:excluded,
    sleep_score:nights.find(n=>n.is_nap===false)?.sleep_score??null,
    workout_minutes:total(rows('workouts'),'duration_minutes'),workout_kcal:total(rows('workouts'),'calories_kcal'),
    weight_kg:body?.weight_kg??null,bmi:body?.bmi??null,body_fat_pct:body?.body_fat_pct??null,
    measured_at:body?.timestamp??null}
}

export async function queryHealth(read,q,now=Math.floor(Date.now()/1000)){
  check(validQuery(q,now))
  const start=midnight(q.start_date),end=midnight(q.end_date)+day-1
  const groups={},daily=q.category==='daily',missing=[]
  let rows
  for(const category of daily?Object.keys(domains):[q.category]){
    const raw={}
    for(const key of domains[category]){
      raw[key]=await read(key,key==='sleep'?start-day:start,Math.min(now,key==='sleep'?end+2*day:end))
    }
    try{
      rows=normalize(category,raw,start,Math.min(now,end),now)
      if(daily)groups[category]=Map.groupBy(rows,r=>r.date)
    }catch(error){
      // Only isolate malformed records. Transport failures propagate above.
      if(!daily)throw error
      missing.push(category)
    }
  }
  if(daily){
    rows=[]
    for(let t=start;t<=end;t+=day)rows.push(dailyRow(date(t),groups))
  }
  const offset=q.offset??0,limit=400
  return {...q,time_zone:'Asia/Shanghai',queried_at:stamp(now),unavailable:missing,
    rows:rows.slice(offset,offset+limit),total:rows.length,next_offset:offset+limit<rows.length?offset+limit:null}
}
