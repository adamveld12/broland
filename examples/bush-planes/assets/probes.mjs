// Pass an ECEF position in metres and three ECEF unit vectors.
// The position is the Aircraft node origin, not the gear or mesh bounding-box center.
export function worldPoints(config,{position,forward,right,up}) {
 return config.points.map(({fru:[f,r,u]}) =>
   [0,1,2].map(i=>position[i]+f*forward[i]+r*right[i]+u*up[i]))
}
export function attachProbes(sim,config,getPose,onSamples) {
 const probe=sim.probe()
 let off,closed=false
 function close(){if(closed)return;closed=true;try{off?.()}finally{probe.close()}}
 try {
  off=sim.onStep(step=>{
   try{
    const pose=getPose(step)
    const samples=probe.sample(worldPoints(config,pose))
    if(samples.every(s=>s.ready))onSamples(samples,step,pose)
   }catch(e){close();throw e}
  })
 }catch(e){close();throw e}
 return close
}
