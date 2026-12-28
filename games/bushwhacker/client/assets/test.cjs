// Run with node test.cjs from the extracted kit
const assert=require('node:assert/strict'),fs=require('node:fs')
require('./bush-planes.js')
const {fleet,mount}=globalThis.BushPlanes
for(const p of fleet){
 const model=fs.readFileSync(__dirname+'/'+p.model)
 assert.equal(model.readUInt32LE(8),model.length)
 const gltf=JSON.parse(model.subarray(20,20+model.readUInt32LE(12)))
 if(p.physics.jet){assert.ok(gltf.nodes.some(n=>n.name==='FanL'));continue}
 if(!p.physics.transport)assert.equal(gltf.nodes[1].name,'Propeller')
 assert.deepEqual(p,JSON.parse(fs.readFileSync(__dirname+'/models/'+p.id+'.json')))
 let tick,closed=0,registered=0,poses=0
 const sim={
  frame:()=>({point:(...v)=>v,local:v=>v}),
  onStep(fn){tick=fn;return ()=>tick=null},
  probe(){
   registered++
   let age=0
   return {close(){closed++},sample(points){
    assert.equal(points.length,p.points.length)
    age++
    return points.map(v=>{
     assert.ok(v.every(Number.isFinite))
     return {ready:age>=4,airDensity:1.21,wind:[0,-1,0],ground:p.id==="osprey"?-20:0,water:p.id==='osprey'?{height:0,rise:0}:null}
    })
   }}
  }
 }
 const f=mount({id:p.id,sim,height:96,start:p.physics.transport?'surface':'air',controls:s=>({power:.18,pitch:0}),render:pose=>{
  poses++;assert.ok(pose.position.every(Number.isFinite))
  assert.ok(Math.abs(Math.hypot(...pose.right)-1)<1e-6)
 }})
 for(let j=0;j<3;j++)tick({dt:.1})
 assert.equal(poses,0)
 tick({paused:true,dt:0});assert.equal(f.state.n,0)
 for(let j=0;j<700&&!f.state.contact;j++)tick({dt:.1})
 assert.ok(f.state.contact&&!f.state.crashed)
 console.log(p.name,p.points.length,f.state.status)
 tick({dt:.1,jumped:true})
 assert.ok(f.waiting);assert.equal(f.state.n,0)
 f.close();f.close();assert.equal(closed,registered);assert.equal(tick,null)
}
