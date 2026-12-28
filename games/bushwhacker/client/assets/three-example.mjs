// Pass in your own THREE namespace, GLTFLoader instance and planet scene.
// Scene coordinates must be Earth-fixed metres, with the optional origin subtracted.
import './bush-planes.js'
import {bindAirframe} from './airframe.mjs'
import {bindCockpit,fromFlight} from './instruments.mjs'
export async function addPlane({THREE,loader,scene,id='kestrel',origin=()=>[0,0,0],onPose,airframeInput,beams=true, ...options}){
 const {model}=globalThis.BushPlanes.fleet.find(p=>p.id===id)
 const gltf=await loader.loadAsync(new URL(model,import.meta.url).href)
 const mesh=gltf.scene
 const cockpit=bindCockpit(THREE,mesh)
 const airframe=bindAirframe(THREE,mesh,{beams})
 const prop=mesh.getObjectByName("Propeller")
 mesh.visible=false
 scene.add(mesh)
 const vector=a=>new THREE.Vector3(...a)
 const basis=new THREE.Matrix4()
 let flight
 function dispose(){
  airframe.dispose()
  cockpit.dispose()
  scene.remove(mesh)
  mesh.traverse(o=>{if(o.isMesh){o.geometry.dispose();for(const m of [o.material].flat())m.dispose()}})
 }
 try{
  flight=globalThis.BushPlanes.mount({...options,id,render(pose){
   const {position,forward,right,up}=pose
   mesh.visible=true
   cockpit.update(fromFlight(pose.state))
   const s=pose.state
   if(airframe.lastState!==s){airframe.reset();airframe.lastState=s}
   airframe.update({...globalThis.BushPlanes.rigInputs(s),...airframeInput?.(pose)},pose.step.paused?0:pose.step.dt)
   if(prop&&!airframe.nodes.Propeller)prop.rotation.z=pose.state.prop
   mesh.position.copy(vector(position).sub(vector(origin())))
   mesh.quaternion.setFromRotationMatrix(basis.makeBasis(vector(right),vector(up),vector(forward).negate()))
   onPose?.(pose,mesh)
  }})
 }catch(error){dispose();throw error}
 return {flight,mesh,cockpit,airframe,close(){flight.close();dispose()}}
}

// Alternative to addPlane: receive motion from an open, same-origin Flight Lab.
// This receiver does not start a second simulation or allocate extra probes.
export async function followPanel({THREE,loader,scene,origin=()=>[0,0,0],onPose,beams=true}){
 const models=new Map(),cockpits=new Map(),rigs=new Map()
 const vector=a=>new THREE.Vector3(...a)
 const basis=new THREE.Matrix4()
 function hide(){for(const mesh of models.values())mesh.visible=false}
 function receive({detail}){
  const {id,position,right,up,forward,prop}=detail
  const mesh=models.get(id)
  if(!mesh)return
  hide()
  if(detail.airframe)rigs.get(id).apply(detail.airframe)
  cockpits.get(id).update(detail.telemetry)
  mesh.visible=true
  mesh.position.copy(vector(position).sub(vector(origin())))
  mesh.quaternion.setFromRotationMatrix(basis.makeBasis(vector(right),vector(up),vector(forward).negate()))
  const propeller=mesh.getObjectByName('Propeller');if(propeller&&!detail.airframe?.Propeller)propeller.rotation.z=prop
  onPose?.(detail,mesh)
 }
 function close(){
  window.removeEventListener('bush-plane-pose',receive)
  window.removeEventListener('bush-plane-stop',hide)
  for(const panel of cockpits.values())panel.dispose()
  cockpits.clear()
  for(const rig of rigs.values())rig.dispose()
  rigs.clear()
  for(const mesh of models.values()){
   scene.remove(mesh)
   mesh.traverse(o=>{if(o.isMesh){o.geometry.dispose();for(const m of [o.material].flat())m.dispose()}})
  }
  models.clear()
 }
 try{
  for(const p of globalThis.BushPlanes.fleet){
   const {scene:mesh}=await loader.loadAsync(new URL(p.model,import.meta.url).href)
   mesh.visible=false
   models.set(p.id,mesh)
   rigs.set(p.id,bindAirframe(THREE,mesh,{beams}))
   cockpits.set(p.id,bindCockpit(THREE,mesh))
   scene.add(mesh)
  }
 }catch(error){close();throw error}
 window.addEventListener('bush-plane-pose',receive)
 window.addEventListener('bush-plane-stop',hide)
 return {close,rigs}
}
