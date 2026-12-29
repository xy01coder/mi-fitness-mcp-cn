import {html,mount} from './lib/dom.js'
import {num,todayStr} from './lib/format.js'
import {get,reset} from './lib/api.js'
import {hydrate} from './annual-view.js'

const $=s=>document.querySelector(s)
const current=Number(todayStr().slice(0,4))
$('#year').value=$('#year').max=current

function monthPlot(days,key,unit,total){
  const months=Array.from({length:12},(_,i)=>{
    const values=days.filter(d=>Number(d.date.slice(5,7))===i+1).map(d=>d[key]).filter(Number.isFinite)
    const value=values.length?values.reduce((a,b)=>a+b)/(total?1:values.length):null
    return {value,count:values.length}
  })
  const max=Math.max(0,...months.map(m=>m.value)),peak=months.findIndex(m=>m.value===max)
  if(peak<0)return ''
  return html`<div class="glass-card viz-card monthly">
    <div class="viz-head">${total?'每月累计':'每月有效日均'}<span class="viz-sub">点选月份</span></div>
    <div class="month-plot">${months.map(({value,count},i)=>html`
      <label><input class="sr-only" type="radio" name="${key}" value="${i+1}">
      <span>${i+1} 月 · ${count?num(value,total?0:1)+unit+' · '+count+' 天有记录':'无记录'}</span>
      ${value==null?html`<i></i>`:value===0?html`<i class="zero">0</i>`:html`<i style="height:${100*value/max}%"></i>`}
      <small>${i+1}</small></label>`)}</div></div>`
}

function render(days,year){
  const data=[
    ['opening','活动','全年步数','steps','步',true],
    ['sleep','睡眠','平均全天净睡眠','total_sleep_minutes','分钟',false],
    ['workouts','运动','累计运动时长','workout_minutes','分钟',true],
    ['heart','心率','平均静息心率','resting_heart_rate','bpm',false],
    ['body','体成分','日末称重均值','weight_kg','kg',false],
    ['oxygen','血氧','日均血氧均值','spo2','%',false],
    ['stress','压力','日均压力均值','stress','分',false]
  ]
  const length=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000
  const steps=Array.from({length},(_,i)=>days[i]?.steps??null)
  const heatmap={year,firstWd:(new Date(Date.UTC(year,0,1)).getUTCDay()+6)%7,steps,elapsed:days.length,
    levels:steps.map(n=>n==null?'-':Math.min(4,Math.ceil(n/2500))).join('')}
  const heat=html`<div class="glass-card viz-card">
    <div class="viz-head">每日步数<span class="viz-sub" id="hm-readout"></span></div>
    <div class="hm-scroll" id="hm-mount"></div>
    <label class="hm-picker" hidden>日期游标<input id="hm-index" type="range" min="0" aria-describedby="hm-readout"></label>
    <div class="hm-legend"><span id="hm-future" hidden>未到</span><span>未记录</span><i class="hm-swatch hm-empty"></i>
    <span>0 步</span><i class="hm-swatch hm-l0"></i><span>少</span><i class="hm-swatch hm-l1"></i><i class="hm-swatch hm-l2"></i>
    <i class="hm-swatch hm-l3"></i><i class="hm-swatch hm-l4"></i><span>多</span></div></div>`
  mount($('nav'),html`<span class="dock-indicator"></span>${data.map(([id,title])=>html`<a class="dock-item" href="#${id}">${title}</a>`)}`)
  $('nav').hidden=false
  mount($('main'),html`${data.map(([id,title,heading,key,unit,total])=>{
    const v=days.map(d=>d[key]).filter(Number.isFinite)
    const n=v.length?v.reduce((a,b)=>a+b)/(total?1:v.length):null
    return html`<section class="chapter" id="${id}" data-chapter="${id}"><div class="chapter-inner">
      <header class="chapter-head"><p class="kicker">${year} · ${title}</p><h2 class="chapter-title">${heading}</h2>
      <div class="hero-line"><strong class="hero-num">${num(n,total?0:1)}</strong><span class="hero-unit">${unit}</span></div>
      <p>截至 ${days.at(-1).date} · 有记录 ${v.length} 天 · 缺测不补零</p></header>
      ${monthPlot(days,key,unit,total)}${id==='opening'?heat:''}</div></section>`
  })}`)
  for(const plot of document.querySelectorAll('.month-plot')){
    const first=plot.querySelector('label:has(i[style], i.zero) input')
    if(first)first.checked=true
  }
  hydrate({heatmap})
}
$('#read').onclick=async()=>{
  if(!$('#year').reportValidity())return
  const year=$('#year').valueAsNumber
  reset()
  $('#read').disabled=$('#year').disabled=true
  const r=await get('/api/annual-report',{start_date:year+'-01-01',end_date:year===current?todayStr():year+'-12-31'})
  if(r.ok)render(r.data,year)
  else $('#read').disabled=$('#year').disabled=false
}
