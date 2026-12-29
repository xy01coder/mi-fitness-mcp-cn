// Loopback-only UI fixture. No vault, login, real cloud requests or deployment configuration.
import {createServer} from 'node:http'
import {assets} from './build.mjs'
import {dashboard} from './dashboard.mjs'
import {queryHealth} from './health.mjs'

export async function fixture(key,start,end){
  const rows=[]
  for(let t=start;t<=end;t+=86400){
    const i=Math.floor(t/86400)%9
    const push=(value,time=t)=>rows.push({value,time})
    switch(key){
      case 'steps': push({steps:3000+700*i,distance:1912+220*i,calories:130+i});break
      case 'heart_rate':for(let j=0;j<75;j++)push({bpm:62+i+j%12},t+j*60);break
      case 'resting_heart_rate':push({bpm:55+i});break
      case 'sleep':push({bedtime:t-25200,score:80+i,items:[{start_time:t-25200,end_time:t-18000,state:2},
        {start_time:t-18000,end_time:t-7200,state:3},{start_time:t-7200,end_time:t,state:4}]});break
      case 'workouts':push({duration:1800,calories:222,sport_type:'walking',distance:2300});break
      case 'weight':push({weight:66+i/10,bmi:22,body_fat_rate:20});break
      case 'spo2':push({spo2:96+i%4});break
      case 'stress':push({stress:44+i});break
      case 'abnormal_heart_beat':push({end_time:t+100});break
    }
  }
  return rows
}

const env={OWNER_EMAIL:'fixture@example.org'}
const server=createServer(async(req,res)=>{
  const base='http://127.0.0.1:'+server.address().port
  if(req.headers.host!==base.slice(7))return res.writeHead(403).end()
  const headers=new Headers(req.headers)
  headers.set('oai-authenticated-user-id','fixture')
  headers.set('oai-authenticated-user-email',env.OWNER_EMAIL)
  const parts=[]
  for await(const part of req)parts.push(part)
  const request=new Request(base+req.url,{method:req.method,headers,body:parts.length?Buffer.concat(parts):undefined})
  const result=await dashboard(request,env,q=>q?queryHealth(fixture,q):null,assets())
  res.writeHead(result.status,Object.fromEntries(result.headers))
  res.end(Buffer.from(await result.arrayBuffer()))
})
server.listen(0,'127.0.0.1',()=>console.log('Synthetic only: http://127.0.0.1:'+server.address().port+'/dashboard/'))
