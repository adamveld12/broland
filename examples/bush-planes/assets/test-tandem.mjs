import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {addTandem,selectGear} from './tandem.mjs'
import {createAirframe} from './airframe.mjs'
import {worldPoints} from './probes.mjs'
const {fleet,spawn,advance,axes,offsets}=globalThis.BushPlanes
const read=f=>readFileSync(new URL('./models/'+f,import.meta.url))
const bytes=read('tandem.glb')
assert.equal(bytes.readUInt32LE(8),bytes.length)
const size=bytes.readUInt32LE(12),g=JSON.parse(bytes.subarray(20,20+size))
const plane=g.nodes.find(n=>n.name==='Aircraft')
assert.deepEqual(plane.extras.kits,JSON.parse(read('tandem.json')))
const kitNames=Object.keys(plane.extras.kits)
assert.equal(new Set(g.nodes.map(n=>n.name)).size,g.nodes.length)
for(const n of g.nodes)if(n.mesh!=null){
 for(const p of g.meshes[n.mesh].primitives){
  const a=g.accessors[p.attributes.POSITION],view=g.bufferViews[a.bufferView]
  assert.ok(view.byteOffset+view.byteLength<=g.buffers[0].byteLength)
  assert.ok(a.count>0&&a.count%3===0&&p.material<g.materials.length)
 }
}
for(const c of g.animations)for(const channel of c.channels){
 assert.ok(g.nodes[channel.target.node])
 assert.equal(g.accessors[c.samplers[channel.sampler].output].count,5)
}
const nodes=new Map(g.nodes.map(n=>[n.name,{name:n.name,userData:n.extras,position:{},rotation:{set(){}},scale:{setScalar(v){this.value=v}},traverse(){},geometry:{dispose(){}},material:{dispose(){}}}]))
const mesh={getObjectByName:name=>nodes.get(name),position:{copy(){}},quaternion:{setFromRotationMatrix(){}},traverse(){}}
for(const id of kitNames){
 const p=selectGear(mesh,id)
 assert.equal(p.id,id)
 const base=fleet.find(k=>k.id===id)
 assert.deepEqual(base.rig,p.rig)
 for(const name of Object.keys(p.rig))assert.ok(nodes.has(name))
 for(const k of kitNames)assert.equal(nodes.get('Mount_'+k).visible,k===id)
 for(const q of p.points){
  assert.deepEqual(g.nodes.find(n=>n.name===q.node).translation,q.xyz)
  assert.deepEqual(q.fru,base.points[q.index].fru)
 }
 const rig=createAirframe(p)
 const a=rig.step({rpm:1275,doorOpen:true,nav:true,roll:.5,pitch:.5,yaw:.6,trim:.2,flaps:.5,throttle:.85},.1)
 assert.ok(a.Window.z>0&&a.Door.z<0&&a.Propeller.z>0)
 assert.ok(a.CabinTrim.z>0&&a.CabinFlap.x>0)
 assert.ok(a.PedalR.x>0&&a.PedalL.x<0)
 assert.deepEqual(a.Stick,a.StickRear);assert.deepEqual(a.Throttle,a.ThrottleRear)
 for(const x of Object.values(a))assert.ok([x.x,x.y,x.z].every(Number.isFinite))
 const s=spawn(p);s.skis.SkiL=.085
 const [forward,right,up]=axes(s)
 const projected=worldPoints(p,{position:[0,0,0],forward,right,up,skis:s.skis})
 offsets(s).forEach((v,i)=>v.forEach((x,j)=>assert.ok(Math.abs(x-projected[i][j])<1e-6)))
}
for(const p of fleet){
 const b=read(p.id+'.glb'),doc=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)))
 const eye=doc.nodes.find(n=>n.name==='PilotEye').translation
 assert.deepEqual(eye,p.cockpit.eyeXYZ)
 assert.ok(p.airframe==='tandem'?eye[0]===0:eye[0]<0)
}
// Exercise switching and teardown without a browser or renderer.
const noop=()=>{},ctx=new Proxy({},{get:(o,k)=>k==='createLinearGradient'?()=>({addColorStop:noop}):noop})
globalThis.document={createElement:()=>({getContext:()=>ctx})}
class V{ sub(){return this} negate(){return this} makeBasis(){return this} dispose(){} }
const THREE={Vector3:V,Matrix4:V,CanvasTexture:V,MeshBasicMaterial:V}
let loads=0,probes=0,steps=0,tick,sampled
const sim={frame:()=>({point:(...x)=>x,local:x=>x}),onStep(fn){tick=fn;steps++;return ()=>steps--},probe(){probes++;return {sample(v){sampled=v.length;return v.map(()=>({ready:true,airDensity:1.225,wind:[0,0,0],ground:0,water:null}))},close(){probes--}}}}
const unit=await addTandem({THREE,loader:{async loadAsync(){loads++;return {scene:mesh}}},beams:false,scene:{add:noop,remove:noop},sim,controls:()=>({})})
for(const id of ['lynx','osprey','kestrel']){
 unit.flight.setFuel(78);unit.switchGear(id)
 assert.equal(unit.flight.state.fuelL,78)
 tick({dt:.05})
 assert.equal(unit.flight.state.p.id,id)
 assert.equal(sampled,plane.extras.kits[id].points.length)
 assert.deepEqual([loads,steps,probes],[1,1,1])
}
unit.close();unit.close();assert.deepEqual([steps,probes],[0,0])
console.log('Single asset, three gear mounts, cameras, rigs, probes, swaps and cleanup OK')
