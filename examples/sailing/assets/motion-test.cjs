const assert=require('node:assert/strict'),fs=require('node:fs')
require('./motion.js');require('./boreal.js')
const api=BorealMotion,m=api.initial(),controls={rudder:28,trim:35,genTrim:24}
const deg=Math.PI/180,near=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' vs '+b)
function run(direction,speed,duration){
 for(let i=0;i<duration*50;i++){
  api.advance(m,.02,{speed:0,vz:0,heading:0},Boreal.axes(0,0,0),[-speed*Math.sin(direction*deg),-speed*Math.cos(direction*deg),0],1.225,direction*deg,speed,controls)
 }
}
run(90,9,8);near(m.yaw,Math.PI/2);near(m.wheel,12*m.rudder);near(m.rudder,28*deg)
near(m.main,-35*deg);near(m.genoa,-24*deg)
assert(m.rpm>300&&m.watts>100&&m.wh>0)
const rpm=m.rpm,energy=m.wh
run(90,0,40);near(m.rpm,0);near(m.watts,0);near(m.wh,energy)
run(179,12,5);const y=m.yaw;run(-179,12,.02);assert(Math.abs(Math.sin(m.yaw-y))<.04)
controls.rudder=-12;run(-45,20,6);near(m.yaw,-45*deg);near(m.main,35*deg);near(m.genoa,24*deg);near(m.wheel,-144*deg)
assert(m.rpm>rpm&&m.rpm<=420&&m.watts<=400)
const buf=fs.readFileSync('Boreal-47-2.glb')
const scene=JSON.parse(buf.subarray(20,20+buf.readUInt32LE(12)))
assert.equal(scene.nodes.length,20)
function M(name){const p=scene.nodes.find(n=>n.name===name).translation;return api.matrix(name,p,m)}
function point(A,q){return [0,1,2].map(i=>A[i]*q[0]+A[i+4]*q[1]+A[i+8]*q[2]+A[i+12])}
function same(a,b){a.forEach((x,i)=>near(x,b[i]))}
for(let i=-90;i<=90;i++){
 m.main=m.genoa=m.yaw=i*deg
 same(point(M('Mainsail'),[-5.66,.12,0]),point(M('MainSheet'),[.51,2.29,0]))
 same(point(M('Genoa'),[-6.87,.68,0]),point(M('GenoaSheet'),[3.02,1.53,-1.86]))
 same(point(M('TurbineRotor'),[0,0,0]),point(M('TurbineYaw'),[.26,0,0]))
 for(const n of scene.nodes)assert(M(n.name).every(Number.isFinite))
}
assert(point(M('Rudder'),[-.6,0,0])[2]<0)
console.log('Turbine, steering, 181 sheet positions and GLB pivots passed')
// Test shaft phase, measured engine override, pause and coast-down.
const tau=2*Math.PI
const push=(state,dt,cmd)=>api.advance(state,dt,{speed:0,vz:0,heading:0},Boreal.axes(0,0,0),[0,0,0],1.225,0,0,{...controls,...cmd})
function phaseNear(a,b){near(Math.sin(a),Math.sin(b));near(Math.cos(a),Math.cos(b))}
for(const hz of [10,30,60,120]){
 const state=api.initial()
 for(let i=0;i<hz*2;i++)push(state,1/hz,{power:50})
 near(state.engineRpm,1500);near(state.propRpm,600)
 phaseNear(state.propAngle,tau*10*(2-1500/3600))
 const paused={...state}
 push(state,0,{power:0});assert.deepEqual(state,paused)
 push(state,.025,{power:0,engineRpm:1500});phaseNear(state.propAngle,paused.propAngle+Math.PI/2)
 for(let i=0;i<hz;i++)push(state,1/hz,{power:0,engineRpm:null})
 near(state.propRpm,0);const angle=state.propAngle
 push(state,.1,{power:0});near(angle,state.propAngle)
}
m.propAngle=1.36
const shaft=M('Propeller')
same(point(shaft,[0,0,0]),[-4.61,-.665,0])
same(point(shaft,[1,.11,0]),[-3.61,-.555,0])
assert(Math.abs(point(shaft,[0,0,.2])[1]+.665)>.1)
console.log('Propeller speed, phase, pivot, axis, pause and coast-down passed at 10/30/60/120 Hz')
