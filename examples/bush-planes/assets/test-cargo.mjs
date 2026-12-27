import assert from 'node:assert/strict'
import './bush-planes.js'
import {createAirframe} from './airframe.mjs'
import {worldPoints} from './probes.mjs'
import {fromFlight} from './instruments.mjs'
const {fleet,spawn,rigInputs,advance,axes,offsets}=globalThis.BushPlanes
for(const p of fleet.filter(a=>a.physics.transport)){
 const i=p.points.findIndex(q=>q.name==='rampTip')
 const rig=createAirframe(p)
 assert.ok(p.cockpit.eyeXYZ[0]<0&&p.rig.SwitchRampOpen.switch==='rampOpen')
 let pose=rig.step({rampOpen:true},1)
 assert.ok(pose.CargoDoor.x>0&&pose.CargoRamp.x===0)
 pose=rig.step({},5)
 assert.ok(pose.CargoRamp.x>.63&&pose.CargoDoor.x>.81)
 pose=rig.step({rampOpen:false},6)
 assert.equal(pose.CargoRamp.x,0);assert.equal(pose.CargoDoor.x,0)
 const env={wind:[0,0,0],samples:p.points.map(()=>({ground:0,water:null,airDensity:1.225}))}
 for(const skisDown of p.physics.skiGear?[false,true]:[false]){
  const s=spawn(p)
  Object.assign(s,{h:skisDown?2.67:2.51,skisDown,skiLift:skisDown?0:.38,pitch:0,velocity:[0,0,0],gear:1,gearTarget:1})
  function run(n,rampOpen){
   for(let j=0;j<n;j++)advance(s,{brake:true,power:0,skisDown,rampOpen},.05,env)
   assert.ok(!s.crashed)
  }
  run(40,false);run(20,true);assert.ok(s.door>0&&s.ramp===0)
  run(45,true);assert.ok(s.door===1&&s.ramp>0&&s.ramp<1)
  const v=s.ramp;run(10,false);assert.ok(s.ramp<v&&s.door===1)
  run(130,true);assert.equal(s.ramp,1)
  const [forward,right,up]=axes(s)
  const tip=worldPoints(p,{position:[0,0,s.h],forward,right,up,gear:1,rampRad:s.rampRad})[i]
  assert.ok(Math.abs(tip[2]-offsets(s)[i][2]-s.h)<1e-6)
  assert.ok(Math.abs(tip[2]-.065)<.015,JSON.stringify(tip))
  assert.equal(rig.step(rigInputs(s),.1).CargoRamp.x,s.rampRad)
  assert.equal(fromFlight(s).ramp,1)
  advance(s,{rampOpen:false},0,env);assert.equal(s.ramp,1)
  run(75,false);assert.ok(s.door===1&&s.ramp>0)
  run(50,false);assert.ok(s.ramp===0&&s.door===0&&s.rampRad===0)
  console.log(p.id,skisDown?'skis':'wheels','door sequence, reversal, pause and ramp tip OK')
 }
 const s=spawn(p)
 for(let j=0;j<130;j++)advance(s,{power1:.12,power2:.42,power3:.5,power4:.61,rampOpen:true},.05,env)
 assert.ok(Math.abs(s.rampRad-Math.atan2(1.13,3.35))<.001)
 pose=rig.step(rigInputs(s),.1)
 assert.equal(new Set(['Throttle','Throttle2','Throttle3','ThrottleR'].map(k=>pose[k].x)).size,4)
}
