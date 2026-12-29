// Node-only builder. Read a fixed list of public assets, never a deployment directory.
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const source=file=>readFileSync(new URL(file,import.meta.url),'utf8')
const upstream=file=>source('../src/mi_fitness_mcp/web_assets/static/'+file)

// Fail the build on drift instead of silently enabling local-only controls.
function cut(text,from,to,insert=''){
  const a=text.indexOf(from),b=text.indexOf(to,a+from.length)
  if(a<0||b<0)throw Error('Upstream view changed near '+from)
  return text.slice(0,a)+insert+text.slice(b)
}
function adapt(name){
  let view=upstream('js/views/'+name+'.js')
  if(name==='data'){
    view=cut(view,"import { get, downloadFile","import { num","import { get } from '../lib/api.js';\n")
    if(!view.includes('const ui ='))throw Error('Review upstream data table')
    view=view.slice(0,view.indexOf('const ui =')).replace("['muscle_mass_kg', '肌肉量', (v) => fmtUnit(v, ' kg', 1)]",
      "['muscle_rate', '肌肉指标（原值）'], ['bone_mass_kg','骨量 (kg)'], ['visceral_fat_score','内脏脂肪'], ['metabolic_age','身体年龄'], ['basal_metabolism_kcal','基础代谢 (kcal)']")
    view+=source('web/table.js')
  }
  if(name==='sleep')view=view.replaceAll('设备本地醒来日','北京时间醒来日')
    .replace('可运行 doctor --diagnose sleep 排查','请在 App 内确认数据已上传')
  if(name==='overview'){
    view=view.replaceAll('近 7 天最新','区间最新').replace('按设备本地醒来日','按北京时间醒来日')
      .replaceAll('此前 30 天','区间内此前').replace('近 7 天日均','区间末最多 7 天日均')
  }
  if(name==='insights'){
    view=cut(view,'import { blob','import { num',"import { get } from '../lib/api.js';\n")
    view=cut(view,'import { startSync','import { mountReport')
    view=cut(view,'function annualIdentity','function comparisons')
    view=cut(view,'  cleanup()','  init(root)')
    view=cut(view,"    on(root, 'click', '[data-annual-open]",'  async load(root)','  },\n')
    view=cut(view,'    const parsedYear','      ${r ? reportBoard','    root.innerHTML = String(html`\n')
    view=view.replace('    abortAnnualPending();','')
      .replace('<section class="card" id="personal">','<section class="card"><div class="card-head"><h2>年度健康报告</h2><a class="btn" href="./annual.html">沉浸预览</a></div></section><section class="card" id="personal">').replace('全部历史数据','当前查询范围')
      .replace("stress: '压力'","stress: '压力', body: '体成分', workouts: '运动', events: '异常心跳'")
    view=cut(view,'    const canSync','    const zoneTotal','    const canSync = false;\n')
  }
  if(name==='report'){
    view=cut(view,'const briefGroup','export function mountReport')
      .replace(/.*data-(?:agent|print).*\n/g,'')
  }
  if(/startSync\(|downloadFile\(|localStorage|\/api\/auth/.test(view))throw Error('Unexpected local feature: '+name)
  return view.replaceAll('先同步数据','在小米运动健康 App 上传数据')
}

export function assets(){
  const annual=source('../src/mi_fitness_mcp/annual/renderer.py')
  const css=annual.split('_CSS = r"""')[1].split('"""')[0]
  const script=annual.split('_JS = r"""')[1]
  const start=script.indexOf('  const chapters = Array.from')
  const end=script.indexOf("  document.getElementById('btn-print-report')")
  if(start<0||end<start)throw Error('Review annual renderer changes')
  const files={
    'annual.html':source('web/annual.html'),'annual.js':source('web/annual.js'),
    'annual.css':css,
    'annual-view.js':"export function hydrate(payload){\n const docEl=document.documentElement;\n"+script.slice(start,end)+'}',
    'index.html':source('web/index.html'),
    'app.js':source('web/app.js'),
    'state.js':source('web/state.js'),
    'lib/api.js':source('web/api.js'),
    'lib/stats.js':source('web/stats.js'),
    'style.css':['tokens','base','layout','components','charts'].map(k=>upstream('css/'+k+'.css')).join('\n'),
    'chart.js':upstream('vendor/chart.umd.min.js'),
    'logo.svg':source('../docs/images/logo.svg')
  }
  for(const k of ['dom','format','ui','icons','charts','sleep-meta'])files['lib/'+k+'.js']=upstream('js/lib/'+k+'.js')
  for(const k of ['overview','trends','sleep','insights','report','data'])files['views/'+k+'.js']=adapt(k)
  return files
}

export function build(){
  const license=source('../LICENSE')+'\n'+upstream('vendor/CHARTJS-LICENSE.md')
  const modules=['cloud','health','dashboard','live'].map(k=>source(k+'.mjs').replace(/^import .*$/gm,''))
  return '/*! '+license+' */\nconst siteAssets='+JSON.stringify(assets())+';\n'+modules.join('\n')
}
if(process.argv[1]===fileURLToPath(import.meta.url))process.stdout.write(build())
