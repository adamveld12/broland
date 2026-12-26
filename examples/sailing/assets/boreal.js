// Broland adapter. All distances in metres, time in seconds, angles in radians.
// Local vectors use east,north,up. Model coordinates are forward,up,starboard.
(function(root){
'use strict'
const {sin,cos,atan2,hypot,PI}=Math,rad=PI/180,clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const stations=[[0,0],[5.6,0],[3,1.35],[3,-1.35],[0,1.85],[0,-1.85],[-3,1.65],[-3,-1.65],[-5.8,1.2],[-5.8,-1.2],[.57,0,18.86],[-6.86,-1.59,4.7]]
function axes(h,p,r){
 const f=[sin(h)*cos(p),cos(h)*cos(p),sin(p)],s=[cos(h),-sin(h),0],u=[-sin(h)*sin(p),-cos(h)*sin(p),cos(p)]
 return [f,u.map((x,i)=>x*cos(r)+s[i]*sin(r)),s.map((x,i)=>x*cos(r)-u[i]*sin(r))]
}
function attach(sim,options={}){
 if(!root.BorealMotion)throw Error('Load motion.js before attaching the driver')
 const controls={rudder:0,power:0,main:true,genoa:true,trim:35,...options.controls}
 let motion,frame,probe,off,closed=false,state,started,clock=0,resetRequested=false
 function reset(){
  motion=BorealMotion.initial();frame=sim.frame();started=false;clock=0
  state={east:0,north:0,height:0,speed:0,heading:(options.heading??0)*rad,roll:0,pitch:0,vz:0,vr:0,vp:0,yaw:0}
 }
 reset()
 probe=sim.probe()
 function close(){if(closed)return;closed=true;try{off?.()}finally{probe.close()}}
 function tick(step){
  if(step.jumped||resetRequested){reset();resetRequested=false}
  const b=state,dt=step.paused?0:clamp(step.dt,0,.1)
  const point=(x,y,z=0)=>{
   const [f,u,r]=basis
   const offset=f.map((v,i)=>v*x+u[i]*z+r[i]*y)
   return frame.point(b.east+offset[0],b.north+offset[1],b.height+offset[2])
  }
  let basis=axes(b.heading,b.pitch,b.roll)
  const samples=probe.sample(stations.map(p=>point(...p)))
  // Copy scalar values immediately. Broland recycles its sample objects.
  const hull=samples.slice(0,10),mast=samples[10],hub=samples[11]
  const heights=hull.map(q=>q.ready&&q.water?q.water.height:null)
  const ready=samples.every(q=>q.ready)
  const depth=ready?Math.min(...hull.map(q=>q.depth)):null
  const wind=frame.local(mast.wind??[0,0,0]),rho=mast.airDensity??1.225
  const windSpeed=hypot(wind[0],wind[1]),windFrom=atan2(-wind[0],-wind[1])
  let status=!ready?'Acquiring water':heights.includes(null)?'Dry land':depth+Math.min(...heights)<2.48?'Shallow water':step.paused?'Paused':'Under way'
  if(hypot(b.east,b.north)>1900)status='Recenter required'
  let awa=0,aws=0,drive=0
  if(status==='Under way'||status==='Paused'){
   const avg=a=>a.reduce((x,y)=>x+y,0)/a.length
   const mean=avg(heights),rise=avg(hull.map(q=>q.water.rise))
   const pitch=Math.atan((heights[1]-(heights[8]+heights[9])/2)/11.4)
   const slope=avg([2,4,6,8].map(i=>(heights[i+1]-heights[i])/(2*stations[i][1])))
   const flow=frame.local(hull[0].water.velocity)
   if(!started&&dt>0){Object.assign(b,{height:mean,vz:rise,pitch,roll:Math.atan(slope)});started=true}
   const fore=wind[0]*sin(b.heading)+wind[1]*cos(b.heading)-b.speed
   const side=wind[0]*cos(b.heading)-wind[1]*sin(b.heading)
   awa=atan2(-side,-fore);aws=hypot(fore,side)
   BorealMotion.advance(motion,dt,b,basis,frame.local(hub.wind??mast.wind??[0,0,0]),hub.airDensity??rho,awa,aws,controls)
   const angle=Math.abs(awa),optimal=clamp(angle*.55,8*rad,85*rad)
   const efficiency=a=>Math.exp(-(((Math.abs(a)-optimal)/.68)**2))*clamp((angle-28*rad)/(.55),0,1)
   const load=.5*rho*aws*aws*((controls.main?45*efficiency(motion.main):0)+(controls.genoa?55*efficiency(motion.genoa):0))
   drive=load*(.78*sin(angle)+.48*Math.max(0,-cos(angle)))
   const heel=clamp(Math.atan(slope)-load*sin(awa)*.000026,-.64,.64)
   // Reduced-order motion response, split into short real-time substeps.
   const n=Math.ceil(dt/.02)
   for(let i=0;i<n;i++){
    const t=dt/n,relative=b.speed-flow[0]*sin(b.heading)-flow[1]*cos(b.heading)
    b.speed+=t*(drive+Math.min(motion.propRpm,1200)*(5000/1200)-240*relative*Math.abs(relative)-100*Math.max(0,b.speed-3)**3)/14500
    b.speed=clamp(b.speed,-2,7)
    b.yaw+=(motion.rudder*b.speed/11-b.yaw)*t*1.4
    b.heading=(b.heading+b.yaw*t+2*PI)%(2*PI)
    b.east+=sin(b.heading)*b.speed*t;b.north+=cos(b.heading)*b.speed*t
    b.vz+=(13*(mean-b.height)+5*(rise-b.vz))*t;b.height+=b.vz*t
    b.vp+=(10*(pitch-b.pitch)-4*b.vp)*t;b.pitch+=b.vp*t
    b.vr+=(4*(heel-b.roll)-1.65*b.vr)*t;b.roll+=b.vr*t
   }
   clock+=dt
  }else if(ready&&dt>0){b.speed=0;b.yaw=0}
  basis=axes(b.heading,b.pitch,b.roll)
  const position=frame.point(b.east,b.north,b.height)
  // Subtract a nearby point so axes work with either arrays or typed arrays.
  const worldAxes=basis.map(v=>{
   const end=frame.point(b.east+v[0],b.north+v[1],b.height+v[2])
   return Array.from(end,(q,i)=>q-position[i])
  })
  options.onPose?.({...b,motion:{...motion},basis,worldAxes,position:Array.from(position),controls:{...controls},clock,status,ready,heights,depth,windSpeed,windFrom,awa,aws,drive,rho,weatherTime:step.weatherTime})
 }
 try{off=sim.onStep(step=>{try{tick(step)}catch(err){close();if(options.onError)options.onError(err);else console.error(err)}})}catch(err){close();throw err}
 return {controls,close,reset(){resetRequested=true}}
}
root.Boreal={attach,stations,axes}
})(globalThis)
