import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createAirframe,bindAirframe} from './airframe.mjs'
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6)
class Dummy {
 constructor(){this.position={set(...p){this.xyz=p}}}
 removeFromParent(){this.removed=true}
}
class SpotLight extends Dummy {constructor(){super();this.target=new Dummy()}}
for(const id of ['kestrel','osprey','lynx']){
 const file=readFileSync(new URL('./models/'+id+'.glb',import.meta.url))
 const g=JSON.parse(file.subarray(20,20+file.readUInt32LE(12)))
 const cfg=g.nodes.find(n=>n.name==='Aircraft').extras.broland
 const mixer=createAirframe(cfg)
 const pose=mixer.step({roll:1,pitch:1,yaw:-1,flaps:.5,steering:.5,groundSpeedMps:2,landing:true},.1)
 close(pose.AileronL.x,-pose.AileronR.x);close(pose.AileronL.x,22*Math.PI/180)
 close(pose.ElevatorL.x,-25*Math.PI/180);close(pose.ElevatorR.x,pose.ElevatorL.x)
 close(pose.Rudder.y,-Math.PI/6);close(pose.FlapR.x,Math.PI/9);close(pose.FlapL.x,pose.FlapR.x)
 assert.ok(pose.LandingLightL.lit&&pose.LandingLightR.lit&&!pose.TaxiLight.lit)
 if(id==='kestrel'){
  close(pose.WheelL.x,-.2/.46);close(pose.TailWheel.x,-.2/.17);assert.ok(pose.TailWheel.y<0)
  close(mixer.step({},0).WheelL.x,pose.WheelL.x)
  const diff=mixer.step({WheelLMps:0,WheelRMps:1,TailWheelRad:.55},.1)
  close(diff.WheelL.x,pose.WheelL.x);close(diff.WheelR.x,-.3/.46);close(diff.TailWheel.x,.55)
 }else assert.ok(!pose.WheelL&&!pose.TailWheel)
 mixer.reset()
 const control=mixer.step({pitch:.5,roll:-1,throttle:1,nav:true,strobe:true,SkiLRad:.08,SkiRRad:-.04,TailSkiRad:.17},.02)
 assert.ok(control.Stick.x>0&&control.Stick.z>0&&control.Throttle.x<0)
 assert.ok(control.NavL.lit&&control.NavR.lit&&control.StrobeL.lit&&control.StrobeR.lit)
 const dark=mixer.step({nav:false},.2)
 assert.ok(!dark.NavL.lit&&!dark.NavR.lit&&!dark.StrobeL.lit&&!dark.StrobeR.lit)
 if(id==='lynx'){
  close(control.SkiL.x,.08);close(control.SkiR.x,-.04);close(control.TailSki.x,.17)
 }
 const nodes={Aircraft:{userData:{broland:cfg}}}
 for(const [name,meta] of Object.entries(cfg.rig)){
  const n=g.nodes.find(q=>q.name===name)
  assert.deepEqual(n.translation,meta.pivot)
  assert.ok(g.meshes[n.mesh].primitives.length)
  nodes[name]={isMesh:true,material:{clone:()=>({dispose(){},emissive:{setHex(){}}})},rotation:{set(x,y,z,order){this.x=x;this.y=y;assert.equal(order,'YXZ')}},traverse(f){f(this)},add(){}}
 }
 for(const clip of g.animations)for(const c of clip.channels){
  const n=g.nodes[c.target.node],s=clip.samplers[c.sampler]
  assert.ok(cfg.rig[n.name]);assert.equal(g.accessors[s.output].count,5)
  assert.equal(g.accessors[s.output].type,'VEC4')
 }
 const root={getObjectByName:k=>nodes[k]},rig=bindAirframe({SpotLight},root)
 rig.apply(pose);assert.equal(rig.lights.LandingLightL.visible,true)
 rig.update({taxi:true,landing:false,AileronLRad:.12})
 close(nodes.AileronL.rotation.x,.12)
 assert.ok(rig.lights.TaxiLight.visible&&!rig.lights.LandingLightL.visible)
 assert.ok(nodes.TaxiLight.material.emissiveIntensity>0)
 rig.dispose();assert.ok(rig.lights.TaxiLight.removed);close(nodes.AileronL.rotation.x,0)
 console.log(id,'mechanisms, clips and mock light adapter OK')
}
