const assert=require('node:assert/strict')
require('./motion.js');require('./boreal.js')
let step,closed=0,off=0,count=0,p,last,mode='wait',origin=6371000
const sim={
 frame(){const x=origin;return {point:(e,n,u)=>[x+u,e,n],local:([x,y,z])=>[y,z,x]}},
 probe(){return {sample(points){
  assert.equal(points.length,12)
  count++
  if(mode==='fail')throw Error('GPU test')
  return points.map((_,i)=>({ready:mode!=='wait',wind:[0,7,-3],airDensity:1.22,depth:mode==='shallow'?1:65,
   water:mode==='wait'||mode==='land'&&i===2?null:{height:Math.sin(count*.018+i*.1),rise:.25,velocity:[0,0,0]}}))
 },close(){closed++}}},
 onStep(cb){step=cb;return ()=>off++}
}
let error
const b=Boreal.attach(sim,{onPose:q=>p=q,onError:e=>error=e,controls:{power:45}})
function run(x={}){step({dt:.05,weatherDt:180,paused:false,jumped:false,...x})}
run();assert.equal(p.status,'Acquiring water');assert.equal(p.clock,0)
mode='ok';run();assert.equal(p.clock,.05);assert(p.speed>0);assert(p.drive>0)
b.controls.main=b.controls.genoa=false;run();assert.equal(p.drive,0)
last=p;run({paused:true,dt:0});for(let k of ['east','north','height','heading','speed','roll','pitch','clock','motion'])assert.deepEqual(p[k],last[k])
b.controls.rudder=15
for(let i=0;i<1600;i++)run()
assert(p.east!==0&&p.north!==0)
for(const v of p.worldAxes)assert(Math.abs(Math.hypot(...v)-1)<1e-6)
mode='land';run();assert.equal(p.status,'Dry land');assert.equal(p.speed,0)
mode='shallow';run();assert.equal(p.status,'Shallow water')
mode='wait';origin+=200;run({jumped:true});assert.deepEqual(p.position,[origin,0,0])
mode='ok';run();assert.equal(p.status,'Under way')
b.reset();run({dt:0,paused:true});assert.equal(p.clock,0)
mode='fail';run();assert.equal(error.message,'GPU test');b.close();assert.equal(closed,1);assert.equal(off,1)
console.log('Adapter checks passed:',count,'samples, 12 points each')
