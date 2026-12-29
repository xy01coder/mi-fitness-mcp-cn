import {todayStr,addDays,setReportingZone} from './lib/format.js'
setReportingZone('Asia/Shanghai')
export const state={status:{timezone:'Asia/Shanghai',mode:'readonly'},nextTrendMetric:null}
export function range(preset,start,end=todayStr()){
  if(preset==='month')start=end.slice(0,8)+'01'
  else if(preset==='year')start=end.slice(0,5)+'01-01'
  else if(preset!=='custom')start=addDays(end,1-Number(preset))
  state.range={start,end,preset}
}
range('7')
