import assert from 'node:assert/strict'
import './bush-planes.js'
import {createAirframe} from './airframe.mjs'
const {fleet,spawn,advance,rigInputs}=globalThis.BushPlanes
for(const p of fleet){
 const env={wind:[0,0,0],samples:p.points.map(()=>({ground:0,airDensity:1.225,water:null}))}
 for(const sign of [-1,1])for(const key of ['rollTrim','rudderTrim']){
  const s=spawn(p),m=createAirframe(p)
  advance(s,{[key]:sign},.05,env)
  advance(s,{},.05,env)
  const pose=m.step(rigInputs(s),.1)
  assert.equal(s[key],sign)
  assert.ok(s.rates[key==='rollTrim'?0:2]*sign>0)
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9)
  near(pose.AileronL.x,(key==='rollTrim'?sign*3:0)*Math.PI/180)
  near(pose.AileronR.x,-pose.AileronL.x)
  near(pose.Rudder.y,(key==='rudderTrim'?sign*6:0)*Math.PI/180)
  near(pose.Stick.z,0)
  if(pose.TailWheel)near(pose.TailWheel.y,0)
  advance(s,{[key]:0},.05,env)
  assert.equal(s[key],0)
  const full=m.step({roll:sign,yaw:sign,rollTrim:sign,rudderTrim:sign})
  near(full.AileronL.x,sign*22*Math.PI/180);near(full.Rudder.y,sign*30*Math.PI/180)
 }
 console.log(p.name,'trim OK')
}
