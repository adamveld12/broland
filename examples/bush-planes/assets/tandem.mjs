// Gear selection for a single loaded tandem.glb. Only one kit receives poses.
import './bush-planes.js'
import {bindAirframe} from './airframe.mjs'
import {bindCockpit,fromFlight} from './instruments.mjs'

export function selectGear(mesh,id){
 const root=mesh.getObjectByName('Aircraft')
 const kits=root?.userData.kits
 if(!kits||!Object.hasOwn(kits,id))throw new RangeError('Expected tandem.glb and kestrel, lynx or osprey')
 const mounts=Object.values(kits).map(p=>[mesh.getObjectByName(p.kitNode),p.id===id])
 if(mounts.some(([node])=>!node))throw Error('Missing gear mount')
 for(const [node,active] of mounts){
  node.scale.setScalar(active?1:0)
  node.visible=active
 }
 root.userData.broland=kits[id]
 return kits[id]
}

export async function addTandem({THREE,loader,scene,id='kestrel',origin=()=>[0,0,0],onPose,airframeInput,beams=true,...options}){
 const {scene:mesh}=await loader.loadAsync(new URL('./models/tandem.glb',import.meta.url).href)
 const vector=a=>new THREE.Vector3(...a),basis=new THREE.Matrix4()
 let flight,airframe,cockpit,closed=false,last
 function release(){
  flight?.close();airframe?.dispose();cockpit?.dispose()
  flight=airframe=cockpit=last=null
 }
 function close(){
  if(closed)return
  closed=true;release();scene.remove(mesh)
  mesh.traverse(o=>{if(o.isMesh){o.geometry.dispose();for(const m of [o.material].flat())m.dispose()}})
 }
 function switchGear(next,start=options.start||'air'){
  if(closed)throw Error('Plane closed')
  if(!['kestrel','osprey','lynx'].includes(next))throw new RangeError('Invalid gear preset')
  const fuelL=flight?.state.fuelL??options.fuelL
  release();mesh.visible=false
  try{
   const config=selectGear(mesh,next)
   airframe=bindAirframe(THREE,mesh,{beams})
   cockpit=bindCockpit(THREE,mesh)
   flight=globalThis.BushPlanes.mount({...options,start,fuelL,id:config.id,render(pose){
    const {position,forward,right,up,state:s,step}=pose
    if(last!==s){airframe.reset();last=s}
    mesh.position.copy(vector(position).sub(vector(origin())))
    mesh.quaternion.setFromRotationMatrix(basis.makeBasis(vector(right),vector(up),vector(forward).negate()))
    cockpit.update(fromFlight(s))
    airframe.update({...globalThis.BushPlanes.rigInputs(s),...airframeInput?.(pose)},step.paused?0:step.dt)
    mesh.visible=true;onPose?.(pose,mesh)
   }})
   return config
  }catch(e){close();throw e}
 }
 scene.add(mesh)
 try{switchGear(id)}catch(e){close();throw e}
 return {mesh,switchGear,close,get flight(){return flight},get airframe(){return airframe},get cockpit(){return cockpit}}
}
