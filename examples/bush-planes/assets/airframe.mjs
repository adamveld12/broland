// Engine-independent mixer. Values returned by step are local rotations in radians.
// Apply Y steering first in the parent frame, then local X axle spin (Euler YXZ).
export function createAirframe(config){
 const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v)), d=Math.PI/180
 const initial={doorOpen:false,rpm:0,rampOpen:false,ramp:0,door:0,skisDown:true,spoilersArmed:true,ignition:true,ignitionL:true,ignitionR:true,brake:false,autoThrottle:false,trim:0,gear:1,spoilers:0,n1L:0,n1R:0,rollTrim:0,rudderTrim:0,roll:0,pitch:0,yaw:0,flaps:0,steering:0,groundSpeedMps:0,taxi:false,landing:false,nav:true,strobe:false,throttle:0, SkiLRad:0,SkiRRad:0,TailSkiRad:0}
 const state={...initial},rotation={}
 let clock=0
 function reset(){clock=0;Object.assign(state,initial);for(const k in rotation)delete rotation[k]}
 function step(input={},dt=0){
  for(const key in initial){
   const v=input[key]
   if(typeof initial[key]==='boolean'){if(typeof v==='boolean')state[key]=v}
   else if(Number.isFinite(v))state[key]=v
  }
  // The flight model supplies both channels. Standalone rigs can also accept a latched switch.
  if(config.rig.CargoRamp&&!Number.isFinite(input.ramp)&&!Number.isFinite(input.door)){
   let time=state.door*2+state.ramp*4
   time=clamp(time+(state.rampOpen?1:-1)*Math.max(0,dt),0,6)
   state.door=clamp(time/2,0,1)
   state.ramp=clamp((time-2)/4,0,1)
  }
  clock=(clock+(Number.isFinite(dt)?Math.max(dt,0):0))%1.25
  const signed=k=>clamp(state[k],-1,1)
  const aileron=clamp(22*signed('roll')+3*signed('rollTrim'),-22,22)
  const angles={AileronL:aileron,AileronR:-aileron,ElevatorL:-25*signed('pitch'),ElevatorR:-25*signed('pitch'),Rudder:clamp(30*signed('yaw')+6*signed('rudderTrim'),-30,30),FlapL:40*clamp(state.flaps,0,1),FlapR:40*clamp(state.flaps,0,1)}
  const pose={}
  for(const [key,part] of Object.entries(config.rig)){
   const override=input[key+'Rad']
   const explicit=Number.isFinite(override)
   let x=0,y=0,z=0
   if(part.fixed){pose[key]={x:0,y:0,z:0,lit:false};continue}
   if(part.switch){
    const k=part.switch,v=state[k]
    const target=k==='trim'?clamp(v,-1,1)*1.42:k==='flaps'?(.5-clamp(v,0,1))*1.5:k==='gear'?(clamp(v,0,1)-.5)*1.5:v?-.68:.68
    const last=dt===0?target:rotation[key]??target
    x=rotation[key]=last+clamp(target-last,-dt*9,dt*9)
   }else if(part.radius){
    const speed=input[key+'Mps']??(key.endsWith('A')?input[key.slice(0,-1)+'Mps']:undefined)
    const distance=(Number.isFinite(speed)?speed:state.groundSpeedMps)*(Number.isFinite(dt)?Math.max(0,dt):0)
    x=rotation[key]=explicit?override:((rotation[key]||0)-distance/part.radius)%(2*Math.PI)
    if(key==='WheelNose')y=.55*signed('steering')
    if(key==='TailWheel')y=-35*d*signed('steering')
   }else if(part.propeller){
    z=rotation[key]=explicit?override:((rotation[key]||0)+state.rpm*Math.PI/30*Math.max(0,dt))%(2*Math.PI)
   }else if(part.lever==='trim')z=state.trim*2.5
   else if(part.lever==='flaps')x=.67*state.flaps
   else if(part.pedal)x=part.pedal*signed('yaw')*.34
   else if(key==='Door'||key==='Window'){
    const k=key==='Window'?166:-155,target=state.doorOpen?k*d:0
    const last=rotation[key]??0
    z=rotation[key]=explicit?override:last+clamp(target-last,-dt*2.9,dt*2.9)
   }else if(/^Prop[1-4]$/.test(key)){
    z=rotation[key]=((rotation[key]||0)+(input.propRPM?.[Number(key.at(-1))-1]??0)*Math.PI/30*Math.max(0,dt))%(2*Math.PI)
   }else if(key.startsWith('Fan')){
    z=rotation[key]=((rotation[key]||0)+clamp(state['n1'+key.at(-1)],0,110)*.93*Math.max(0,dt))%(2*Math.PI)
   }else if(key.startsWith('Strut'))x=0
   else if(key.startsWith('Spoiler'))x=-50*d*clamp(state.spoilers,0,1)
   else if(key==='CargoRamp'||key==='CargoDoor')x=explicit?override:part.travelDeg*d*clamp(key==='CargoRamp'?state.ramp:state.door,0,1)
   else if(key.startsWith('Stick')){
    x=18*d*signed('pitch');z=-20*d*signed('roll')
   }else if(key.startsWith('Throttle'))x=d*(20-40*clamp(input.throttles?.[part.engine-1]??input[(key==='Throttle'||key==='Throttle2')?'throttleL':'throttleR']??state.throttle,0,1))
   else if(key.endsWith('Ski')||key.startsWith('Ski'))x=clamp(state[key+'Rad'],-.34,.22)
   else if(!part.light){
    const angle=explicit?override:angles[key]*d
    if(key==='Rudder')y=angle
    else x=angle
   }
   pose[key]={x,y,z,...(part.gear?{lift:(config.physics.gearTravel||1.16)*(1-clamp(state.gear,0,1))+(part.ski?(input.skiLift??(state.skisDown?0:.38)):0),visible:state.gear>.01}:{}),lit:!!state[part.light]&&(part.light!=='strobe'||clock<.09)}
  }
  return pose
 }
 return {step,reset}
}
export function bindAirframe(THREE,root,{beams=true}={}){
 const config=root.getObjectByName('Aircraft')?.userData?.broland
 if(!config?.rig)throw Error('Expected a rigged Broland aircraft')
 const mixer=createAirframe(config),nodes={},lights={},materials=[]
 for(const name in config.rig){
  nodes[name]=root.getObjectByName(name)
  if(!nodes[name])throw Error('Missing aircraft part '+name)
 }
 for(const [name,part] of Object.entries(config.rig)){
  if(!part.light)continue
  const node=nodes[name],taxi=part.light==='taxi'
  node.traverse(o=>{
   if(!o.isMesh)return
   const original=o.material
   o.material=original.clone()
   materials.push({name,o,original})
  })
  if(beams&&['taxi','landing'].includes(part.light)){
   const light=new THREE.SpotLight(taxi?0xffdfac:0xfff8e7,taxi?4500:48000,taxi?55:240,taxi?.43:.17,.48,2)
   light.name=name+'Beam'
   light.position.set(0,0,-.04)
   light.target.position.set(0,-Math.tan(part.downDeg*Math.PI/180),-1.04)
   node.add(light,light.target);lights[name]=light
  }
 }
 function apply(pose){
  for(const [key,node] of Object.entries(nodes)){
   const {x,y,lit}=pose[key]
   if(config.rig[key].gear){node.position.y=config.rig[key].pivot[1]+(pose[key].lift||0);node.visible=pose[key].visible!==false}
   node.rotation.set(x,y,pose[key].z||0,'YXZ')
   if(lights[key])lights[key].visible=lit
  }
  for(const {name,o,original} of materials){
   o.material.emissive.setHex(name==='NavL'?0xff0712:name==='NavR'?0x03ff66:name==='TaxiLight'?0xffdfac:0xfff8e7)
   o.material.emissiveIntensity=pose[name].lit?4:0
   if(o.material.color)o.material.color.copy(original.color).multiplyScalar(pose[name].lit?1:.26)
  }
  return pose
 }
 function update(input={},dt=0){return apply(mixer.step(input,dt))}
 function reset(){mixer.reset();update()}
 function dispose(){
  reset()
  for(const {o,original} of materials.splice(0)){o.material.dispose();o.material=original}
  for(const light of Object.values(lights)){light.target.removeFromParent();light.removeFromParent();light.dispose?.()}
 }
 reset()
 return {nodes,lights,update,apply,reset,dispose}
}
