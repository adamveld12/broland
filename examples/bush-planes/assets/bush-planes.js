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
  "rig": {
    "Stick": {
      "pivot": [
        0,
        0.142,
        -0.14
      ]
    },
    "Throttle": {
      "pivot": [
        -0.337,
        0.246,
        -0.19
      ]
    },
    "FlapL": {
      "pivot": [
        -0.51,
        0.95,
        0.48
      ]
    },
    "AileronL": {
      "pivot": [
        -2.67,
        0.95,
        0.48
      ]
    },
    "ElevatorL": {
      "pivot": [
        -0.2,
        0.245,
        4.54
      ]
    },
    "LandingLightL": {
      "pivot": [
        -2.04,
        0.944,
        -0.802
      ],
      "light": "landing",
      "downDeg": 6
    },
    "NavL": {
      "pivot": [
        -5.3,
        1.02,
        -0.03
      ],
      "light": "nav"
    },
    "StrobeL": {
      "pivot": [
        -5.3,
        1.02,
        0.23
      ],
      "light": "strobe"
    },
    "WheelL": {
      "pivot": [
        -1.08,
        -1.18,
        -0.42
      ],
      "radius": 0.46
    },
    "FlapR": {
      "pivot": [
        0.51,
        0.95,
        0.48
      ]
    },
    "AileronR": {
      "pivot": [
        2.67,
        0.95,
        0.48
      ]
    },
    "ElevatorR": {
      "pivot": [
        0.2,
        0.245,
        4.54
      ]
    },
    "LandingLightR": {
      "pivot": [
        2.04,
        0.944,
        -0.802
      ],
      "light": "landing",
      "downDeg": 6
    },
    "NavR": {
      "pivot": [
        5.3,
        1.02,
        -0.03
      ],
      "light": "nav"
    },
    "StrobeR": {
      "pivot": [
        5.3,
        1.02,
        0.23
      ],
      "light": "strobe"
    },
    "WheelR": {
      "pivot": [
        1.08,
        -1.18,
        -0.42
      ],
      "radius": 0.46
    },
    "TailWheel": {
      "pivot": [
        0,
        -0.27,
        4.7
      ],
      "radius": 0.17
    },
    "Rudder": {
      "pivot": [
        0,
        0.31,
        4.62
      ]
    },
    "TaxiLight": {
      "pivot": [
        0,
        -0.567,
        -1.074
      ],
      "light": "taxi",
      "downDeg": 15
    }
  },
  "physics": {
    "tankL": 115,
    "maxKW": 115,
    "inertia": [
      890,
      1190,
      1780
    ],
    "cl0": 0.35,
    "slope": 5.1,
    "stallDeg": 16,
    "efficiency": 0.8,
    "trimRad": 0.049
  },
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
  "rig": {
    "Stick": {
      "pivot": [
        0.0,
        0.17465999999999998,
        -0.17220000000000002
      ]
    },
    "Throttle": {
      "pivot": [
        -0.41451000000000005,
        0.30258,
        -0.2337
      ]
    },
    "FlapL": {
      "pivot": [
        -0.6273,
        1.1684999999999999,
        0.5903999999999999
      ]
    },
    "AileronL": {
      "pivot": [
        -3.2841,
        1.1684999999999999,
        0.5903999999999999
      ]
    },
    "ElevatorL": {
      "pivot": [
        -0.246,
        0.30135,
        5.5842
      ]
    },
    "LandingLightL": {
      "pivot": [
        -2.5092,
        1.16112,
        -0.98646
      ],
      "light": "landing",
      "downDeg": 6
    },
    "NavL": {
      "pivot": [
        -6.7,
        1.2546,
        -0.036899999999999995
      ],
      "light": "nav"
    },
    "StrobeL": {
      "pivot": [
        -6.7,
        1.2546,
        0.2829
      ],
      "light": "strobe"
    },
    "FlapR": {
      "pivot": [
        0.6273,
        1.1684999999999999,
        0.5903999999999999
      ]
    },
    "AileronR": {
      "pivot": [
        3.2841,
        1.1684999999999999,
        0.5903999999999999
      ]
    },
    "ElevatorR": {
      "pivot": [
        0.246,
        0.30135,
        5.5842
      ]
    },
    "LandingLightR": {
      "pivot": [
        2.5092,
        1.16112,
        -0.98646
      ],
      "light": "landing",
      "downDeg": 6
    },
    "NavR": {
      "pivot": [
        6.7,
        1.2546,
        -0.036899999999999995
      ],
      "light": "nav"
    },
    "StrobeR": {
      "pivot": [
        6.7,
        1.2546,
        0.2829
      ],
      "light": "strobe"
    },
    "Rudder": {
      "pivot": [
        0.0,
        0.3813,
        5.6826
      ]
    },
    "TaxiLight": {
      "pivot": [
        0.0,
        -0.69741,
        -1.32102
      ],
      "light": "taxi",
      "downDeg": 15
    }
  },
  "physics": {
    "tankL": 225,
    "maxKW": 240,
    "inertia": [
      2900,
      3600,
      5100
    ],
    "cl0": 0.4,
    "slope": 4.9,
    "stallDeg": 15,
    "efficiency": 0.74,
    "trimRad": 0.089
  },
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
  "rig": {
    "Stick": {
      "pivot": [
        0.0,
        0.15478,
        -0.1526
      ]
    },
    "Throttle": {
      "pivot": [
        -0.36733000000000005,
        0.26814,
        -0.2071
      ]
    },
    "FlapL": {
      "pivot": [
        -0.5559000000000001,
        1.0355,
        0.5232
      ]
    },
    "AileronL": {
      "pivot": [
        -2.9103000000000003,
        1.0355,
        0.5232
      ]
    },
    "ElevatorL": {
      "pivot": [
        -0.21800000000000003,
        0.26705,
        4.948600000000001
      ]
    },
    "LandingLightL": {
      "pivot": [
        -2.2236000000000002,
        1.02896,
        -0.8741800000000001
      ],
      "light": "landing",
      "downDeg": 6
    },
    "NavL": {
      "pivot": [
        -5.9,
        1.1118000000000001,
        -0.0327
      ],
      "light": "nav"
    },
    "StrobeL": {
      "pivot": [
        -5.9,
        1.1118000000000001,
        0.25070000000000003
      ],
      "light": "strobe"
    },
    "SkiL": {
      "pivot": [
        -1.1772000000000002,
        -1.2753,
        -0.45780000000000004
      ]
    },
    "FlapR": {
      "pivot": [
        0.5559000000000001,
        1.0355,
        0.5232
      ]
    },
    "AileronR": {
      "pivot": [
        2.9103000000000003,
        1.0355,
        0.5232
      ]
    },
    "ElevatorR": {
      "pivot": [
        0.21800000000000003,
        0.26705,
        4.948600000000001
      ]
    },
    "LandingLightR": {
      "pivot": [
        2.2236000000000002,
        1.02896,
        -0.8741800000000001
      ],
      "light": "landing",
      "downDeg": 6
    },
    "NavR": {
      "pivot": [
        5.9,
        1.1118000000000001,
        -0.0327
      ],
      "light": "nav"
    },
    "StrobeR": {
      "pivot": [
        5.9,
        1.1118000000000001,
        0.25070000000000003
      ],
      "light": "strobe"
    },
    "SkiR": {
      "pivot": [
        1.1772000000000002,
        -1.2753,
        -0.45780000000000004
      ]
    },
    "TailSki": {
      "pivot": [
        0.0,
        -0.29430000000000006,
        5.123
      ]
    },
    "Rudder": {
      "pivot": [
        0.0,
        0.33790000000000003,
        5.0358
      ]
    },
    "TaxiLight": {
      "pivot": [
        0.0,
        -0.61803,
        -1.1706600000000003
      ],
      "light": "taxi",
      "downDeg": 15
    }
  },
  "physics": {
    "tankL": 150,
    "maxKW": 150,
    "inertia": [
      1460,
      1740,
      2600
    ],
    "cl0": 0.38,
    "slope": 5.0,
    "stallDeg": 16,
    "efficiency": 0.78,
    "trimRad": 0.056
  },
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
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],sub=(a,b)=>a.map((v,i)=>v-b[i])
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a]
const unit=v=>{const n=hypot(...v)||1;return v.map(x=>x/n)}
const mix=(a,b,k)=>a+(b-a)*k
const zero=[0,0,0],g=9.81
function spawn(p,height=120){
 const m=p.physics
 return {p,prop:0,e:0,n:0,h:height,yaw:0,roll:0,pitch:m.trimRad,v:34,vz:0,velocity:[0,34,0],rates:[0,0,0],
  power:.52,rpm:1740,flowLph:0,fuelL:m.tankL,mass:p.mass,contact:false,status:'Flying',crashed:false,wind:[0,0,0],
  rollTrim:0,rudderTrim:0,stick:{roll:0,pitch:0,yaw:0,flaps:0},wheels:{WheelL:0,WheelR:0,TailWheel:0},skis:{SkiL:0,SkiR:0,TailSki:0},alpha:0,beta:0,load:1}
}
// Return basis in east, north, up order. Positive bank lowers the right wing.
function axes(s){
 const a=sin(s.yaw),b=cos(s.yaw),c=cos(s.pitch),d=sin(s.pitch),u=cos(s.roll),v=sin(s.roll);
 return [[a*c,b*c,d],[b*u+a*d*v,-a*u+b*d*v,-c*v],[b*v-a*d*u,-a*v-b*d*u,c*u]];
}
// Coordinates for dynamics are forward, right, DOWN. Rendering and probes use FRU.
function station(s,q){
 const [x,y,z]=q.fru
 if(q.role!=='ski')return [x,y,-z]
 const key=q.name==='tail'?'TailSki':'Ski'+q.name[0],a=s.skis[key]
 const [,h,b]=s.p.rig[key].pivot
 return [-b+(x+b)*cos(a)-(z-h)*sin(a),y,-h-(x+b)*sin(a)-(z-h)*cos(a)]
}
const world=(B,v)=>B[0].map((_,j)=>B[0][j]*v[0]+B[1][j]*v[1]+B[2][j]*v[2])
const frameAxes=s=>{const [f,r,u]=axes(s);return [f,r,u.map(x=>-x)]}
function offsets(s){
 const B=frameAxes(s)
 return s.p.points.map(q=>world(B,station(s,q)))
}
// Integrate an orthonormal triad, then extract display angles.
function rotate(s,B,t){
 const w=s.rates,mag=hypot(...w)
 if(mag<1e-10)return
 const a=mag*t,k=unit(world(B,w))
 const [F,R,D]=B.map(v=>{const d=cross(k,v),h=dot(k,v);return v.map((x,j)=>x*cos(a)+d[j]*sin(a)+k[j]*h*(1-cos(a)))})
 s.pitch=Math.atan2(F[2],hypot(F[0],F[1]));s.roll=Math.atan2(-R[2],-D[2]);s.yaw=Math.atan2(F[0],F[1])
}
function rigInputs(s){
 return {...s.stick,rollTrim:s.rollTrim,rudderTrim:s.rudderTrim,steering:s.stick.yaw,throttle:s.power,WheelLMps:s.wheels.WheelL,WheelRMps:s.wheels.WheelR,TailWheelMps:s.wheels.TailWheel,
  SkiLRad:s.skis.SkiL,SkiRRad:s.skis.SkiR,TailSkiRad:s.skis.TailSki}
}
function advance(s,input,dt,env){
 if(s.crashed||!(dt>0))return
 const p=s.p,m=p.physics,A=p.area,b=p.span,c=A/b,pts=p.points
 const count=Math.ceil(min(.1,dt)*200),t=min(dt,.1)/count
 const wind=env.wind,samples=env.samples
 const center=samples[0],rho=center.airDensity,ratio=clamp(rho/1.225,.08,1.18)
 const skiPairs=[['SkiL','L'],['SkiR','R'],['TailSki','tail']]
 const base=[s.e,s.n,s.h],initialOffsets=offsets(s)
 s.wind=wind
 for(const key of ['rollTrim','rudderTrim'])if(Number.isFinite(input[key]))s[key]=clamp(input[key],-1,1)
 for(let tick=0;tick<count;tick++){
  const B=frameAxes(s),[F,R,D]=B
  const air=sub(s.velocity,wind),V=s.v=hypot(...air),u=dot(air,F),w=dot(air,D)
  const alpha=s.alpha=Math.atan2(w,max(1,u)),beta=s.beta=Math.atan2(dot(air,R),max(1,hypot(w,u)))
  const [P,Q,Y]=s.rates,cmd=s.stick
  for(const key of ['roll','pitch','yaw','flaps']){
   const target=clamp(input[key]??(key==='roll'?input.bank:0)??0,key==='flaps'?0:-1,1)
   const speed=key==='flaps'?.24:3.5
   cmd[key]+=clamp(target-cmd[key],-speed*t,speed*t)
  }
  s.power=clamp(input.power??s.power+(input.throttle||0)*.32*t,0,1)
  const running=s.fuelL>0&&input.ignition!==false
  s.rpm=mix(s.rpm,running?700+2000*s.power:0,1-exp(-t*3))
  const kw=running?m.maxKW*ratio*(.012+.988*s.power)*min(1,s.rpm/(700+2000*s.power)):0
  s.flowLph=running?2+kw*.356:0
  s.fuelL=max(0,s.fuelL-s.flowLph*t/3600);s.mass=p.mass-(m.tankL-s.fuelL)*.72
  s.prop=(s.prop+s.rpm*t*PI/30)%(2*PI)
  const force=[kw*790/hypot(max(0,u),790*m.maxKW/p.thrust),0,0],mom=[0,0,0]
  function load(at,f){
   const torque=cross(at,f)
   for(let j=0;j<3;j++){force[j]+=f[j];mom[j]+=torque[j]}
  }
  const localAir=(i,r)=>{
   const windHere=samples[i].localWind||wind,spin=cross(s.rates,r)
   return B.map((axis,j)=>dot(axis,sub(s.velocity,windHere))+spin[j])
  }
  const q=.5*rho*V*V,ar=b*b/A
  let stalled=false
  for(let i=0;i<pts.length;i++)if(pts[i].role==='lift'){
   const at=station(s,pts[i]),side=Math.sign(at[1])
   const [vx,vy,vz]=localAir(i,at),a=Math.atan2(vz,max(1,vx)),stall=m.stallDeg*PI/180-.03*cmd.flaps
   const excess=max(0,abs(a)-stall)
   stalled||=excess>0&&vx>7
   const linear=m.cl0+m.slope*clamp(a,-stall,stall)+.65*cmd.flaps-side*.21*clamp(cmd.roll+s.rollTrim*3/22,-1,1)
   const CL=mix(.94*sin(2*a),linear,exp(-excess*5.5))
   const CD=p.cd+.09*cmd.flaps**2+CL*CL/(PI*ar*m.efficiency)+1.45*sin(excess)**2
   const pressure=.25*samples[i].airDensity*A*(max(0,vx)**2+vz*vz)
   const lift=pressure*CL,drag=pressure*CD
   // Resolve lift and drag in the section's relative flow. Use a CG-height aerodynamic reference.
   load([0,at[1],0],[lift*sin(a)-drag*cos(a),0,-lift*cos(a)-drag*sin(a)])
  }
  if(u<0)force[0]+=rho*A*.4*u*u
  const ti=pts.findIndex(v=>v.role==='tail'),tail=localAir(ti,station(s,pts[ti]))
  const tailAlpha=Math.atan2(tail[2],max(3,tail[0])),tailBeta=Math.atan2(tail[1],max(3,tail[0]))
  const tailQ=.5*samples[ti].airDensity*(V*V+kw/m.maxKW*145)
  force[1]-=q*A*.36*beta
  force[0]-=q*A*.65*beta*beta
  mom[0]+=q*A*b*(-.08*beta-.18*P*b/max(10,2*V)+.05*Y*b/max(10,2*V))
  mom[1]+=tailQ*A*c*(.65*cmd.pitch+.32*(input.trim||0)-.91*(tailAlpha-m.trimRad)-.09*cmd.flaps-7*Q*c/max(12,2*V))
  mom[2]+=tailQ*A*b*(.135*tailBeta+.063*clamp(cmd.yaw+s.rudderTrim*.2,-1,1)-.17*Y*b/max(12,2*V))
  s.load=-force[2]/(s.mass*g)
  if(p.id==='lynx')for(const [key,letter] of skiPairs){
   const ids=pts.map((pt,i)=>pt.role==='ski'&&pt.name.startsWith(letter)?i:-1).filter(i=>i>=0)
   const tilt=ids.length>1?Math.atan2(samples[ids[1]].ground-samples[ids[0]].ground,pts[ids[1]].fru[0]-pts[ids[0]].fru[0]):0
   const height=min(...ids.map(i=>s.h+world(B,station(s,pts[i]))[2]-samples[i].ground))
   const k=clamp(1-height/.45,0,1)
   const target=clamp(mix(.075,tilt-s.pitch,k),-.34,.22)
   s.skis[key]=mix(s.skis[key],target,1-exp(-t*(7+30*k)))
  }
  const rolling=new Set()
  let touching=false
  for(let i=0;i<pts.length;i++){
   const pt=pts[i],role=pt.role
   if(!['wheel','float','ski','strike'].includes(role))continue
   const at=station(s,pt),o=world(B,at),sample=samples[i],water=sample.water
   let normal=water?.localNormal||env.groundNormal||[0,0,1]
   const dx=s.e-base[0]+o[0]-initialOffsets[i][0],dy=s.n-base[1]+o[1]-initialOffsets[i][1]
   const surface=water?water.height+water.rise*tick*t-(normal[0]*dx+normal[1]*dy)/max(.35,normal[2]):sample.ground-(normal[0]*dx+normal[1]*dy)/normal[2]
   const pen=surface-s.h-o[2]
   if(pen<=0)continue
   const spin=world(B,cross(s.rates,at)),v=s.velocity.map((a,j)=>a+spin[j])
   const relative=sub(v,water?.localVelocity||zero)
   const vn=dot(v,normal)-(water?.rise||0)*normal[2]
   if(role==='strike'||!!water!==(role==='float')||vn < -6.5||water&&s.h+o[2]<sample.ground){
    s.status=role==='strike'?'Airframe strike':vn < -6.5?'Hard landing':'Surface strike'
    s.crashed=true;s.rpm=0;s.flowLph=0;return
   }
   touching=true
   const tail=pt.name==='tail',ski=role==='ski'
   const steering=tail?-.61*cmd.yaw:0
   const ahead=F.map((v,k)=>v*cos(steering)+R[k]*sin(steering))
   const side=unit(cross(ahead,normal)),forward=unit(cross(normal,side))
   const speed=dot(relative,forward),slip=dot(relative,side)
   let N,fx,fy
   if(water){
    const planing=1+min(4,speed*speed*.006)
    N=clamp(1025*g*.78*pen*planing-1700*vn*min(1,pen/.06),0,s.mass*g)
    fx=-N*(.04+.13*exp(-((abs(speed)-9)**2)/55))*Math.tanh(speed)
    fy=-N*.8*Math.tanh(slip*.45)
   }else{
    const fraction=tail?.12:ski?.25:.5
    N=clamp(s.mass*fraction*(158*pen-16*vn),0,s.mass*g*3)
    fx=-N*((ski?.055:.021)+(input.brake?(ski?.12:.45):0))*Math.tanh(speed*3)
    fy=-N*(ski?.3:.72)*Math.tanh(slip*1.7)
    if(!ski){
     const key=tail?'TailWheel':'Wheel'+pt.name
     rolling.add(key);s.wheels[key]=mix(s.wheels[key],speed,1-exp(-t*35))
    }
   }
   const ground=normal.map((a,j)=>a*N+forward[j]*fx+side[j]*fy)
   load(at,B.map(axis=>dot(axis,ground)))
  }
  for(const key in s.wheels)if(!rolling.has(key))s.wheels[key]*=exp(-t*(input.brake?8:.4))
  s.contact=touching
  const acc=world(B,force)
  for(let k=0;k<3;k++)s.velocity[k]+=t*(acc[k]/s.mass-(k===2?g:0))
  s.vz=s.velocity[2];s.e+=s.velocity[0]*t;s.n+=s.velocity[1]*t;s.h+=s.vz*t
  const I=m.inertia,gyro=cross(s.rates,I.map((x,i)=>x*s.rates[i]))
  for(let k=0;k<3;k++)s.rates[k]+=t*(mom[k]-gyro[k])/I[k]
  rotate(s,B,t)
  s.status=touching?(p.id==='osprey'?'On water':'On ground'):stalled?'Stall':!running?'Gliding':'Flying'
 }
}
function keyboard(el=window){
 const keys=new Set(), codes='ArrowUp ArrowDown ArrowLeft ArrowRight KeyW KeyS KeyA KeyD KeyB KeyQ KeyE'.split(' ');
 function down(e){if(codes.includes(e.code)&&!e.metaKey&&!e.ctrlKey){e.preventDefault();keys.add(e.code)}}
 function up(e){keys.delete(e.code)}
 function clear(){keys.clear()}
 el.addEventListener('keydown',down);el.addEventListener('keyup',up);el.addEventListener('blur',clear);
 const k=c=>+keys.has(c);
 return {keys,read:()=>({bank:k('ArrowRight')+k('KeyD')-k('ArrowLeft')-k('KeyA'),pitch:k('ArrowDown')-k('ArrowUp'),throttle:k('KeyW')-k('KeyS'),yaw:k('KeyE')-k('KeyQ'),brake:k('KeyB')}),close(){el.removeEventListener('keydown',down);el.removeEventListener('keyup',up);el.removeEventListener('blur',clear)}};
}
// 2D least squares terrain gradient near the landing gear, excluding wet points.
function groundSlope(s,samples){
 const offs=offsets(s)
 const rows=samples.flatMap((a,i)=>!a.water&&['wheel','ski','air'].includes(s.p.points[i].role)?[[offs[i][0],offs[i][1],a.ground]]:[])
 if(rows.length<3)return [0,0,1]
 const mean=[0,1,2].map(k=>rows.reduce((n,r)=>n+r[k],0)/rows.length)
 let xx=0,xy=0,yy=0,xz=0,yz=0
 for(const r of rows){
  const [x,y,z]=sub(r,mean);xx+=x*x;xy+=x*y;yy+=y*y;xz+=x*z;yz+=y*z
 }
 const det=xx*yy-xy*xy
 return det<1e-6?[0,0,1]:unit([clamp((xy*yz-yy*xz)/det,-1,1),clamp((xy*xz-xx*yz)/det,-1,1),1])
}
// Mount one plane. The caller owns its mesh, renderer and camera.
function mount({sim=window.broland.sim,id='kestrel',height=120,heading=0,start="air",fuelL,controls,onError,render=()=>{}}={}){
 const p=fleet.find(a=>a.id===id);
 if(!p)throw Error('Unknown aircraft '+id);
 let frame,s,probe,stop,closed=false,waiting=true,initial,elapsed=0;
 const kb=controls?null:keyboard();
 function reset(){
  if(closed)return;
  probe?.close();probe=sim.probe();frame=sim.frame();s=spawn(p,height);s.yaw=heading;s.fuelL=clamp(fuelL??p.physics.tankL,0,p.physics.tankL);waiting=true;initial=true;elapsed=0;
 }
 function close(){if(!closed){closed=true;stop?.();probe?.close();kb?.close()}}
 function position([e,n,u]=[0,0,0]){
  const x=s.e+e,y=s.n+n;
  return frame.point(x,y,s.h+u-(x*x+y*y)/12742000);
 }
 function step(t){
  try{
   if(t.jumped){const remaining=s.fuelL;reset();s.fuelL=remaining}
   const raw=probe.sample(offsets(s).map(position))
   if(!raw.every(a=>a.ready)){waiting=true;return}
   const local=v=>Array.from(frame.local(v))
   const samples=raw.map(a=>({...a,localWind:local(a.wind),water:a.water?{...a.water,localVelocity:local(a.water.velocity||zero),localNormal:a.water.normal?unit(local(a.water.normal)):[0,0,1]}:null}))
   const wind=samples[0].localWind
   if(initial){
    s.mass=p.mass-(p.physics.tankL-s.fuelL)*.72;
    initial=false
    const h=samples[0].water?.height??samples[0].ground
    if(start==='surface'){
     s.pitch=p.id==='kestrel'?.23:p.id==='lynx'?.18:0
     s.h=max(...offsets(s).map((o,i)=>(samples[i].water?.height??samples[i].ground)-o[2]))+.01
     s.velocity=[0,0,0];s.power=0;s.rpm=700;s.v=hypot(...wind)
    }else{
     s.h=h+height;s.velocity=[34*sin(heading)+wind[0],34*cos(heading)+wind[1],wind[2]]
    }
    if(!s.fuelL)s.rpm=0
    if(abs(s.h-height)>9){waiting=true;return}
   }
   waiting=false
   if(!t.paused){elapsed+=min(.1,t.dt);advance(s,kb?kb.read():controls(s),t.dt,{samples,wind,groundNormal:groundSlope(s,samples)})}
   const origin=frame.point(0,0,0);
   const [forward,right,up]=axes(s).map(v=>frame.point(...v).map((x,i)=>x-origin[i]));
   render({position:position(),forward,right,up,state:s,frame,samples,step:t,elapsed});
  }catch(e){close();if(onError)onError(e);else throw e}
 }
 try{reset();stop=sim.onStep(step)}catch(e){close();throw e}
 return {close,reset,setFuel(liters){if(!Number.isFinite(liters))throw TypeError('Expected litres');s.fuelL=clamp(liters,0,p.physics.tankL);s.mass=p.mass-(p.physics.tankL-s.fuelL)*.72},get state(){return s},get waiting(){return waiting}};
}
globalThis.BushPlanes={fleet,mount,axes,offsets,advance,spawn,keyboard,rigInputs};
})();