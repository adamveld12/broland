// Optional adapter for an existing Three.js renderer. Pass its own THREE and
// GLTFLoader instance. The supplied sim API does not expose a scene or camera.
import './motion.js'
export async function mountBoat({THREE,loader,scene,worldToScene,source=window,url=new URL('./Boreal-47-2.glb',import.meta.url).href}){
 if(typeof worldToScene!=='function')throw Error('Supply a planet-position to scene-position conversion')
 const {scene:model}=await loader.loadAsync(url)
 const nodes=model.children.map(obj=>({obj,pivot:obj.position.toArray()}))
 let cut=false,last
 function articulate(p){
  for(const {obj,pivot} of nodes){
   obj.matrixAutoUpdate=false
   obj.visible=globalThis.BorealMotion.shown(obj.name,p.controls,cut)
   obj.matrix.fromArray(globalThis.BorealMotion.matrix(obj.name,pivot,p.motion))
   obj.matrixWorldNeedsUpdate=true
  }
 }
 model.matrixAutoUpdate=false
 model.visible=false
 scene.add(model)
 const asPoint=p=>new THREE.Vector3(...worldToScene(p))
 function applyPose(p){
  model.visible=p.status==='Under way'||p.status==='Paused'
  if(!model.visible)return
  const center=asPoint(p.position)
  const axes=p.worldAxes.map(axis=>asPoint(p.position.map((v,i)=>v+axis[i])).sub(center))
  model.matrix.makeBasis(...axes).setPosition(center)
  model.matrixWorldNeedsUpdate=true
  last=p;articulate(p)
 }
 const listen=e=>applyPose(e.detail)
 source?.addEventListener('boreal-pose',listen)
 const hide=()=>{model.visible=false}
 source?.addEventListener('boreal-stop',hide)
 return {model,applyPose,setInterior(enabled){cut=!!enabled;if(last)articulate(last)},dispose(){
  source?.removeEventListener('boreal-pose',listen)
  source?.removeEventListener('boreal-stop',hide)
  scene.remove(model)
  const resources=new Set()
  model.traverse(o=>{if(o.geometry)resources.add(o.geometry);if(o.material)for(const m of [o.material].flat())resources.add(m)})
  resources.forEach(r=>r.dispose())
 }}
}
