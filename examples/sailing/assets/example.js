// Load motion.js and boreal.js first on the Broland page. This headless example runs without
// the dashboard. The active renderer may listen for the same pose events.
(() => {
 const sim=window.broland?.sim
 if(!sim)throw Error('Open the simulator near water before running example.js')
 window.borealExample?.close()
 let next=0
 const boat=Boreal.attach(sim,{
  heading:0,controls:{power:25,trim:35,genTrim:28,main:true,genoa:true,rudder:0},
  onPose(p){
   window.dispatchEvent(new CustomEvent('boreal-pose',{detail:p}))
   if(performance.now()>=next){
    next=performance.now()+1000
    console.log(p.status,'heading °',Math.round(p.heading*180/Math.PI),'m/s',p.speed.toFixed(2),'prop rpm',p.motion.propRpm.toFixed(0),'turbine rpm',p.motion.rpm.toFixed(0),'watts',p.motion.watts.toFixed(1))
   }
  },
  onError(e){window.dispatchEvent(new Event('boreal-stop'));console.error(e)}
 })
 const close=()=>{boat.close();window.dispatchEvent(new Event('boreal-stop'));removeEventListener('pagehide',close)}
 window.borealExample={controls:boat.controls,reset:boat.reset,close}
 addEventListener('pagehide',close)
})()
