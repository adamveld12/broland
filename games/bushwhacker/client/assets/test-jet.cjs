const assert=require('node:assert/strict')
require('./bush-planes.js')
const {fleet,mount}=globalThis.BushPlanes
const p=fleet.find(q=>q.physics.jet)
function scene(start,input){
 let cb
 const sim={frame:()=>({point:(...a)=>a,local:a=>a}),probe:()=>({close(){},sample:q=>q.map(a=>({ready:true,ground:0,wind:[0,0,0],airDensity:1.225,temperature:288.15,water:null}))}),onStep:f=>{cb=f;return ()=>{cb=null}}}
 const flight=mount({id:p.id,sim,start,controls:()=>input})
 const s=flight.state
 return {s,flight,run(n){for(let j=0;j<n;j++){cb({dt:.05});assert.ok(!s.crashed&&Number.isFinite(s.h),s.status)}}}
}
const input={power:.19},air=scene('air',input)
air.run(100)
assert.ok(air.s.v>100&&air.s.v<110&&air.s.fuelL<p.physics.tankL)
input.gearDown=true;air.run(84);assert.equal(air.s.gear,1)
input.gearDown=false;air.run(84);assert.equal(air.s.gear,0)
input.autoThrottle=true;input.targetMps=133;air.run(15)
assert.ok(air.s.power>.5)
input.ignitionL=false;air.run(10)
assert.ok(air.s.thrustL===0&&air.s.thrustR>0&&air.s.rates[2]<0)
air.flight.setFuel(0);air.run(3);assert.equal(air.s.flowLph,0)
const cmd={power:0,flaps:.45},ground=scene('surface',cmd)
ground.run(60);assert.ok(ground.s.contact&&ground.s.gear===1)
cmd.power=1
let lift,clear
for(let j=0;j<800;j++){
 cmd.pitch=ground.s.v>57&&ground.s.h<6?.32:0
 ground.run(1)
 if(ground.s.v>40&&!ground.s.contact&&!lift)lift=ground.s.n
 if(ground.s.h>12.3){clear=ground.s.n;break}
}
assert.ok(lift&&clear)
console.log('Jet test, first loss of contact / origin past 12.3 m:',lift.toFixed(1),clear.toFixed(1),'m')
const stop=scene('surface',{power:0,brake:true,spoilers:true})
stop.run(40);stop.s.velocity=[0,36,0];stop.run(20)
assert.ok(stop.s.spoilers>.9&&stop.s.v<36&&stop.s.wheels.WheelNose>0)
console.log('Jet thrust, gear, speed controller, engine-out yaw, fuel cutoff, acceleration and spoilers OK')
