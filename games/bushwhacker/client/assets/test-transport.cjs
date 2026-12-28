const assert=require('node:assert/strict')
require('./bush-planes.js')
const {fleet,mount}=globalThis.BushPlanes
for(const p of fleet.filter(q=>q.physics.transport)){
function scene(start,input){
 let cb
 const sim={frame:()=>({point:(...a)=>a,local:a=>a}),probe:()=>({close(){},sample:q=>q.map(a=>({ready:true,ground:0,wind:[0,0,0],airDensity:1.225,temperature:288.15,water:null}))}),onStep:f=>{cb=f;return ()=>{cb=null}}}
 const flight=mount({id:p.id,sim,start,controls:()=>input})
 const s=flight.state
 return {s,flight,run(n){for(let j=0;j<n;j++){cb({dt:.05});if(s.crashed)console.log(s.h,s.v,s.pitch,s.n);assert.ok(!s.crashed&&Number.isFinite(s.h),s.status)}}}
}
for(const ski of p.physics.skiGear?[true,false]:[false]){
 const input={power:0,gearDown:true,flaps:.45,skisDown:ski}
 let {s,run}=scene('surface',input)
 run(80);assert.ok(s.contact&&(!p.physics.skiGear||Math.abs(s.skiLift-(ski?0:.38))<.001))
 input.power=1
 for(let i=0;i<1650;i++){input.pitch=s.v>74?.165:0;run(1);if(s.h>12)break}
 assert.ok(!s.contact&&s.h>12);console.log(p.id,ski?'skis':'wheels','takeoff OK')
}
const input={power:.46},a=scene('air',input)
a.run(100)
assert.ok(a.s.propRPM.every(n=>n>900)&&a.s.fuelL<p.physics.tankL)
input.gearDown=true;a.run(85);assert.equal(a.s.gear,1)
input.gearDown=false;a.run(85);assert.equal(a.s.gear,0)
input.ignition1=false;a.run(40)
assert.ok(a.s.thrustL<a.s.thrustR&&a.s.propRPM[0]<100&&a.s.propRPM[1]>900)
a.flight.setFuel(0);a.run(1);assert.equal(a.s.flowLph,0)
a.flight.close()
console.log(p.id,'gear, fuel and individual engine response OK')
}
