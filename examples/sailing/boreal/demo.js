// Local synthetic sea for development. No API calls or network access.
function demoSea(){
 let callback,t=0,last,handle,age=0
 const conditions={wind:8,direction:305,waves:1.3,paused:false}
 function frame(ms){
  const dt=conditions.paused||!last?0:Math.min(.1,(ms-last)/1000);last=ms;t+=dt
  if(callback)callback({dt,paused:conditions.paused,weatherTime:t,weatherDt:dt,jumped:false})
  if(callback)handle=requestAnimationFrame(frame)
 }
 return {conditions,frame:()=>({point:(...p)=>p,local:p=>p}),
 probe:()=>({close(){},sample(points){
  age++
  return points.map(([e,n])=>{
   const a=.15*e+.11*n-1.18*t,b=.33*n-.21*e-1.84*t,h=conditions.waves*.36,d=conditions.direction*Math.PI/180
   const rise=-h*(1.18*Math.cos(a)+.34*1.84*Math.cos(b))
   return {ready:age>4,water:{height:h*(Math.sin(a)+.34*Math.sin(b)),rise,velocity:[.18*h*Math.sin(a),0,rise]},depth:42+2*Math.cos(n*.05),airDensity:1.225,wind:[-Math.sin(d)*conditions.wind,-Math.cos(d)*conditions.wind,0]}
  })
 }}),onStep(fn){callback=fn;handle=requestAnimationFrame(frame);return ()=>{callback=null;cancelAnimationFrame(handle)}}}
}
