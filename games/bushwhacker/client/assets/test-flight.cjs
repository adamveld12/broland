const assert=require('node:assert/strict')
require('./bush-planes.js')
const {fleet,mount}=BushPlanes
function scene(p,opt={}){
 let cb,clock=0
 const sim={
  frame:()=>({point:(...a)=>a,local:a=>a}),
  onStep:f=>{cb=f;return ()=>{cb=null}},
  probe:()=>({close(){},sample:points=>points.map(([x,y,h],i)=>{
   const a=.07*x+.12*y-clock,amp=opt.wave||0
   return {ready:true,ground:p.id==='osprey'?-25:opt.ground?.(x,y)??0,
    airDensity:opt.rho||1.225,wind:opt.wind?.(x,y,h,i)||[0,0,0],
    water:p.id==='osprey'?{height:amp*Math.sin(a),rise:-amp*Math.cos(a),normal:[-.07*amp*Math.cos(a),-.12*amp*Math.cos(a),1],velocity:[amp*Math.sin(a),0,-amp*Math.cos(a)]}:null}
  })})
 }
 const f=mount({id:p.id,sim,start:opt.start,controls:()=>opt.input||{}})
 function run(n,dt=.05){
  for(let j=0;j<n;j++){
   clock+=dt;cb({dt,weatherDt:dt*3600})
   const s=f.state
   assert.ok([s.v,s.h,s.roll,s.pitch,s.yaw,...s.velocity,...s.rates].every(Number.isFinite))
   assert.ok(!s.crashed,p.id+' '+s.status+' at '+clock)
  }
  return f.state
 }
 return {run,f}
}
for(const p of fleet.filter(p=>!p.physics.jet&&!p.physics.transport)){
 const a=scene(p),s=a.run(40),fuel=s.fuelL
 assert.ok(fuel<p.physics.tankL&&fuel>p.physics.tankL-.1)
 a.f.setFuel(.0001);a.run(80);assert.equal(s.fuelL,0);assert.equal(s.flowLph,0);assert.ok(s.rpm<1&&s.mass<p.mass)
 a.f.setFuel(30);a.run(20);assert.ok(s.rpm>900)
 const base=scene(p).run(20),gust=scene(p,{wind:(x,y,z,i)=>[0,0,i===1?3:0]}).run(20)
 assert.ok(Math.abs(gust.roll-base.roll)>.01)
 const thin=scene(p,{rho:.95}).run(20);assert.ok(thin.h<base.h)
 const empty=scene(p,{input:{power:0,pitch:1}})
 const stalled=Array.from({length:50},()=>empty.run(1).status).includes('Stall')
 assert.ok(stalled,'stall onset '+p.id)
 let opt={start:'surface',input:{power:0}},ground=scene(p,opt),r=ground.run(60)
 assert.ok(r.contact)
 opt.input.power=1;ground.run(160)
 if(p.id==='kestrel'){
  assert.ok(r.wheels.WheelL>5)
  opt.input.yaw=.25;ground.run(8)
  assert.ok(Math.abs(r.wheels.WheelL-r.wheels.WheelR)>.01);opt.input.yaw=0
 }
 ground.run(p.id==='osprey'?365:255)
 assert.ok(!r.contact&&r.h>4)
 console.log(p.name,'fuel, gust, density, stall, contact, takeoff OK')
}
const l=scene(fleet[2],{start:'surface',ground:(x,y)=>.023*x*y,input:{power:0,brake:true}}).run(45)
assert.ok(Math.abs(l.skis.SkiL-l.skis.SkiR)>.01)
const flat=scene(fleet[1],{start:'surface',input:{power:0}}).run(50)
const swell=scene(fleet[1],{start:'surface',wave:.25,input:{power:0}}).run(50)
assert.ok(Math.abs(flat.h-swell.h)>.05)
console.log('Independent skis and wave response OK')
