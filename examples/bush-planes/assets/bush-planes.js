(()=>{
const fleet=[{
  "id": "kestrel",
  "name": "Kestrel",
  "gear": "Tundra tires",
  "color": "#ffb016",
  "span": 10.6,
  "mass": 690,
  "area": 16,
  "thrust": 2550,
  "cd": 0.039,
  "model": "models/kestrel.glb",
  "points": [
    {
      "name": "center",
      "role": "air",
      "fru": [
        0,
        0,
        0
      ],
      "index": 0,
      "node": "probe_00_center",
      "xyz": [
        0,
        0,
        0
      ]
    },
    {
      "name": "LWing",
      "role": "lift",
      "fru": [
        0,
        -2.756,
        0.93
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -2.756,
        0.93,
        0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -0.2,
        -5.3,
        1
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -5.3,
        1,
        0.2
      ]
    },
    {
      "name": "L",
      "role": "wheel",
      "fru": [
        0.42,
        -1.08,
        -1.64
      ],
      "index": 3,
      "node": "probe_03_L",
      "xyz": [
        -1.08,
        -1.64,
        -0.42
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0,
        2.756,
        0.93
      ],
      "index": 4,
      "node": "probe_04_RWing",
      "xyz": [
        2.756,
        0.93,
        0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -0.2,
        5.3,
        1
      ],
      "index": 5,
      "node": "probe_05_RTip",
      "xyz": [
        5.3,
        1,
        0.2
      ]
    },
    {
      "name": "R",
      "role": "wheel",
      "fru": [
        0.42,
        1.08,
        -1.64
      ],
      "index": 6,
      "node": "probe_06_R",
      "xyz": [
        1.08,
        -1.64,
        -0.42
      ]
    },
    {
      "name": "tail",
      "role": "wheel",
      "fru": [
        -4.7,
        0,
        -0.44
      ],
      "index": 7,
      "node": "probe_07_tail",
      "xyz": [
        0,
        -0.44,
        4.7
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -4.4,
        0,
        0.23
      ],
      "index": 8,
      "node": "probe_08_stabilizer",
      "xyz": [
        0,
        0.23,
        4.4
      ]
    },
    {
      "name": "prop",
      "role": "strike",
      "fru": [
        1.9,
        0,
        -1.104026
      ],
      "index": 9,
      "node": "probe_09_prop",
      "xyz": [
        0,
        -1.104026,
        -1.9
      ]
    }
  ],
  "units": "m",
  "fruAxes": [
    "forward",
    "right",
    "up"
  ],
  "xyzAxes": [
    "right",
    "up",
    "aft"
  ],
  "propellerNode": "Propeller",
  "propellerAxis": [
    0,
    0,
    1
  ],
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      1440,
      640
    ]
  }
},{
  "id": "osprey",
  "name": "Osprey",
  "gear": "Twin floats",
  "color": "#f0422d",
  "span": 13.4,
  "mass": 1420,
  "area": 24,
  "thrust": 5300,
  "cd": 0.058,
  "model": "models/osprey.glb",
  "points": [
    {
      "name": "center",
      "role": "air",
      "fru": [
        0.0,
        0.0,
        0.0
      ],
      "index": 0,
      "node": "probe_00_center",
      "xyz": [
        0.0,
        0.0,
        -0.0
      ]
    },
    {
      "name": "LWing",
      "role": "lift",
      "fru": [
        0.0,
        -3.484,
        1.1439
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -3.484,
        1.1439,
        -0.0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -0.246,
        -6.7,
        1.23
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -6.7,
        1.23,
        0.246
      ]
    },
    {
      "name": "L0",
      "role": "float",
      "fru": [
        -2.829,
        -1.3284,
        -1.794263
      ],
      "index": 3,
      "node": "probe_03_L0",
      "xyz": [
        -1.3284,
        -1.794263,
        2.829
      ]
    },
    {
      "name": "L1",
      "role": "float",
      "fru": [
        -1.23,
        -1.3284,
        -2.0172
      ],
      "index": 4,
      "node": "probe_04_L1",
      "xyz": [
        -1.3284,
        -2.0172,
        1.23
      ]
    },
    {
      "name": "L2",
      "role": "float",
      "fru": [
        0.3198,
        -1.3284,
        -2.1279
      ],
      "index": 5,
      "node": "probe_05_L2",
      "xyz": [
        -1.3284,
        -2.1279,
        -0.3198
      ]
    },
    {
      "name": "L3",
      "role": "float",
      "fru": [
        2.6076,
        -1.3284,
        -1.968
      ],
      "index": 6,
      "node": "probe_06_L3",
      "xyz": [
        -1.3284,
        -1.968,
        -2.6076
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0.0,
        3.484,
        1.1439
      ],
      "index": 7,
      "node": "probe_07_RWing",
      "xyz": [
        3.484,
        1.1439,
        -0.0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -0.246,
        6.7,
        1.23
      ],
      "index": 8,
      "node": "probe_08_RTip",
      "xyz": [
        6.7,
        1.23,
        0.246
      ]
    },
    {
      "name": "R0",
      "role": "float",
      "fru": [
        -2.829,
        1.3284,
        -1.794263
      ],
      "index": 9,
      "node": "probe_09_R0",
      "xyz": [
        1.3284,
        -1.794263,
        2.829
      ]
    },
    {
      "name": "R1",
      "role": "float",
      "fru": [
        -1.23,
        1.3284,
        -2.0172
      ],
      "index": 10,
      "node": "probe_10_R1",
      "xyz": [
        1.3284,
        -2.0172,
        1.23
      ]
    },
    {
      "name": "R2",
      "role": "float",
      "fru": [
        0.3198,
        1.3284,
        -2.1279
      ],
      "index": 11,
      "node": "probe_11_R2",
      "xyz": [
        1.3284,
        -2.1279,
        -0.3198
      ]
    },
    {
      "name": "R3",
      "role": "float",
      "fru": [
        2.6076,
        1.3284,
        -1.968
      ],
      "index": 12,
      "node": "probe_12_R3",
      "xyz": [
        1.3284,
        -1.968,
        -2.6076
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -5.412,
        0.0,
        0.2829
      ],
      "index": 13,
      "node": "probe_13_stabilizer",
      "xyz": [
        0.0,
        0.2829,
        5.412
      ]
    },
    {
      "name": "prop",
      "role": "strike",
      "fru": [
        2.337,
        0.0,
        -1.357952
      ],
      "index": 14,
      "node": "probe_14_prop",
      "xyz": [
        0.0,
        -1.357952,
        -2.337
      ]
    }
  ],
  "units": "m",
  "fruAxes": [
    "forward",
    "right",
    "up"
  ],
  "xyzAxes": [
    "right",
    "up",
    "aft"
  ],
  "propellerNode": "Propeller",
  "propellerAxis": [
    0,
    0,
    1
  ],
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      1440,
      640
    ]
  }
},{
  "id": "lynx",
  "name": "Lynx",
  "gear": "Skis",
  "color": "#12b7ce",
  "span": 11.8,
  "mass": 910,
  "area": 19,
  "thrust": 3350,
  "cd": 0.047,
  "model": "models/lynx.glb",
  "points": [
    {
      "name": "center",
      "role": "air",
      "fru": [
        0.0,
        0.0,
        0.0
      ],
      "index": 0,
      "node": "probe_00_center",
      "xyz": [
        0.0,
        0.0,
        -0.0
      ]
    },
    {
      "name": "LWing",
      "role": "lift",
      "fru": [
        0.0,
        -3.068,
        1.0137
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -3.068,
        1.0137,
        -0.0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -0.218,
        -5.9,
        1.09
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -5.9,
        1.09,
        0.218
      ]
    },
    {
      "name": "L-0.45",
      "role": "ski",
      "fru": [
        -0.4905,
        -1.1772,
        -1.530627
      ],
      "index": 3,
      "node": "probe_03_Lminus0_45",
      "xyz": [
        -1.1772,
        -1.530627,
        0.4905
      ]
    },
    {
      "name": "L1.22",
      "role": "ski",
      "fru": [
        1.3298,
        -1.1772,
        -1.552093
      ],
      "index": 4,
      "node": "probe_04_L1_22",
      "xyz": [
        -1.1772,
        -1.552093,
        -1.3298
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0.0,
        3.068,
        1.0137
      ],
      "index": 5,
      "node": "probe_05_RWing",
      "xyz": [
        3.068,
        1.0137,
        -0.0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -0.218,
        5.9,
        1.09
      ],
      "index": 6,
      "node": "probe_06_RTip",
      "xyz": [
        5.9,
        1.09,
        0.218
      ]
    },
    {
      "name": "R-0.45",
      "role": "ski",
      "fru": [
        -0.4905,
        1.1772,
        -1.530627
      ],
      "index": 7,
      "node": "probe_07_Rminus0_45",
      "xyz": [
        1.1772,
        -1.530627,
        0.4905
      ]
    },
    {
      "name": "R1.22",
      "role": "ski",
      "fru": [
        1.3298,
        1.1772,
        -1.552093
      ],
      "index": 8,
      "node": "probe_08_R1_22",
      "xyz": [
        1.1772,
        -1.552093,
        -1.3298
      ]
    },
    {
      "name": "tail",
      "role": "ski",
      "fru": [
        -5.123,
        0.0,
        -0.455685
      ],
      "index": 9,
      "node": "probe_09_tail",
      "xyz": [
        0.0,
        -0.455685,
        5.123
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -4.796,
        0.0,
        0.2507
      ],
      "index": 10,
      "node": "probe_10_stabilizer",
      "xyz": [
        0.0,
        0.2507,
        4.796
      ]
    },
    {
      "name": "prop",
      "role": "strike",
      "fru": [
        2.071,
        0.0,
        -1.203388
      ],
      "index": 11,
      "node": "probe_11_prop",
      "xyz": [
        0.0,
        -1.203388,
        -2.071
      ]
    }
  ],
  "units": "m",
  "fruAxes": [
    "forward",
    "right",
    "up"
  ],
  "xyzAxes": [
    "right",
    "up",
    "aft"
  ],
  "propellerNode": "Propeller",
  "propellerAxis": [
    0,
    0,
    1
  ],
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      1440,
      640
    ]
  }
}];
const {sin,cos,hypot,PI,exp,min,max,abs,sqrt}=Math;
const clamp=(x,a,b)=>max(a,min(b,x));
function spawn(p,height=120){
 return {p,prop:0,e:0,n:0,h:height,yaw:0,roll:0,pitch:0,v:34,vz:0,power:.54,contact:false,status:'Flying',crashed:false,wind:[0,0,0]};
}
// Return basis in east, north, up order. Positive bank lowers the right wing.
function axes(s){
 const a=sin(s.yaw),b=cos(s.yaw),c=cos(s.pitch),d=sin(s.pitch),u=cos(s.roll),v=sin(s.roll);
 return [[a*c,b*c,d],[b*u+a*d*v,-a*u+b*d*v,-c*v],[b*v-a*d*u,-a*v-b*d*u,c*u]];
}
function offsets(s){
 const [f,r,u]=axes(s);
 return s.p.points.map(({fru:[x,y,z]})=>f.map((k,i)=>x*k+y*r[i]+z*u[i]));
}
function advance(s,input,dt,env){
 if(s.crashed||dt<=0)return;
 const p=s.p, wind=s.wind=env.wind;
 const count=Math.ceil(min(.1,dt)*100),t=min(dt,.1)/count;
 for(let j=0;j<count;j++){
  s.power=clamp(s.power+(input.throttle||0)*t*.38,0,1);
  s.prop=(s.prop+t*(8+30*s.power))%(2*PI);
  const q=.5*clamp(env.rho,.15,1.6)*s.v*s.v*p.area;
  const target=clamp(input.pitch||0,-1,1);
  s.roll+=(clamp(input.bank||0,-1,1)*(s.contact?0:.88)-s.roll)*(1-exp(-3*t));
  s.yaw+=t*(s.contact?(input.bank||0)*min(.65,s.v*.065):9.81*Math.tan(s.roll)/max(12,s.v));
  // Assisted angle of attack, limited by maximum lift coefficient.
  const cl=clamp(p.mass*(9.81+target*5.7-(s.vz-wind[2])*.56)/max(1,q),-.35,1.72);
  const drag=q*(p.cd+.058*cl*cl);
  const resistance=s.contact?(p.id==='osprey'?.68:.29)+(input.brake?4:0):0;
  s.v=max(0,s.v+t*(s.power*p.thrust/p.mass/(1+s.v*.022)-drag/p.mass-resistance-9.81*sin(s.pitch)));
  s.vz+=t*(q*cl*cos(s.roll)/p.mass-9.81);
  s.pitch+=(clamp(Math.atan2(s.vz-wind[2],max(s.v,12))+.045*target,-.45,.43)-s.pitch)*(1-exp(-3*t));
  const drift=s.contact?min(1,s.v/18):1;
  s.e+=t*(s.v*sin(s.yaw)+drift*wind[0]);s.n+=t*(s.v*cos(s.yaw)+drift*wind[1]);s.h+=t*s.vz;
  const off=offsets(s);
  let floor=-Infinity,hit,rate=0;
  for(let k=0;k<off.length;k++){
   const a=env.samples[k],z=(a.water?.height??a.ground)-off[k][2];
   if(z>floor){floor=z;hit=k;rate=a.water?.rise||0}
  }
  s.contact=s.h<=floor+.001 && s.vz<=rate+.05;
  if(s.h<=floor){
   const wet=!!env.samples[hit].water;
   const bad=wet!==(p.id==='osprey')||!['float','ski','wheel'].includes(p.points[hit].role);
   if(bad||s.vz-rate < -5||abs(s.roll)>.29){
    s.crashed=true;s.status=bad?'Surface strike':'Hard landing';s.vz=0;s.v=0;s.h=floor;return;
   }
   s.contact=true;s.h=floor;s.vz=max(rate,s.vz);s.pitch*=exp(-10*t);
  }
  s.status=s.contact?(p.id==='osprey'?'On water':'On ground'):cl===1.72&&s.vz<-1?'Stall':'Flying';
 }
}
function keyboard(el=window){
 const keys=new Set(), codes='ArrowUp ArrowDown ArrowLeft ArrowRight KeyW KeyS KeyA KeyD KeyB'.split(' ');
 function down(e){if(codes.includes(e.code)&&!e.metaKey&&!e.ctrlKey){e.preventDefault();keys.add(e.code)}}
 function up(e){keys.delete(e.code)}
 function clear(){keys.clear()}
 el.addEventListener('keydown',down);el.addEventListener('keyup',up);el.addEventListener('blur',clear);
 const k=c=>+keys.has(c);
 return {keys,read:()=>({bank:k('ArrowRight')+k('KeyD')-k('ArrowLeft')-k('KeyA'),pitch:k('ArrowDown')-k('ArrowUp'),throttle:k('KeyW')-k('KeyS'),brake:k('KeyB')}),close(){el.removeEventListener('keydown',down);el.removeEventListener('keyup',up);el.removeEventListener('blur',clear)}};
}
// Mount one plane. The caller owns its mesh, renderer and camera.
function mount({sim=window.broland.sim,id='kestrel',height=120,heading=0,controls,onError,render=()=>{}}={}){
 const p=fleet.find(a=>a.id===id);
 if(!p)throw Error('Unknown aircraft '+id);
 let frame,s,probe,stop,closed=false,waiting=true,initial,elapsed=0;
 const kb=controls?null:keyboard();
 function reset(){
  if(closed)return;
  probe?.close();probe=sim.probe();frame=sim.frame();s=spawn(p,height);s.yaw=heading;waiting=true;initial=true;elapsed=0;
 }
 function close(){if(!closed){closed=true;stop?.();probe?.close();kb?.close()}}
 function position([e,n,u]=[0,0,0]){
  const x=s.e+e,y=s.n+n;
  return frame.point(x,y,s.h+u-(x*x+y*y)/12742000);
 }
 function step(t){
  try{
   if(t.jumped)reset();
   const samples=probe.sample(offsets(s).map(position));
   if(!samples.every(a=>a.ready)){waiting=true;return}
   waiting=false;if(initial){s.h=max(s.h,samples[0].ground+height);initial=false}
   const wind=[0,0,0];
   for(let i of [0,...p.points.flatMap((a,i)=>a.role==="lift"?[i]:[])]){
    const w=frame.local(samples[i].wind);
    for(let k=0;k<3;k++)wind[k]+=w[k]/3;
   }
   if(!t.paused)elapsed+=min(.1,t.dt);
   if(!t.paused)advance(s,kb?kb.read():controls(s),t.dt,{samples,wind,rho:samples[0].airDensity});
   const origin=frame.point(0,0,0);
   const [forward,right,up]=axes(s).map(v=>frame.point(...v).map((x,i)=>x-origin[i]));
   render({position:position(),forward,right,up,state:s,frame,samples,step:t,elapsed});
  }catch(e){close();if(onError)onError(e);else throw e}
 }
 try{reset();stop=sim.onStep(step)}catch(e){close();throw e}
 return {close,reset,get state(){return s},get waiting(){return waiting}};
}
globalThis.BushPlanes={fleet,mount,axes,offsets,advance,spawn,keyboard};
})();