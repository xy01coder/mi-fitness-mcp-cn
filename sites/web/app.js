import {html,mount} from './lib/dom.js'
import {icon} from './lib/icons.js'
import {seg} from './lib/ui.js'
import {destroyChartsIn} from './lib/charts.js'
import {todayStr,daysBetween} from './lib/format.js'
import {reset} from './lib/api.js'
import {state,range} from './state.js'
import overview from './views/overview.js'
import trends from './views/trends.js'
import sleep from './views/sleep.js'
import insights from './views/insights.js'
import data from './views/data.js'

const views=[overview,trends,sleep,insights,data]
const icons=['overview','trend','moon','insight','data']
const $=s=>document.querySelector(s)
const presets=[['7','7 天'],['30','30 天'],['90','90 天'],['month','本月'],['year','今年'],['custom','自定义']]
mount($('.dock'),html`${views.map((v,i)=>html`<a href="#${v.id}">${icon(icons[i])}<span>${v.title}</span></a>`)}`)
mount($('#theme'),html`${icon('moon')}${icon('sun')}`)
$('#theme').onclick=()=>{
  const theme=document.documentElement.dataset
  theme.theme=theme.theme==='dark'?'light':'dark'
  document.dispatchEvent(new Event('theme-changed'))
}
let current
async function show(){
  current?.cleanup?.()
  destroyChartsIn($('main'))
  current=views.find(v=>v.id===location.hash.slice(1))??overview
  const index=views.indexOf(current)
  $('.dock').style.setProperty('--active',index)
  $('.dock').querySelectorAll('a').forEach((a,i)=>i===index?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'))
  const {start,end,preset}=state.range
  $('h1').textContent=current.title
  $('#dates').textContent=start+' 至 '+end+' · 北京时间'
  mount($('#tools'),seg(presets,preset,'data-preset','日期范围'))
  $('#tools .seg').style.setProperty('--active',presets.findIndex(([p])=>p===preset))
  const root=document.createElement('div')
  root.className='view'
  root.textContent='正在读取…'
  $('main').replaceChildren(root)
  window.scrollTo(0,0)
  try{
    current.init(root)
    await current.load(root)
  }catch{root.textContent='页面加载失败，请刷新重试。'}
}
$('#tools').onclick=e=>{
  const p=e.target.closest('[data-preset]')?.dataset.preset
  if(!p)return
  if(p==='custom'){
    for(const k of ['start','end']){
      $('#'+k).value=state.range[k]
      $('#'+k).max=todayStr()
      $('#'+k).min='1970-01-02'
    }
    $('dialog').showModal()
  }else{range(p);reset(false);show()}
}
$('#cancel').onclick=()=>$('dialog').close()
$('form').onsubmit=e=>{
  e.preventDefault()
  const start=$('#start').value,end=$('#end').value
  if(start>end||daysBetween(start,end)>365){alert('请选择起止顺序正确且不超过 366 天的日期范围。');return}
  range('custom',start,end)
  $('dialog').close()
  reset(false)
  show()
}
$('#refresh').onclick=()=>{
  if(state.range.preset!=='custom')range(state.range.preset)
  reset()
  show()
}
window.addEventListener('hashchange',show)
show()
