// Shared, deterministic rig transforms for the WebGL dashboard and Three adapter.
// Column-major glTF local matrices. The yacht parent supplies the world pose.
(function(root){
const {sin,cos,atan2,hypot,PI}=Math,D=PI/180
const limit=(v,min,max)=>Math.max(min,Math.min(max,v))
const approach=(v,t,d)=>v+limit(t-v,-d,d)
const reduction=2.5
const wrap=x=>atan2(sin(x),cos(x))
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i])
const mul=(a,s)=>a.map(x=>x*s),dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0)
const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u]
const unit=a=>mul(a,1/hypot(...a))
const yaw=([x,y,z],a)=>[x*cos(a)-z*sin(a),y,x*sin(a)+z*cos(a)]
const spin=([x,y,z],a)=>[x,y*cos(a)-z*sin(a),y*sin(a)+z*cos(a)]
const I=v=>v,zero=[0,0,0]
function initial(){
 return {engineRpm:0,propRpm:0,propAngle:0,rudder:0,wheel:0,main:0,genoa:0,tack:1,rotor:0,yaw:0,rpm:0,watts:0,wh:0,apparent:0,relativeFrom:0,trueSpeed:0,trueFrom:0}
}
function advance(m,dt,b,axes,wind,density,awa,aws,controls){
 if(!dt)return
 // The driver accepts measured engine RPM or derives it from the throttle.
 const old=m.engineRpm
 const demand=limit(controls.power??0,0,100)*30
 const measured=Number.isFinite(controls.engineRpm)
 const rate=demand>old?1800:2300
 m.engineRpm=measured?Math.max(0,controls.engineRpm):approach(old,demand,rate*dt)
 m.propRpm=m.engineRpm/reduction
 // Exact integral over the ramp plus any remainder at constant RPM.
 const ramp=measured?0:Math.abs(m.engineRpm-old)/rate
 const turns=(m.engineRpm*dt+(old-m.engineRpm)*ramp*.5)/(60*reduction)
 m.propAngle=(m.propAngle+turns*2*PI)%(2*PI)
 const relative=[wind[0]-b.speed*sin(b.heading),wind[1]-b.speed*cos(b.heading),wind[2]-b.vz]
 const ahead=-dot(axes[0],relative),right=-dot(axes[2],relative)
 m.trueSpeed=hypot(wind[0],wind[1]);m.trueFrom=atan2(-wind[0],-wind[1])
 m.apparent=hypot(ahead,right)
 if(m.apparent>.15)m.relativeFrom=atan2(right,ahead)
 m.rudder=approach(m.rudder,limit(controls.rudder,-35,35)*D,48*D*dt)
 m.wheel=m.rudder*12
 if(aws>.3&&Math.abs(sin(awa))>.065)m.tack=sin(awa)>0?-1:1
 m.main=approach(m.main,m.tack*limit(controls.trim,5,90)*D,45*D*dt)
 m.genoa=approach(m.genoa,m.tack*limit(controls.genTrim??controls.trim,5,90)*D,55*D*dt)
 if(m.apparent>.15)m.yaw=wrap(m.yaw+limit(wrap(m.relativeFrom-m.yaw),-1.6*dt,1.6*dt))
 // Free yaw, first-order spool and estimated electrical output, no battery model.
 const axial=Math.max(0,m.apparent*cos(m.relativeFrom-m.yaw))
 const target=limit((axial-2)*44,0,420)
 m.rpm+=(target-m.rpm)*(1-Math.exp(-dt/(target>m.rpm?1.45:2.5)))
 if(m.rpm<.01)m.rpm=0
 m.rotor=(m.rotor+m.rpm*dt*PI/30)%(2*PI)
 m.watts=axial<2.5?0:Math.min(400,.5*density*PI*.568**2*.27*axial**3*Math.min(1,m.rpm/Math.max(1,target)))
 m.wh+=m.watts*dt/3600
}
// Rotate each horizontal sail section about its point on the sloped luff.
function cloth(v,slope,a){
 const offset=slope*v[1]
 return add(yaw(sub(v,[offset,0,0]),a),[offset,0,0])
}
function sheet(oldDir,newDir){
 const a=unit(oldDir),b=unit(newDir)
 const u=unit(cross(a,[0,1,0])),v=cross(a,u)
 const t=unit(cross(b,[0,1,0])),w=cross(b,t)
 return q=>add(mul(newDir,dot(a,q)/hypot(...oldDir)),add(mul(t,dot(u,q)),mul(w,dot(v,q))))
}
function matrix(name,p,m){
 let fn=I,origin=p
 switch(name){
 case 'TurbineYaw':fn=v=>yaw(v,m.yaw);break
 case 'TurbineRotor':
  origin=add([-6.86,4.7,-1.59],yaw([.26,0,0],m.yaw))
  fn=v=>yaw(spin(v,m.rotor),m.yaw);break
 case 'WheelPort':case 'WheelStarboard':fn=v=>spin(v,m.wheel);break
 case 'Propeller':{
  const axis=unit([1,.11,0]),a=m.propAngle
  fn=v=>add(add(mul(v,cos(a)),mul(cross(axis,v),sin(a))),mul(axis,dot(axis,v)*(1-cos(a))))
  break
 }
 case 'Rudder':fn=v=>yaw(v,-m.rudder);break
 // These reach aft of their pivots, so a turn to starboard (+) is a negative yaw, as for the rudder.
 case 'Boom':fn=v=>yaw(v,-m.main);break
 case 'Mainsail':fn=v=>cloth(v,-.24/14.97,-m.main);break
 case 'Genoa':fn=v=>cloth(v,-6.48/16.24,-m.genoa);break
 case 'MainSheet':case 'GenoaSheet':{
  const main=name==='MainSheet',a=main?m.main:m.genoa
  const tack=main?[.68,3.63,0]:[7.11,2.31,0],clew=main?[-5.66,.12,0]:[-6.87,.68,0]
  const end=add(tack,cloth(clew,main?-.24/14.97:-6.48/16.24,-a))
  // One active genoa sheet. Walk the lead across on a tack.
  if(!main)origin=[p[0],p[1],p[2]*limit(a/(5*D),-1,1)]
  fn=sheet(sub(add(tack,clew),p),sub(end,origin));break
 }}
 return [...fn([1,0,0]),0,...fn([0,1,0]),0,...fn([0,0,1]),0,...origin,1]
}
function shown(name,controls,cut=false){
 if(cut)return ['Hull','Foils','Interior','Rudder','Propeller'].includes(name)
 if(name==='Mainsail'||name==='MainSheet')return controls.main
 if(name==='Genoa'||name==='GenoaSheet')return controls.genoa
 return true
}
root.BorealMotion={initial,advance,matrix,shown}
})(globalThis)
