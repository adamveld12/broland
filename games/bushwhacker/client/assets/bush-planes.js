(()=>{
const fleet=[{
  "id": "kestrel",
  "name": "Kestrel",
  "gear": "Tundra tires",
  "color": "#ffb514",
  "span": 10.7315,
  "mass": 794,
  "area": 16.583,
  "thrust": 2670,
  "cd": 0.042,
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
        -2.62,
        0.83852
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -2.62,
        0.83852,
        0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -0.3,
        -5.34,
        0.90108
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -5.34,
        0.90108,
        0.3
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0,
        2.62,
        0.83852
      ],
      "index": 3,
      "node": "probe_03_RWing",
      "xyz": [
        2.62,
        0.83852,
        0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -0.3,
        5.34,
        0.90108
      ],
      "index": 4,
      "node": "probe_04_RTip",
      "xyz": [
        5.34,
        0.90108,
        0.3
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -4.16,
        0,
        0.315
      ],
      "index": 5,
      "node": "probe_05_stabilizer",
      "xyz": [
        0,
        0.315,
        4.16
      ]
    },
    {
      "name": "prop",
      "role": "strike",
      "fru": [
        1.757,
        0,
        -0.94
      ],
      "index": 6,
      "node": "probe_06_prop",
      "xyz": [
        0,
        -0.94,
        -1.757
      ]
    },
    {
      "name": "belly",
      "role": "strike",
      "fru": [
        0.13,
        0,
        -0.451
      ],
      "index": 7,
      "node": "probe_07_belly",
      "xyz": [
        0,
        -0.451,
        -0.13
      ]
    },
    {
      "name": "L",
      "role": "wheel",
      "fru": [
        0.303,
        -0.921,
        -1.358
      ],
      "index": 8,
      "node": "probe_08_L",
      "xyz": [
        -0.921,
        -1.358,
        -0.303
      ]
    },
    {
      "name": "R",
      "role": "wheel",
      "fru": [
        0.303,
        0.921,
        -1.358
      ],
      "index": 9,
      "node": "probe_09_R",
      "xyz": [
        0.921,
        -1.358,
        -0.303
      ]
    },
    {
      "name": "tail",
      "role": "wheel",
      "fru": [
        -4.484,
        0,
        -0.342
      ],
      "index": 10,
      "node": "probe_10_tail",
      "xyz": [
        0,
        -0.342,
        4.484
      ]
    }
  ],
  "rig": {
    "Propeller": {
      "pivot": [
        0,
        0,
        -1.757
      ],
      "propeller": true
    },
    "Window": {
      "pivot": [
        0.385,
        0.757,
        0.28
      ]
    },
    "Door": {
      "pivot": [
        0.358,
        -0.29,
        0.28
      ]
    },
    "FlapL": {
      "pivot": [
        -0.48,
        0.7893,
        0.8
      ]
    },
    "AileronL": {
      "pivot": [
        -2.061,
        0.825663,
        0.8
      ]
    },
    "BracesL": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "NavL": {
      "pivot": [
        -5.326,
        0.9007580000000001,
        0.31
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeL": {
      "pivot": [
        -5.305,
        0.900275,
        0.478
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightL": {
      "pivot": [
        -3.82,
        0.88012,
        -0.493
      ],
      "light": "landing",
      "downDeg": 6
    },
    "ElevatorL": {
      "pivot": [
        -0.04,
        0.315,
        4.21
      ]
    },
    "FlapR": {
      "pivot": [
        0.48,
        0.7893,
        0.8
      ]
    },
    "AileronR": {
      "pivot": [
        2.061,
        0.825663,
        0.8
      ]
    },
    "BracesR": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "NavR": {
      "pivot": [
        5.326,
        0.9007580000000001,
        0.31
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeR": {
      "pivot": [
        5.305,
        0.900275,
        0.478
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightR": {
      "pivot": [
        3.82,
        0.88012,
        -0.493
      ],
      "light": "landing",
      "downDeg": 6
    },
    "ElevatorR": {
      "pivot": [
        0.04,
        0.315,
        4.21
      ]
    },
    "Rudder": {
      "pivot": [
        0,
        0.31,
        4.217
      ]
    },
    "TaxiLight": {
      "pivot": [
        0,
        -0.314,
        -1.542
      ],
      "light": "taxi",
      "downDeg": 15
    },
    "Cabin": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "Stick": {
      "pivot": [
        0,
        -0.304,
        -0.095
      ]
    },
    "PedalL": {
      "pivot": [
        -0.165,
        -0.291,
        -0.333
      ],
      "pedal": -1
    },
    "PedalR": {
      "pivot": [
        0.165,
        -0.291,
        -0.333
      ],
      "pedal": 1
    },
    "Throttle": {
      "pivot": [
        -0.301,
        -0.038,
        0.04400000000000001
      ]
    },
    "StickRear": {
      "pivot": [
        0,
        -0.304,
        0.5529999999999999
      ]
    },
    "RearPedalL": {
      "pivot": [
        -0.258,
        -0.291,
        0.307
      ],
      "pedal": -1
    },
    "RearPedalR": {
      "pivot": [
        0.258,
        -0.291,
        0.307
      ],
      "pedal": 1
    },
    "ThrottleRear": {
      "pivot": [
        -0.301,
        -0.038,
        0.692
      ]
    },
    "CabinFlap": {
      "pivot": [
        -0.261,
        -0.25,
        0.29
      ],
      "lever": "flaps"
    },
    "CabinTrim": {
      "pivot": [
        -0.317,
        -0.076,
        0.359
      ],
      "lever": "trim"
    },
    "SwitchNav": {
      "pivot": [
        -0.2664375,
        0.004,
        -0.40099999999999997
      ],
      "switch": "nav",
      "label": "NAV"
    },
    "SwitchStrobe": {
      "pivot": [
        -0.1903125,
        0.004,
        -0.40099999999999997
      ],
      "switch": "strobe",
      "label": "STRB"
    },
    "SwitchTaxi": {
      "pivot": [
        -0.1141875,
        0.004,
        -0.40099999999999997
      ],
      "switch": "taxi",
      "label": "TAXI"
    },
    "SwitchLanding": {
      "pivot": [
        -0.0380625,
        0.004,
        -0.40099999999999997
      ],
      "switch": "landing",
      "label": "LAND"
    },
    "SwitchIgnition": {
      "pivot": [
        0.0380625,
        0.004,
        -0.40099999999999997
      ],
      "switch": "ignition",
      "label": "IGN"
    },
    "SwitchBrake": {
      "pivot": [
        0.1141875,
        0.004,
        -0.40099999999999997
      ],
      "switch": "brake",
      "label": "BRK"
    },
    "SwitchFlaps": {
      "pivot": [
        0.1903125,
        0.004,
        -0.40099999999999997
      ],
      "switch": "flaps",
      "label": "FLAP"
    },
    "SwitchTrim": {
      "pivot": [
        0.2664375,
        0.004,
        -0.40099999999999997
      ],
      "switch": "trim",
      "label": "TRIM"
    },
    "TireFrame": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "WheelL": {
      "pivot": [
        -0.921,
        -0.972,
        -0.303
      ],
      "radius": 0.386
    },
    "WheelR": {
      "pivot": [
        0.921,
        -0.972,
        -0.303
      ],
      "radius": 0.386
    },
    "TailWheel": {
      "pivot": [
        0,
        -0.223,
        4.484
      ],
      "radius": 0.119
    }
  },
  "airframe": "tandem",
  "gearNodes": [
    "TireFrame",
    "WheelL",
    "WheelR",
    "TailWheel"
  ],
  "physics": {
    "tankL": 136.27,
    "maxKW": 111.855,
    "inertia": [
      1020,
      1320,
      1860
    ],
    "cl0": 0.35,
    "slope": 5.1,
    "stallDeg": 16,
    "efficiency": 0.8,
    "trimRad": 0.074
  },
  "reference": {
    "lengthM": 6.8834,
    "propDiameterM": 1.88,
    "chordM": 1.6,
    "engineHP": 150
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
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      1440,
      640
    ],
    "seat": "front",
    "eyeXYZ": [
      0,
      0.546,
      0.21
    ],
    "displayPlanes": [
      [
        0.422,
        0.594,
        0.332,
        0.264,
        0,
        640
      ]
    ]
  }
},{
  "id": "osprey",
  "name": "Osprey",
  "gear": "Twin floats",
  "color": "#ffb514",
  "span": 10.7315,
  "mass": 850,
  "area": 16.583,
  "thrust": 2670,
  "cd": 0.056,
  "model": "models/osprey.glb",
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
        -2.62,
        0.83852
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -2.62,
        0.83852,
        0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -0.3,
        -5.34,
        0.90108
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -5.34,
        0.90108,
        0.3
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0,
        2.62,
        0.83852
      ],
      "index": 3,
      "node": "probe_03_RWing",
      "xyz": [
        2.62,
        0.83852,
        0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -0.3,
        5.34,
        0.90108
      ],
      "index": 4,
      "node": "probe_04_RTip",
      "xyz": [
        5.34,
        0.90108,
        0.3
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -4.16,
        0,
        0.315
      ],
      "index": 5,
      "node": "probe_05_stabilizer",
      "xyz": [
        0,
        0.315,
        4.16
      ]
    },
    {
      "name": "prop",
      "role": "strike",
      "fru": [
        1.757,
        0,
        -0.94
      ],
      "index": 6,
      "node": "probe_06_prop",
      "xyz": [
        0,
        -0.94,
        -1.757
      ]
    },
    {
      "name": "belly",
      "role": "strike",
      "fru": [
        0.13,
        0,
        -0.451
      ],
      "index": 7,
      "node": "probe_07_belly",
      "xyz": [
        0,
        -0.451,
        -0.13
      ]
    },
    {
      "name": "L-1.91",
      "role": "float",
      "fru": [
        -1.91,
        -0.877,
        -1.335
      ],
      "index": 8,
      "node": "probe_08_L-1.91",
      "xyz": [
        -0.877,
        -1.335,
        1.91
      ]
    },
    {
      "name": "L-1.01",
      "role": "float",
      "fru": [
        -1.01,
        -0.877,
        -1.42
      ],
      "index": 9,
      "node": "probe_09_L-1.01",
      "xyz": [
        -0.877,
        -1.42,
        1.01
      ]
    },
    {
      "name": "L0.34",
      "role": "float",
      "fru": [
        0.34,
        -0.877,
        -1.584
      ],
      "index": 10,
      "node": "probe_10_L0.34",
      "xyz": [
        -0.877,
        -1.584,
        -0.34
      ]
    },
    {
      "name": "L1.55",
      "role": "float",
      "fru": [
        1.55,
        -0.877,
        -1.425
      ],
      "index": 11,
      "node": "probe_11_L1.55",
      "xyz": [
        -0.877,
        -1.425,
        -1.55
      ]
    },
    {
      "name": "R-1.91",
      "role": "float",
      "fru": [
        -1.91,
        0.877,
        -1.335
      ],
      "index": 12,
      "node": "probe_12_R-1.91",
      "xyz": [
        0.877,
        -1.335,
        1.91
      ]
    },
    {
      "name": "R-1.01",
      "role": "float",
      "fru": [
        -1.01,
        0.877,
        -1.42
      ],
      "index": 13,
      "node": "probe_13_R-1.01",
      "xyz": [
        0.877,
        -1.42,
        1.01
      ]
    },
    {
      "name": "R0.34",
      "role": "float",
      "fru": [
        0.34,
        0.877,
        -1.584
      ],
      "index": 14,
      "node": "probe_14_R0.34",
      "xyz": [
        0.877,
        -1.584,
        -0.34
      ]
    },
    {
      "name": "R1.55",
      "role": "float",
      "fru": [
        1.55,
        0.877,
        -1.425
      ],
      "index": 15,
      "node": "probe_15_R1.55",
      "xyz": [
        0.877,
        -1.425,
        -1.55
      ]
    }
  ],
  "rig": {
    "Propeller": {
      "pivot": [
        0,
        0,
        -1.757
      ],
      "propeller": true
    },
    "Window": {
      "pivot": [
        0.385,
        0.757,
        0.28
      ]
    },
    "Door": {
      "pivot": [
        0.358,
        -0.29,
        0.28
      ]
    },
    "FlapL": {
      "pivot": [
        -0.48,
        0.7893,
        0.8
      ]
    },
    "AileronL": {
      "pivot": [
        -2.061,
        0.825663,
        0.8
      ]
    },
    "BracesL": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "NavL": {
      "pivot": [
        -5.326,
        0.9007580000000001,
        0.31
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeL": {
      "pivot": [
        -5.305,
        0.900275,
        0.478
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightL": {
      "pivot": [
        -3.82,
        0.88012,
        -0.493
      ],
      "light": "landing",
      "downDeg": 6
    },
    "ElevatorL": {
      "pivot": [
        -0.04,
        0.315,
        4.21
      ]
    },
    "FlapR": {
      "pivot": [
        0.48,
        0.7893,
        0.8
      ]
    },
    "AileronR": {
      "pivot": [
        2.061,
        0.825663,
        0.8
      ]
    },
    "BracesR": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "NavR": {
      "pivot": [
        5.326,
        0.9007580000000001,
        0.31
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeR": {
      "pivot": [
        5.305,
        0.900275,
        0.478
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightR": {
      "pivot": [
        3.82,
        0.88012,
        -0.493
      ],
      "light": "landing",
      "downDeg": 6
    },
    "ElevatorR": {
      "pivot": [
        0.04,
        0.315,
        4.21
      ]
    },
    "Rudder": {
      "pivot": [
        0,
        0.31,
        4.217
      ]
    },
    "TaxiLight": {
      "pivot": [
        0,
        -0.314,
        -1.542
      ],
      "light": "taxi",
      "downDeg": 15
    },
    "Cabin": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "Stick": {
      "pivot": [
        0,
        -0.304,
        -0.095
      ]
    },
    "PedalL": {
      "pivot": [
        -0.165,
        -0.291,
        -0.333
      ],
      "pedal": -1
    },
    "PedalR": {
      "pivot": [
        0.165,
        -0.291,
        -0.333
      ],
      "pedal": 1
    },
    "Throttle": {
      "pivot": [
        -0.301,
        -0.038,
        0.04400000000000001
      ]
    },
    "StickRear": {
      "pivot": [
        0,
        -0.304,
        0.5529999999999999
      ]
    },
    "RearPedalL": {
      "pivot": [
        -0.258,
        -0.291,
        0.307
      ],
      "pedal": -1
    },
    "RearPedalR": {
      "pivot": [
        0.258,
        -0.291,
        0.307
      ],
      "pedal": 1
    },
    "ThrottleRear": {
      "pivot": [
        -0.301,
        -0.038,
        0.692
      ]
    },
    "CabinFlap": {
      "pivot": [
        -0.261,
        -0.25,
        0.29
      ],
      "lever": "flaps"
    },
    "CabinTrim": {
      "pivot": [
        -0.317,
        -0.076,
        0.359
      ],
      "lever": "trim"
    },
    "SwitchNav": {
      "pivot": [
        -0.2664375,
        0.004,
        -0.40099999999999997
      ],
      "switch": "nav",
      "label": "NAV"
    },
    "SwitchStrobe": {
      "pivot": [
        -0.1903125,
        0.004,
        -0.40099999999999997
      ],
      "switch": "strobe",
      "label": "STRB"
    },
    "SwitchTaxi": {
      "pivot": [
        -0.1141875,
        0.004,
        -0.40099999999999997
      ],
      "switch": "taxi",
      "label": "TAXI"
    },
    "SwitchLanding": {
      "pivot": [
        -0.0380625,
        0.004,
        -0.40099999999999997
      ],
      "switch": "landing",
      "label": "LAND"
    },
    "SwitchIgnition": {
      "pivot": [
        0.0380625,
        0.004,
        -0.40099999999999997
      ],
      "switch": "ignition",
      "label": "IGN"
    },
    "SwitchBrake": {
      "pivot": [
        0.1141875,
        0.004,
        -0.40099999999999997
      ],
      "switch": "brake",
      "label": "BRK"
    },
    "SwitchFlaps": {
      "pivot": [
        0.1903125,
        0.004,
        -0.40099999999999997
      ],
      "switch": "flaps",
      "label": "FLAP"
    },
    "SwitchTrim": {
      "pivot": [
        0.2664375,
        0.004,
        -0.40099999999999997
      ],
      "switch": "trim",
      "label": "TRIM"
    },
    "FloatFrame": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    }
  },
  "airframe": "tandem",
  "gearNodes": [
    "FloatFrame"
  ],
  "physics": {
    "tankL": 136.27,
    "maxKW": 111.855,
    "inertia": [
      1330,
      1870,
      2590
    ],
    "cl0": 0.35,
    "slope": 5.1,
    "stallDeg": 16,
    "efficiency": 0.8,
    "trimRad": 0.081
  },
  "reference": {
    "lengthM": 6.8834,
    "propDiameterM": 1.88,
    "chordM": 1.6,
    "engineHP": 150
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
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      1440,
      640
    ],
    "seat": "front",
    "eyeXYZ": [
      0,
      0.546,
      0.21
    ],
    "displayPlanes": [
      [
        0.422,
        0.594,
        0.332,
        0.264,
        0,
        640
      ]
    ]
  }
},{
  "id": "lynx",
  "name": "Lynx",
  "gear": "Skis",
  "color": "#ffb514",
  "span": 10.7315,
  "mass": 813,
  "area": 16.583,
  "thrust": 2670,
  "cd": 0.046,
  "model": "models/lynx.glb",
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
        -2.62,
        0.83852
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -2.62,
        0.83852,
        0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -0.3,
        -5.34,
        0.90108
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -5.34,
        0.90108,
        0.3
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0,
        2.62,
        0.83852
      ],
      "index": 3,
      "node": "probe_03_RWing",
      "xyz": [
        2.62,
        0.83852,
        0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -0.3,
        5.34,
        0.90108
      ],
      "index": 4,
      "node": "probe_04_RTip",
      "xyz": [
        5.34,
        0.90108,
        0.3
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -4.16,
        0,
        0.315
      ],
      "index": 5,
      "node": "probe_05_stabilizer",
      "xyz": [
        0,
        0.315,
        4.16
      ]
    },
    {
      "name": "prop",
      "role": "strike",
      "fru": [
        1.757,
        0,
        -0.94
      ],
      "index": 6,
      "node": "probe_06_prop",
      "xyz": [
        0,
        -0.94,
        -1.757
      ]
    },
    {
      "name": "belly",
      "role": "strike",
      "fru": [
        0.13,
        0,
        -0.451
      ],
      "index": 7,
      "node": "probe_07_belly",
      "xyz": [
        0,
        -0.451,
        -0.13
      ]
    },
    {
      "name": "L0",
      "role": "ski",
      "fru": [
        -0.39,
        -0.921,
        -1.225
      ],
      "index": 8,
      "node": "probe_08_L0",
      "xyz": [
        -0.921,
        -1.225,
        0.39
      ]
    },
    {
      "name": "L1",
      "role": "ski",
      "fru": [
        0.895,
        -0.921,
        -1.225
      ],
      "index": 9,
      "node": "probe_09_L1",
      "xyz": [
        -0.921,
        -1.225,
        -0.895
      ]
    },
    {
      "name": "R0",
      "role": "ski",
      "fru": [
        -0.39,
        0.921,
        -1.225
      ],
      "index": 10,
      "node": "probe_10_R0",
      "xyz": [
        0.921,
        -1.225,
        0.39
      ]
    },
    {
      "name": "R1",
      "role": "ski",
      "fru": [
        0.895,
        0.921,
        -1.225
      ],
      "index": 11,
      "node": "probe_11_R1",
      "xyz": [
        0.921,
        -1.225,
        -0.895
      ]
    },
    {
      "name": "tail",
      "role": "ski",
      "fru": [
        -4.484,
        0,
        -0.342
      ],
      "index": 12,
      "node": "probe_12_tail",
      "xyz": [
        0,
        -0.342,
        4.484
      ]
    }
  ],
  "rig": {
    "Propeller": {
      "pivot": [
        0,
        0,
        -1.757
      ],
      "propeller": true
    },
    "Window": {
      "pivot": [
        0.385,
        0.757,
        0.28
      ]
    },
    "Door": {
      "pivot": [
        0.358,
        -0.29,
        0.28
      ]
    },
    "FlapL": {
      "pivot": [
        -0.48,
        0.7893,
        0.8
      ]
    },
    "AileronL": {
      "pivot": [
        -2.061,
        0.825663,
        0.8
      ]
    },
    "BracesL": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "NavL": {
      "pivot": [
        -5.326,
        0.9007580000000001,
        0.31
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeL": {
      "pivot": [
        -5.305,
        0.900275,
        0.478
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightL": {
      "pivot": [
        -3.82,
        0.88012,
        -0.493
      ],
      "light": "landing",
      "downDeg": 6
    },
    "ElevatorL": {
      "pivot": [
        -0.04,
        0.315,
        4.21
      ]
    },
    "FlapR": {
      "pivot": [
        0.48,
        0.7893,
        0.8
      ]
    },
    "AileronR": {
      "pivot": [
        2.061,
        0.825663,
        0.8
      ]
    },
    "BracesR": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "NavR": {
      "pivot": [
        5.326,
        0.9007580000000001,
        0.31
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeR": {
      "pivot": [
        5.305,
        0.900275,
        0.478
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightR": {
      "pivot": [
        3.82,
        0.88012,
        -0.493
      ],
      "light": "landing",
      "downDeg": 6
    },
    "ElevatorR": {
      "pivot": [
        0.04,
        0.315,
        4.21
      ]
    },
    "Rudder": {
      "pivot": [
        0,
        0.31,
        4.217
      ]
    },
    "TaxiLight": {
      "pivot": [
        0,
        -0.314,
        -1.542
      ],
      "light": "taxi",
      "downDeg": 15
    },
    "Cabin": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "Stick": {
      "pivot": [
        0,
        -0.304,
        -0.095
      ]
    },
    "PedalL": {
      "pivot": [
        -0.165,
        -0.291,
        -0.333
      ],
      "pedal": -1
    },
    "PedalR": {
      "pivot": [
        0.165,
        -0.291,
        -0.333
      ],
      "pedal": 1
    },
    "Throttle": {
      "pivot": [
        -0.301,
        -0.038,
        0.04400000000000001
      ]
    },
    "StickRear": {
      "pivot": [
        0,
        -0.304,
        0.5529999999999999
      ]
    },
    "RearPedalL": {
      "pivot": [
        -0.258,
        -0.291,
        0.307
      ],
      "pedal": -1
    },
    "RearPedalR": {
      "pivot": [
        0.258,
        -0.291,
        0.307
      ],
      "pedal": 1
    },
    "ThrottleRear": {
      "pivot": [
        -0.301,
        -0.038,
        0.692
      ]
    },
    "CabinFlap": {
      "pivot": [
        -0.261,
        -0.25,
        0.29
      ],
      "lever": "flaps"
    },
    "CabinTrim": {
      "pivot": [
        -0.317,
        -0.076,
        0.359
      ],
      "lever": "trim"
    },
    "SwitchNav": {
      "pivot": [
        -0.2664375,
        0.004,
        -0.40099999999999997
      ],
      "switch": "nav",
      "label": "NAV"
    },
    "SwitchStrobe": {
      "pivot": [
        -0.1903125,
        0.004,
        -0.40099999999999997
      ],
      "switch": "strobe",
      "label": "STRB"
    },
    "SwitchTaxi": {
      "pivot": [
        -0.1141875,
        0.004,
        -0.40099999999999997
      ],
      "switch": "taxi",
      "label": "TAXI"
    },
    "SwitchLanding": {
      "pivot": [
        -0.0380625,
        0.004,
        -0.40099999999999997
      ],
      "switch": "landing",
      "label": "LAND"
    },
    "SwitchIgnition": {
      "pivot": [
        0.0380625,
        0.004,
        -0.40099999999999997
      ],
      "switch": "ignition",
      "label": "IGN"
    },
    "SwitchBrake": {
      "pivot": [
        0.1141875,
        0.004,
        -0.40099999999999997
      ],
      "switch": "brake",
      "label": "BRK"
    },
    "SwitchFlaps": {
      "pivot": [
        0.1903125,
        0.004,
        -0.40099999999999997
      ],
      "switch": "flaps",
      "label": "FLAP"
    },
    "SwitchTrim": {
      "pivot": [
        0.2664375,
        0.004,
        -0.40099999999999997
      ],
      "switch": "trim",
      "label": "TRIM"
    },
    "SkiFrame": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "SkiL": {
      "pivot": [
        -0.921,
        -0.972,
        -0.303
      ]
    },
    "SkiR": {
      "pivot": [
        0.921,
        -0.972,
        -0.303
      ]
    },
    "TailSki": {
      "pivot": [
        0,
        -0.223,
        4.484
      ]
    }
  },
  "airframe": "tandem",
  "gearNodes": [
    "SkiFrame",
    "SkiL",
    "SkiR",
    "TailSki"
  ],
  "physics": {
    "tankL": 136.27,
    "maxKW": 111.855,
    "inertia": [
      1120,
      1500,
      2020
    ],
    "cl0": 0.35,
    "slope": 5.1,
    "stallDeg": 16,
    "efficiency": 0.8,
    "trimRad": 0.077
  },
  "reference": {
    "lengthM": 6.8834,
    "propDiameterM": 1.88,
    "chordM": 1.6,
    "engineHP": 150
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
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      1440,
      640
    ],
    "seat": "front",
    "eyeXYZ": [
      0,
      0.546,
      0.21
    ],
    "displayPlanes": [
      [
        0.422,
        0.594,
        0.332,
        0.264,
        0,
        640
      ]
    ]
  }
},{
  "id": "veyra",
  "name": "Veyra S2",
  "gear": "Retractable tricycle",
  "color": "#dc253b",
  "span": 12.12,
  "mass": 5035,
  "area": 16.41,
  "thrust": 18238,
  "cd": 0.024,
  "model": "models/veyra.glb",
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
        0.05,
        -3.02,
        -0.31
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -3.02,
        -0.31,
        -0.05
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -0.4,
        -5.81,
        -0.19
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -5.81,
        -0.19,
        0.4
      ]
    },
    {
      "name": "LEngine",
      "role": "engine",
      "fru": [
        -0.22,
        -2.215,
        0.89
      ],
      "index": 3,
      "node": "probe_03_LEngine",
      "xyz": [
        -2.215,
        0.89,
        0.22
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0.05,
        3.02,
        -0.31
      ],
      "index": 4,
      "node": "probe_04_RWing",
      "xyz": [
        3.02,
        -0.31,
        -0.05
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -0.4,
        5.81,
        -0.19
      ],
      "index": 5,
      "node": "probe_05_RTip",
      "xyz": [
        5.81,
        -0.19,
        0.4
      ]
    },
    {
      "name": "REngine",
      "role": "engine",
      "fru": [
        -0.22,
        2.215,
        0.89
      ],
      "index": 6,
      "node": "probe_06_REngine",
      "xyz": [
        2.215,
        0.89,
        0.22
      ]
    },
    {
      "name": "L",
      "role": "wheel",
      "fru": [
        -0.55,
        -1.54,
        -1.62
      ],
      "index": 7,
      "node": "probe_07_L",
      "xyz": [
        -1.54,
        -1.62,
        0.55
      ]
    },
    {
      "name": "R",
      "role": "wheel",
      "fru": [
        -0.55,
        1.54,
        -1.62
      ],
      "index": 8,
      "node": "probe_08_R",
      "xyz": [
        1.54,
        -1.62,
        0.55
      ]
    },
    {
      "name": "Nose",
      "role": "wheel",
      "fru": [
        3.94,
        0,
        -1.62
      ],
      "index": 9,
      "node": "probe_09_Nose",
      "xyz": [
        0,
        -1.62,
        -3.94
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -5.62,
        0,
        2.81
      ],
      "index": 10,
      "node": "probe_10_stabilizer",
      "xyz": [
        0,
        2.81,
        5.62
      ]
    },
    {
      "name": "tailcone",
      "role": "strike",
      "fru": [
        -5.95,
        0,
        0.31
      ],
      "index": 11,
      "node": "probe_11_tailcone",
      "xyz": [
        0,
        0.31,
        5.95
      ]
    },
    {
      "name": "belly",
      "role": "strike",
      "fru": [
        0.12,
        0,
        -0.8
      ],
      "index": 12,
      "node": "probe_12_belly",
      "xyz": [
        0,
        -0.8,
        -0.12
      ]
    },
    {
      "name": "radome",
      "role": "strike",
      "fru": [
        5.6,
        0,
        -0.58
      ],
      "index": 13,
      "node": "probe_13_radome",
      "xyz": [
        0,
        -0.58,
        -5.6
      ]
    }
  ],
  "rig": {
    "FlapL": {
      "pivot": [
        -0.79,
        -0.46,
        0.71
      ]
    },
    "AileronL": {
      "pivot": [
        -3.52,
        -0.311,
        0.71
      ]
    },
    "SpoilerL": {
      "pivot": [
        -2.72,
        -0.244,
        0.33
      ]
    },
    "NavL": {
      "pivot": [
        -5.802,
        -0.113,
        0.21
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeL": {
      "pivot": [
        -5.803,
        -0.118,
        0.69
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightL": {
      "pivot": [
        -2.05,
        -0.39,
        -0.64
      ],
      "light": "landing",
      "downDeg": 6
    },
    "FanL": {
      "pivot": [
        -2.215,
        0.89,
        0.54
      ]
    },
    "ElevatorL": {
      "pivot": [
        -0.08,
        2.82,
        5.99
      ]
    },
    "FlapR": {
      "pivot": [
        0.79,
        -0.46,
        0.71
      ]
    },
    "AileronR": {
      "pivot": [
        3.52,
        -0.311,
        0.71
      ]
    },
    "SpoilerR": {
      "pivot": [
        2.72,
        -0.244,
        0.33
      ]
    },
    "NavR": {
      "pivot": [
        5.802,
        -0.113,
        0.21
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeR": {
      "pivot": [
        5.803,
        -0.118,
        0.69
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightR": {
      "pivot": [
        2.05,
        -0.39,
        -0.64
      ],
      "light": "landing",
      "downDeg": 6
    },
    "FanR": {
      "pivot": [
        2.215,
        0.89,
        0.54
      ]
    },
    "ElevatorR": {
      "pivot": [
        0.08,
        2.82,
        5.99
      ]
    },
    "Rudder": {
      "pivot": [
        0,
        0.63,
        5.75
      ]
    },
    "StrutL": {
      "pivot": [
        -1.54,
        -0.56,
        0.55
      ],
      "gear": true
    },
    "WheelL": {
      "pivot": [
        -1.54,
        -1.33,
        0.55
      ],
      "radius": 0.29,
      "gear": true
    },
    "StrutR": {
      "pivot": [
        1.54,
        -0.56,
        0.55
      ],
      "gear": true
    },
    "WheelR": {
      "pivot": [
        1.54,
        -1.33,
        0.55
      ],
      "radius": 0.29,
      "gear": true
    },
    "StrutNose": {
      "pivot": [
        0,
        -0.56,
        -3.94
      ],
      "gear": true
    },
    "WheelNose": {
      "pivot": [
        0,
        -1.397,
        -3.94
      ],
      "radius": 0.223,
      "gear": true
    },
    "TaxiLight": {
      "pivot": [
        0,
        -0.622,
        -4.86
      ],
      "light": "taxi",
      "downDeg": 15
    },
    "Cabin": {
      "pivot": [
        0.0,
        0.0,
        -0.14
      ],
      "fixed": true
    },
    "SwitchNav": {
      "pivot": [
        -0.41748437499999996,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "nav",
      "label": "NAV"
    },
    "SwitchStrobe": {
      "pivot": [
        -0.34157812499999995,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "strobe",
      "label": "STRB"
    },
    "SwitchTaxi": {
      "pivot": [
        -0.265671875,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "taxi",
      "label": "TAXI"
    },
    "SwitchLanding": {
      "pivot": [
        -0.189765625,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "landing",
      "label": "LAND"
    },
    "SwitchIgnition": {
      "pivot": [
        -0.11385937499999998,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "ignition",
      "label": "IGN"
    },
    "SwitchBrake": {
      "pivot": [
        -0.037953125,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "brake",
      "label": "BRK"
    },
    "SwitchFlaps": {
      "pivot": [
        0.037953125,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "flaps",
      "label": "FLAP"
    },
    "SwitchTrim": {
      "pivot": [
        0.11385937499999998,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "trim",
      "label": "TRIM"
    },
    "SwitchIgnitionL": {
      "pivot": [
        0.189765625,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "ignitionL",
      "label": "ENG L"
    },
    "SwitchIgnitionR": {
      "pivot": [
        0.265671875,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "ignitionR",
      "label": "ENG R"
    },
    "SwitchGear": {
      "pivot": [
        0.34157812499999995,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "gear",
      "label": "GEAR"
    },
    "SwitchAutoThrottle": {
      "pivot": [
        0.41748437499999996,
        0.29050000000000004,
        -3.7275000000000005
      ],
      "switch": "autoThrottle",
      "label": "AT"
    },
    "CabinBacks": {
      "pivot": [
        0.0,
        0.0,
        -0.14
      ],
      "fixed": true
    },
    "Stick": {
      "pivot": [
        -0.317625,
        0.048125,
        -3.563
      ]
    },
    "StickR": {
      "pivot": [
        0.317625,
        0.048125,
        -3.563
      ]
    },
    "Throttle": {
      "pivot": [
        -0.0315,
        -0.168,
        -3.3880000000000003
      ]
    },
    "ThrottleR": {
      "pivot": [
        0.0315,
        -0.168,
        -3.3880000000000003
      ]
    }
  },
  "physics": {
    "tankL": 1785,
    "jet": true,
    "fuelDensity": 0.8,
    "airStart": 105,
    "inertia": [
      12900,
      31200,
      37800
    ],
    "cl0": 0.19,
    "slope": 5.35,
    "stallDeg": 15,
    "efficiency": 0.84,
    "trimRad": 0.048
  },
  "reference": {
    "lengthM": 12.99,
    "heightM": 4.54,
    "cruiseKtas": 422,
    "rangeKm": 2865,
    "ceilingM": 13106,
    "takeoffM": 1128,
    "landingM": 829,
    "engines": "2 \u00d7 9.12 kN turbofan"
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
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      2160,
      750
    ],
    "seat": "left",
    "eyeXYZ": [
      -0.29925,
      0.4515,
      -2.8306250000000004
    ],
    "displayPlanes": [
      [
        4.192,
        1.212,
        0.271,
        0.252,
        0,
        450
      ],
      [
        4.056,
        0.257,
        0.003,
        0.164,
        450,
        750
      ]
    ]
  }
},{
  "id": "torren",
  "name": "Torren T4",
  "gear": "Retractable tricycle",
  "color": "#647989",
  "span": 40.41,
  "mass": 67000,
  "area": 162.1,
  "thrust": 221000,
  "cd": 0.031,
  "model": "models/torren.glb",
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
        -9,
        1.8
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -9,
        1.8,
        0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -1,
        -20,
        1.92
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -20,
        1.92,
        1
      ]
    },
    {
      "name": "Engine2",
      "role": "engine",
      "fru": [
        4.12,
        -5.03,
        1.37
      ],
      "index": 3,
      "node": "probe_03_Engine2",
      "xyz": [
        -5.03,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc2",
      "role": "strike",
      "fru": [
        4.12,
        -5.03,
        -0.65
      ],
      "index": 4,
      "node": "probe_04_Arc2",
      "xyz": [
        -5.03,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "Engine1",
      "role": "engine",
      "fru": [
        4.12,
        -10.02,
        1.37
      ],
      "index": 5,
      "node": "probe_05_Engine1",
      "xyz": [
        -10.02,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc1",
      "role": "strike",
      "fru": [
        4.12,
        -10.02,
        -0.65
      ],
      "index": 6,
      "node": "probe_06_Arc1",
      "xyz": [
        -10.02,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0,
        9,
        1.8
      ],
      "index": 7,
      "node": "probe_07_RWing",
      "xyz": [
        9,
        1.8,
        0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -1,
        20,
        1.92
      ],
      "index": 8,
      "node": "probe_08_RTip",
      "xyz": [
        20,
        1.92,
        1
      ]
    },
    {
      "name": "Engine3",
      "role": "engine",
      "fru": [
        4.12,
        5.03,
        1.37
      ],
      "index": 9,
      "node": "probe_09_Engine3",
      "xyz": [
        5.03,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc3",
      "role": "strike",
      "fru": [
        4.12,
        5.03,
        -0.65
      ],
      "index": 10,
      "node": "probe_10_Arc3",
      "xyz": [
        5.03,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "Engine4",
      "role": "engine",
      "fru": [
        4.12,
        10.02,
        1.37
      ],
      "index": 11,
      "node": "probe_11_Engine4",
      "xyz": [
        10.02,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc4",
      "role": "strike",
      "fru": [
        4.12,
        10.02,
        -0.65
      ],
      "index": 12,
      "node": "probe_12_Arc4",
      "xyz": [
        10.02,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "L",
      "role": "wheel",
      "fru": [
        -1.14,
        -2.11,
        -2.5
      ],
      "index": 13,
      "node": "probe_13_L",
      "xyz": [
        -2.11,
        -2.5,
        1.14
      ]
    },
    {
      "name": "R",
      "role": "wheel",
      "fru": [
        -1.14,
        2.11,
        -2.5
      ],
      "index": 14,
      "node": "probe_14_R",
      "xyz": [
        2.11,
        -2.5,
        1.14
      ]
    },
    {
      "name": "Nose",
      "role": "wheel",
      "fru": [
        8.43,
        0,
        -2.5
      ],
      "index": 15,
      "node": "probe_15_Nose",
      "xyz": [
        0,
        -2.5,
        -8.43
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -14,
        0,
        2.3
      ],
      "index": 16,
      "node": "probe_16_stabilizer",
      "xyz": [
        0,
        2.3,
        14
      ]
    },
    {
      "name": "belly",
      "role": "strike",
      "fru": [
        0,
        0,
        -2.24
      ],
      "index": 17,
      "node": "probe_17_belly",
      "xyz": [
        0,
        -2.24,
        0
      ]
    },
    {
      "name": "ramp",
      "role": "strike",
      "fru": [
        -7,
        0,
        -1.39
      ],
      "index": 18,
      "node": "probe_18_ramp",
      "xyz": [
        0,
        -1.39,
        7
      ]
    },
    {
      "name": "chin",
      "role": "strike",
      "fru": [
        8,
        0,
        -2
      ],
      "index": 19,
      "node": "probe_19_chin",
      "xyz": [
        0,
        -2,
        -8
      ]
    },
    {
      "name": "rampTip",
      "role": "ramp",
      "fru": [
        -10.35,
        0,
        -0.18
      ],
      "index": 20,
      "node": "probe_20_rampTip",
      "xyz": [
        0,
        -0.18,
        10.35
      ]
    }
  ],
  "rig": {
    "FlapL": {
      "pivot": [
        -1.7,
        1.81,
        1.87
      ]
    },
    "AileronL": {
      "pivot": [
        -13.72,
        1.87,
        1.87
      ]
    },
    "SpoilerL": {
      "pivot": [
        -6,
        2.14,
        0.85
      ]
    },
    "ElevatorL": {
      "pivot": [
        -0.5,
        2.15,
        15.94
      ]
    },
    "NavL": {
      "pivot": [
        -20.08,
        2.06,
        0.18
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeL": {
      "pivot": [
        -20.08,
        2.06,
        1.8
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightL": {
      "pivot": [
        -7.5,
        1.73,
        -2.25
      ],
      "light": "landing",
      "downDeg": 6
    },
    "Prop2": {
      "pivot": [
        -5.03,
        1.37,
        -4.12
      ]
    },
    "Prop1": {
      "pivot": [
        -10.02,
        1.37,
        -4.12
      ]
    },
    "FlapR": {
      "pivot": [
        1.7,
        1.81,
        1.87
      ]
    },
    "AileronR": {
      "pivot": [
        13.72,
        1.87,
        1.87
      ]
    },
    "SpoilerR": {
      "pivot": [
        6,
        2.14,
        0.85
      ]
    },
    "ElevatorR": {
      "pivot": [
        0.5,
        2.15,
        15.94
      ]
    },
    "NavR": {
      "pivot": [
        20.08,
        2.06,
        0.18
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeR": {
      "pivot": [
        20.08,
        2.06,
        1.8
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightR": {
      "pivot": [
        7.5,
        1.73,
        -2.25
      ],
      "light": "landing",
      "downDeg": 6
    },
    "Prop3": {
      "pivot": [
        5.03,
        1.37,
        -4.12
      ]
    },
    "Prop4": {
      "pivot": [
        10.02,
        1.37,
        -4.12
      ]
    },
    "Rudder": {
      "pivot": [
        0,
        2.54,
        16.06
      ]
    },
    "StrutL": {
      "pivot": [
        -2.11,
        -1.3,
        1.14
      ],
      "gear": true
    },
    "WheelLA": {
      "pivot": [
        -2.11,
        -1.99,
        1.73
      ],
      "radius": 0.51,
      "gear": true
    },
    "WheelL": {
      "pivot": [
        -2.11,
        -1.99,
        0.5499999999999999
      ],
      "radius": 0.51,
      "gear": true
    },
    "StrutR": {
      "pivot": [
        2.11,
        -1.3,
        1.14
      ],
      "gear": true
    },
    "WheelRA": {
      "pivot": [
        2.11,
        -1.99,
        1.73
      ],
      "radius": 0.51,
      "gear": true
    },
    "WheelR": {
      "pivot": [
        2.11,
        -1.99,
        0.5499999999999999
      ],
      "radius": 0.51,
      "gear": true
    },
    "StrutNose": {
      "pivot": [
        0,
        -1.3,
        -8.43
      ],
      "gear": true
    },
    "WheelNose": {
      "pivot": [
        0,
        -2.08,
        -8.43
      ],
      "radius": 0.42,
      "gear": true
    },
    "TaxiLight": {
      "pivot": [
        0,
        -1.82,
        -9.12
      ],
      "light": "taxi",
      "downDeg": 15
    },
    "CargoRamp": {
      "pivot": [
        0,
        -1.31,
        7
      ],
      "travelDeg": 36.5
    },
    "CargoDoor": {
      "pivot": [
        0,
        1.17,
        12
      ],
      "travelDeg": 47
    },
    "Cabin": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "SwitchNav": {
      "pivot": [
        -0.8215384615384616,
        0.9279999999999999,
        -8.328
      ],
      "switch": "nav",
      "label": "NAV"
    },
    "SwitchStrobe": {
      "pivot": [
        -0.6846153846153846,
        0.9279999999999999,
        -8.328
      ],
      "switch": "strobe",
      "label": "STRB"
    },
    "SwitchTaxi": {
      "pivot": [
        -0.5476923076923077,
        0.9279999999999999,
        -8.328
      ],
      "switch": "taxi",
      "label": "TAXI"
    },
    "SwitchRampOpen": {
      "pivot": [
        -0.4107692307692308,
        0.9279999999999999,
        -8.328
      ],
      "switch": "rampOpen",
      "label": "RAMP"
    },
    "SwitchLanding": {
      "pivot": [
        -0.27384615384615385,
        0.9279999999999999,
        -8.328
      ],
      "switch": "landing",
      "label": "LAND"
    },
    "SwitchIgnition": {
      "pivot": [
        -0.13692307692307693,
        0.9279999999999999,
        -8.328
      ],
      "switch": "ignition",
      "label": "IGN"
    },
    "SwitchBrake": {
      "pivot": [
        0.0,
        0.9279999999999999,
        -8.328
      ],
      "switch": "brake",
      "label": "BRK"
    },
    "SwitchFlaps": {
      "pivot": [
        0.13692307692307693,
        0.9279999999999999,
        -8.328
      ],
      "switch": "flaps",
      "label": "FLAP"
    },
    "SwitchTrim": {
      "pivot": [
        0.27384615384615385,
        0.9279999999999999,
        -8.328
      ],
      "switch": "trim",
      "label": "TRIM"
    },
    "SwitchIgnitionL": {
      "pivot": [
        0.4107692307692308,
        0.9279999999999999,
        -8.328
      ],
      "switch": "ignitionL",
      "label": "ENG L"
    },
    "SwitchIgnitionR": {
      "pivot": [
        0.5476923076923077,
        0.9279999999999999,
        -8.328
      ],
      "switch": "ignitionR",
      "label": "ENG R"
    },
    "SwitchGear": {
      "pivot": [
        0.6846153846153846,
        0.9279999999999999,
        -8.328
      ],
      "switch": "gear",
      "label": "GEAR"
    },
    "SwitchSpoilersArmed": {
      "pivot": [
        0.8215384615384616,
        0.9279999999999999,
        -8.328
      ],
      "switch": "spoilersArmed",
      "label": "SPLR"
    },
    "Stick": {
      "pivot": [
        -0.645,
        0.36,
        -7.959
      ]
    },
    "StickR": {
      "pivot": [
        0.645,
        0.36,
        -7.959
      ]
    },
    "Throttle": {
      "pivot": [
        -0.1185,
        0.362,
        -7.75
      ],
      "engine": 1
    },
    "Throttle2": {
      "pivot": [
        -0.0395,
        0.362,
        -7.75
      ],
      "engine": 2
    },
    "Throttle3": {
      "pivot": [
        0.0395,
        0.362,
        -7.75
      ],
      "engine": 3
    },
    "ThrottleR": {
      "pivot": [
        0.1185,
        0.362,
        -7.75
      ],
      "engine": 4
    }
  },
  "physics": {
    "tankL": 25500,
    "transport": true,
    "skiGear": false,
    "gearTravel": 2,
    "maxKW": 14020,
    "fuelDensity": 0.8,
    "airStart": 100,
    "inertia": [
      2350000,
      3200000,
      4850000
    ],
    "cl0": 0.34,
    "slope": 5.25,
    "stallDeg": 16,
    "efficiency": 0.81,
    "trimRad": 0.066
  },
  "reference": {
    "lengthM": 29.79,
    "heightM": 11.84,
    "engines": "4 \u00d7 3,505 kW turboprop",
    "blades": 6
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
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      2160,
      500
    ],
    "seat": "left",
    "eyeXYZ": [
      -0.645,
      1.19,
      -7.08
    ]
  }
},{
  "id": "torrenpolar",
  "name": "Torren T4 Polar",
  "gear": "Wheel / ski",
  "color": "#e45624",
  "span": 40.41,
  "mass": 68000,
  "area": 162.1,
  "thrust": 211000,
  "cd": 0.036,
  "model": "models/torrenpolar.glb",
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
        -9,
        1.8
      ],
      "index": 1,
      "node": "probe_01_LWing",
      "xyz": [
        -9,
        1.8,
        0
      ]
    },
    {
      "name": "LTip",
      "role": "strike",
      "fru": [
        -1,
        -20,
        1.92
      ],
      "index": 2,
      "node": "probe_02_LTip",
      "xyz": [
        -20,
        1.92,
        1
      ]
    },
    {
      "name": "Engine2",
      "role": "engine",
      "fru": [
        4.12,
        -5.03,
        1.37
      ],
      "index": 3,
      "node": "probe_03_Engine2",
      "xyz": [
        -5.03,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc2",
      "role": "strike",
      "fru": [
        4.12,
        -5.03,
        -0.65
      ],
      "index": 4,
      "node": "probe_04_Arc2",
      "xyz": [
        -5.03,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "Engine1",
      "role": "engine",
      "fru": [
        4.12,
        -10.02,
        1.37
      ],
      "index": 5,
      "node": "probe_05_Engine1",
      "xyz": [
        -10.02,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc1",
      "role": "strike",
      "fru": [
        4.12,
        -10.02,
        -0.65
      ],
      "index": 6,
      "node": "probe_06_Arc1",
      "xyz": [
        -10.02,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "RWing",
      "role": "lift",
      "fru": [
        0,
        9,
        1.8
      ],
      "index": 7,
      "node": "probe_07_RWing",
      "xyz": [
        9,
        1.8,
        0
      ]
    },
    {
      "name": "RTip",
      "role": "strike",
      "fru": [
        -1,
        20,
        1.92
      ],
      "index": 8,
      "node": "probe_08_RTip",
      "xyz": [
        20,
        1.92,
        1
      ]
    },
    {
      "name": "Engine3",
      "role": "engine",
      "fru": [
        4.12,
        5.03,
        1.37
      ],
      "index": 9,
      "node": "probe_09_Engine3",
      "xyz": [
        5.03,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc3",
      "role": "strike",
      "fru": [
        4.12,
        5.03,
        -0.65
      ],
      "index": 10,
      "node": "probe_10_Arc3",
      "xyz": [
        5.03,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "Engine4",
      "role": "engine",
      "fru": [
        4.12,
        10.02,
        1.37
      ],
      "index": 11,
      "node": "probe_11_Engine4",
      "xyz": [
        10.02,
        1.37,
        -4.12
      ]
    },
    {
      "name": "Arc4",
      "role": "strike",
      "fru": [
        4.12,
        10.02,
        -0.65
      ],
      "index": 12,
      "node": "probe_12_Arc4",
      "xyz": [
        10.02,
        -0.65,
        -4.12
      ]
    },
    {
      "name": "L",
      "role": "wheel",
      "fru": [
        -1.14,
        -2.11,
        -2.5
      ],
      "index": 13,
      "node": "probe_13_L",
      "xyz": [
        -2.11,
        -2.5,
        1.14
      ]
    },
    {
      "name": "LAft",
      "role": "ski",
      "fru": [
        -2.8602,
        -2.11,
        -2.66
      ],
      "index": 14,
      "node": "probe_14_LAft",
      "xyz": [
        -2.11,
        -2.66,
        2.8602
      ]
    },
    {
      "name": "LFore",
      "role": "ski",
      "fru": [
        0.5802,
        -2.11,
        -2.66
      ],
      "index": 15,
      "node": "probe_15_LFore",
      "xyz": [
        -2.11,
        -2.66,
        -0.5802
      ]
    },
    {
      "name": "R",
      "role": "wheel",
      "fru": [
        -1.14,
        2.11,
        -2.5
      ],
      "index": 16,
      "node": "probe_16_R",
      "xyz": [
        2.11,
        -2.5,
        1.14
      ]
    },
    {
      "name": "RAft",
      "role": "ski",
      "fru": [
        -2.8602,
        2.11,
        -2.66
      ],
      "index": 17,
      "node": "probe_17_RAft",
      "xyz": [
        2.11,
        -2.66,
        2.8602
      ]
    },
    {
      "name": "RFore",
      "role": "ski",
      "fru": [
        0.5802,
        2.11,
        -2.66
      ],
      "index": 18,
      "node": "probe_18_RFore",
      "xyz": [
        2.11,
        -2.66,
        -0.5802
      ]
    },
    {
      "name": "Nose",
      "role": "wheel",
      "fru": [
        8.43,
        0,
        -2.5
      ],
      "index": 19,
      "node": "probe_19_Nose",
      "xyz": [
        0,
        -2.5,
        -8.43
      ]
    },
    {
      "name": "tailAft",
      "role": "ski",
      "fru": [
        7.5211,
        0,
        -2.66
      ],
      "index": 20,
      "node": "probe_20_tailAft",
      "xyz": [
        0,
        -2.66,
        -7.5211
      ]
    },
    {
      "name": "tailFore",
      "role": "ski",
      "fru": [
        9.3389,
        0,
        -2.66
      ],
      "index": 21,
      "node": "probe_21_tailFore",
      "xyz": [
        0,
        -2.66,
        -9.3389
      ]
    },
    {
      "name": "stabilizer",
      "role": "tail",
      "fru": [
        -14,
        0,
        2.3
      ],
      "index": 22,
      "node": "probe_22_stabilizer",
      "xyz": [
        0,
        2.3,
        14
      ]
    },
    {
      "name": "belly",
      "role": "strike",
      "fru": [
        0,
        0,
        -2.24
      ],
      "index": 23,
      "node": "probe_23_belly",
      "xyz": [
        0,
        -2.24,
        0
      ]
    },
    {
      "name": "ramp",
      "role": "strike",
      "fru": [
        -7,
        0,
        -1.39
      ],
      "index": 24,
      "node": "probe_24_ramp",
      "xyz": [
        0,
        -1.39,
        7
      ]
    },
    {
      "name": "chin",
      "role": "strike",
      "fru": [
        8,
        0,
        -2
      ],
      "index": 25,
      "node": "probe_25_chin",
      "xyz": [
        0,
        -2,
        -8
      ]
    },
    {
      "name": "rampTip",
      "role": "ramp",
      "fru": [
        -10.35,
        0,
        -0.18
      ],
      "index": 26,
      "node": "probe_26_rampTip",
      "xyz": [
        0,
        -0.18,
        10.35
      ]
    }
  ],
  "rig": {
    "FlapL": {
      "pivot": [
        -1.7,
        1.81,
        1.87
      ]
    },
    "AileronL": {
      "pivot": [
        -13.72,
        1.87,
        1.87
      ]
    },
    "SpoilerL": {
      "pivot": [
        -6,
        2.14,
        0.85
      ]
    },
    "ElevatorL": {
      "pivot": [
        -0.5,
        2.15,
        15.94
      ]
    },
    "NavL": {
      "pivot": [
        -20.08,
        2.06,
        0.18
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeL": {
      "pivot": [
        -20.08,
        2.06,
        1.8
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightL": {
      "pivot": [
        -7.5,
        1.73,
        -2.25
      ],
      "light": "landing",
      "downDeg": 6
    },
    "Prop2": {
      "pivot": [
        -5.03,
        1.37,
        -4.12
      ]
    },
    "Prop1": {
      "pivot": [
        -10.02,
        1.37,
        -4.12
      ]
    },
    "FlapR": {
      "pivot": [
        1.7,
        1.81,
        1.87
      ]
    },
    "AileronR": {
      "pivot": [
        13.72,
        1.87,
        1.87
      ]
    },
    "SpoilerR": {
      "pivot": [
        6,
        2.14,
        0.85
      ]
    },
    "ElevatorR": {
      "pivot": [
        0.5,
        2.15,
        15.94
      ]
    },
    "NavR": {
      "pivot": [
        20.08,
        2.06,
        0.18
      ],
      "light": "nav",
      "downDeg": 6
    },
    "StrobeR": {
      "pivot": [
        20.08,
        2.06,
        1.8
      ],
      "light": "strobe",
      "downDeg": 6
    },
    "LandingLightR": {
      "pivot": [
        7.5,
        1.73,
        -2.25
      ],
      "light": "landing",
      "downDeg": 6
    },
    "Prop3": {
      "pivot": [
        5.03,
        1.37,
        -4.12
      ]
    },
    "Prop4": {
      "pivot": [
        10.02,
        1.37,
        -4.12
      ]
    },
    "Rudder": {
      "pivot": [
        0,
        2.54,
        16.06
      ]
    },
    "StrutL": {
      "pivot": [
        -2.11,
        -1.3,
        1.14
      ],
      "gear": true
    },
    "WheelLA": {
      "pivot": [
        -2.11,
        -1.99,
        1.73
      ],
      "radius": 0.51,
      "gear": true
    },
    "WheelL": {
      "pivot": [
        -2.11,
        -1.99,
        0.5499999999999999
      ],
      "radius": 0.51,
      "gear": true
    },
    "SkiL": {
      "pivot": [
        -2.11,
        -2.47,
        1.14
      ],
      "gear": true,
      "ski": true
    },
    "StrutR": {
      "pivot": [
        2.11,
        -1.3,
        1.14
      ],
      "gear": true
    },
    "WheelRA": {
      "pivot": [
        2.11,
        -1.99,
        1.73
      ],
      "radius": 0.51,
      "gear": true
    },
    "WheelR": {
      "pivot": [
        2.11,
        -1.99,
        0.5499999999999999
      ],
      "radius": 0.51,
      "gear": true
    },
    "SkiR": {
      "pivot": [
        2.11,
        -2.47,
        1.14
      ],
      "gear": true,
      "ski": true
    },
    "StrutNose": {
      "pivot": [
        0,
        -1.3,
        -8.43
      ],
      "gear": true
    },
    "WheelNose": {
      "pivot": [
        0,
        -2.08,
        -8.43
      ],
      "radius": 0.42,
      "gear": true
    },
    "TailSki": {
      "pivot": [
        0,
        -2.47,
        -8.43
      ],
      "gear": true,
      "ski": true
    },
    "TaxiLight": {
      "pivot": [
        0,
        -1.82,
        -9.12
      ],
      "light": "taxi",
      "downDeg": 15
    },
    "CargoRamp": {
      "pivot": [
        0,
        -1.31,
        7
      ],
      "travelDeg": 36.5
    },
    "CargoDoor": {
      "pivot": [
        0,
        1.17,
        12
      ],
      "travelDeg": 47
    },
    "Cabin": {
      "pivot": [
        0,
        0,
        0
      ],
      "fixed": true
    },
    "SwitchNav": {
      "pivot": [
        -0.8215384615384616,
        0.9279999999999999,
        -8.328
      ],
      "switch": "nav",
      "label": "NAV"
    },
    "SwitchStrobe": {
      "pivot": [
        -0.6846153846153846,
        0.9279999999999999,
        -8.328
      ],
      "switch": "strobe",
      "label": "STRB"
    },
    "SwitchTaxi": {
      "pivot": [
        -0.5476923076923077,
        0.9279999999999999,
        -8.328
      ],
      "switch": "taxi",
      "label": "TAXI"
    },
    "SwitchRampOpen": {
      "pivot": [
        -0.4107692307692308,
        0.9279999999999999,
        -8.328
      ],
      "switch": "rampOpen",
      "label": "RAMP"
    },
    "SwitchLanding": {
      "pivot": [
        -0.27384615384615385,
        0.9279999999999999,
        -8.328
      ],
      "switch": "landing",
      "label": "LAND"
    },
    "SwitchIgnition": {
      "pivot": [
        -0.13692307692307693,
        0.9279999999999999,
        -8.328
      ],
      "switch": "ignition",
      "label": "IGN"
    },
    "SwitchBrake": {
      "pivot": [
        0.0,
        0.9279999999999999,
        -8.328
      ],
      "switch": "brake",
      "label": "BRK"
    },
    "SwitchFlaps": {
      "pivot": [
        0.13692307692307693,
        0.9279999999999999,
        -8.328
      ],
      "switch": "flaps",
      "label": "FLAP"
    },
    "SwitchTrim": {
      "pivot": [
        0.27384615384615385,
        0.9279999999999999,
        -8.328
      ],
      "switch": "trim",
      "label": "TRIM"
    },
    "SwitchIgnitionL": {
      "pivot": [
        0.4107692307692308,
        0.9279999999999999,
        -8.328
      ],
      "switch": "ignitionL",
      "label": "ENG L"
    },
    "SwitchIgnitionR": {
      "pivot": [
        0.5476923076923077,
        0.9279999999999999,
        -8.328
      ],
      "switch": "ignitionR",
      "label": "ENG R"
    },
    "SwitchGear": {
      "pivot": [
        0.6846153846153846,
        0.9279999999999999,
        -8.328
      ],
      "switch": "gear",
      "label": "GEAR"
    },
    "SwitchSkisDown": {
      "pivot": [
        0.8215384615384616,
        0.9279999999999999,
        -8.328
      ],
      "switch": "skisDown",
      "label": "SKI"
    },
    "Stick": {
      "pivot": [
        -0.645,
        0.36,
        -7.959
      ]
    },
    "StickR": {
      "pivot": [
        0.645,
        0.36,
        -7.959
      ]
    },
    "Throttle": {
      "pivot": [
        -0.1185,
        0.362,
        -7.75
      ],
      "engine": 1
    },
    "Throttle2": {
      "pivot": [
        -0.0395,
        0.362,
        -7.75
      ],
      "engine": 2
    },
    "Throttle3": {
      "pivot": [
        0.0395,
        0.362,
        -7.75
      ],
      "engine": 3
    },
    "ThrottleR": {
      "pivot": [
        0.1185,
        0.362,
        -7.75
      ],
      "engine": 4
    }
  },
  "physics": {
    "tankL": 25500,
    "transport": true,
    "skiGear": true,
    "gearTravel": 2,
    "maxKW": 13696,
    "fuelDensity": 0.8,
    "airStart": 100,
    "inertia": [
      2350000,
      3200000,
      4850000
    ],
    "cl0": 0.34,
    "slope": 5.25,
    "stallDeg": 16,
    "efficiency": 0.81,
    "trimRad": 0.066
  },
  "reference": {
    "lengthM": 29.79,
    "heightM": 11.84,
    "engines": "4 \u00d7 3,424 kW turboprop",
    "blades": 8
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
  "cockpit": {
    "panel": "InstrumentPanel",
    "eye": "PilotEye",
    "telemetryModule": "../instruments.mjs",
    "textureSize": [
      2160,
      500
    ],
    "seat": "left",
    "eyeXYZ": [
      -0.645,
      1.19,
      -7.08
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
 const m=p.physics,start=m.airStart||34
 return {p,rampOpen:false,ramp:0,door:0,rampRad:0,throttles:[.46,.46,.46,.46],skisDown:!!m.skiGear,skiLift:0,propRPM:[970,970,970,970],engineKW:[0,0,0,0],gear:(m.jet||m.transport)?0:1,gearTarget:(m.jet||m.transport)?0:1,spoilers:0,mach:0,n1L:56,n1R:56,powerL:.19,powerR:.19,atIntegral:.19,prop:0,e:0,n:0,h:height,yaw:0,roll:0,pitch:m.trimRad,v:start,vz:0,velocity:[0,start,0],rates:[0,0,0],
  power:m.jet?.19:m.transport?.46:.52,rpm:m.jet?0:m.transport?970:1740,flowLph:0,fuelL:m.tankL,mass:p.mass,contact:false,status:'Flying',crashed:false,wind:[0,0,0],
  rollTrim:0,rudderTrim:0,stick:{roll:0,pitch:0,yaw:0,flaps:0},wheels:{WheelNose:0,WheelL:0,WheelR:0,TailWheel:0},skis:{SkiL:0,SkiR:0,TailSki:0},alpha:0,beta:0,load:1}
}
// Return basis in east, north, up order. Positive bank lowers the right wing.
function axes(s){
 const a=sin(s.yaw),b=cos(s.yaw),c=cos(s.pitch),d=sin(s.pitch),u=cos(s.roll),v=sin(s.roll);
 return [[a*c,b*c,d],[b*u+a*d*v,-a*u+b*d*v,-c*v],[b*v-a*d*u,-a*v-b*d*u,c*u]];
}
// Coordinates for dynamics are forward, right, DOWN. Rendering and probes use FRU.
function station(s,q){
 const [x,y,z]=q.fru
 if(q.role==='ramp'){
  const a=s.rampRad
  return [-7+(x+7)*cos(a)-(z+1.31)*sin(a),y,1.31-(x+7)*sin(a)-(z+1.31)*cos(a)]
 }
 if(q.role==='wheel'&&(s.p.physics.jet||s.p.physics.transport))return [x,y,-z-(s.p.physics.gearTravel||1.16)*(1-s.gear)]
 if(q.role!=='ski')return [x,y,-z]
 const key=q.name.startsWith('tail')?'TailSki':'Ski'+q.name[0],a=s.skis[key]
 const [,h,b]=s.p.rig[key].pivot
 return [-b+(x+b)*cos(a)-(z-h)*sin(a),y,-h-(x+b)*sin(a)-(z-h)*cos(a)-(s.p.physics.skiGear?2*(1-s.gear)+s.skiLift:0)]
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
 return {PropellerRad:s.prop,rpm:s.rpm,...s.stick,...s.switches,autoThrottle:!!s.autoThrottle,...(s.p.physics.transport?{rampOpen:s.rampOpen,ramp:s.ramp,door:s.door,CargoRampRad:s.rampRad,throttles:s.throttles,propRPM:s.propRPM,gear:s.gear,spoilers:s.spoilers,skisDown:s.skisDown,skiLift:s.skiLift,throttleL:s.powerL,throttleR:s.powerR,WheelNoseMps:s.wheels.WheelNose}:{}),...(s.p.physics.jet?{gear:s.gear,spoilers:s.spoilers,n1L:s.n1L,n1R:s.n1R,throttleL:s.powerL,throttleR:s.powerR,WheelNoseMps:s.wheels.WheelNose}:{}),rollTrim:s.rollTrim,rudderTrim:s.rudderTrim,steering:s.stick.yaw,throttle:s.power,WheelLMps:s.wheels.WheelL,WheelRMps:s.wheels.WheelR,TailWheelMps:s.wheels.TailWheel,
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
 s.switches={spoilersArmed:input.spoilers!==false,ignition:input.ignition!==false,ignitionL:input.ignitionL!==false,ignitionR:input.ignitionR!==false,brake:!!input.brake,trim:input.trim||0}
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
  let kw=0,left=0,right=0
  if(m.jet||m.transport){
   s.mach=V/sqrt(1.4*287.05*(center.temperature||max(216.65,288.15-.0065*s.h)))
   if(input.gearDown!==undefined&&(!s.contact||input.gearDown))s.gearTarget=input.gearDown?1:0
   s.gear+=clamp(s.gearTarget-s.gear,-t/4,t/4)
   const deploy=s.contact&&s.power<.3&&input.spoilers!==false&&V>12
   s.spoilers+=clamp((deploy?1:0)-s.spoilers,-t*2,t*2)
  }
  let propYaw=0
  if(m.transport){
   // Sequence the upper door before lowering the ramp. Reverse in the opposite order.
   if(typeof input.rampOpen==='boolean')s.rampOpen=input.rampOpen
   const approach=(v,goal,rate)=>v+clamp(goal-v,-t*rate,t*rate)
   if(s.rampOpen||s.ramp===0)s.door=approach(s.door,+s.rampOpen,.5)
   s.ramp=approach(s.ramp,+(s.rampOpen&&s.door===1),.25)
   const foot=samples[pts.findIndex(p=>p.role==='ramp')]
   const level=Math.atan2(1.13,3.35)
   const gap=(s.h-foot.ground-7*F[2]+1.31*D[2]-.065)/hypot(3.35,1.13)
   const angle=level+(s.contact?Math.asin(clamp(gap,-.2,.43))-s.pitch:0)
   s.rampRad=approach(s.rampRad,s.ramp*angle,.23)
   if(m.skiGear){
    if(input.skisDown!==undefined&&(!s.contact||hypot(...s.velocity)<1))s.skisDown=!!input.skisDown
    s.skiLift+=clamp((s.skisDown?0:.38)-s.skiLift,-t*.23,t*.23)
   }
   s.flowLph=0
   for(let j=0;j<4;j++){
    const side=j<2?'L':'R',on=running&&input['ignition'+side]!==false&&input['ignition'+(j+1)]!==false
    const throttle=clamp(input['power'+(j+1)]??input['power'+side]??s.power,0,1)
    s.throttles[j]=throttle
    const i=pts.findIndex(x=>x.name==='Engine'+(j+1)),pt=pts[i],env=samples[i]
    const airspeed=max(0,dot(sub(s.velocity,env.localWind||wind),F))
    const lapse=clamp(env.airDensity/1.225,.08,1.1)**.77
    s.propRPM[j]=mix(s.propRPM[j],on?min(1020,680+throttle*740):0,1-exp(-t*1.45))
    const shaft=s.engineKW[j]=mix(s.engineKW[j],on?m.maxKW*.25*lapse*(.013+.987*throttle):0,1-exp(-t*1.12))
    const thrust=shaft*820/hypot(airspeed,820*m.maxKW/p.thrust)*min(1,s.propRPM[j]/880)
    kw+=shaft;propYaw-=pt.fru[1]*thrust
    if(j<2)left+=thrust;else right+=thrust
    if(on)s.flowLph+=75+.302*shaft
   }
   for(const side of ['L','R'])s['power'+side]=clamp(input['power'+side]??s.power,0,1)
   s.rpm=s.propRPM.reduce((a,b)=>a+b,0)/4;s.thrustL=left;s.thrustR=right
  }else if(m.jet){
   s.autoThrottle=!!input.autoThrottle&&running&&!s.contact
   if(s.autoThrottle){
    const error=clamp(input.targetMps??105,65,217.22)-V
    s.atIntegral=clamp(s.atIntegral+.0035*error*t,0,1)
    s.power=clamp(s.atIntegral+.035*error,0,1)
   }else s.atIntegral=s.power
   for(const side of ['L','R']){
    const on=running&&input['ignition'+side]!==false
    const throttle=clamp(s.autoThrottle?s.power:input['power'+side]??s.power,0,1)
    s['power'+side]=throttle
    const key='n1'+side,goal=on?22+78*sqrt(throttle):0
    s[key]=mix(s[key],goal,1-exp(-t*(s[key]<goal?.58:.9)))
    const engine=samples[pts.findIndex(q=>q.name===side+'Engine')]
    const lapse=clamp(engine.airDensity/1.225,.05,1.18)**.94*clamp(1-.45*s.mach,.48,1)
    const thrust=on?p.thrust*.5*lapse*(.032+.968*max(0,(s[key]-22)/78)**2):0
    if(side==='L')left=thrust;else right=thrust
   }
   s.thrustL=left;s.thrustR=right
   s.flowLph=(left+right)*.068+(left>0?27:0)+(right>0?27:0)
  }else{
   s.rpm=mix(s.rpm,running?700+2000*s.power:0,1-exp(-t*3))
   kw=running?m.maxKW*ratio*(.012+.988*s.power)*min(1,s.rpm/(700+2000*s.power)):0
   s.flowLph=running?2+kw*.356:0
   s.prop=(s.prop+s.rpm*t*PI/30)%(2*PI)
  }
  s.fuelL=max(0,s.fuelL-s.flowLph*t/3600);s.mass=p.mass-(m.tankL-s.fuelL)*(m.fuelDensity||.72)
  const force=[m.jet||m.transport?left+right:kw*790/hypot(max(0,u),790*m.maxKW/p.thrust),0,0],mom=m.transport?[0,0,propYaw]:[0,-.89*(left+right)*max(0,1-V/50),2.215*(left-right)]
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
   const CL=(1-.65*s.spoilers)*mix(.94*sin(2*a),linear,exp(-excess*5.5))
   const CD=p.cd+(m.transport?.012*s.ramp+.005*s.door+.021*s.gear+.13*s.spoilers:m.jet?.023*s.gear+.14*s.spoilers+2.1*max(0,s.mach-.69)**2:0)+.09*cmd.flaps**2+CL*CL/(PI*ar*m.efficiency)+1.45*sin(excess)**2
   const pressure=.25*samples[i].airDensity*A*(max(0,vx)**2+vz*vz)
   const lift=pressure*CL,drag=pressure*CD
   // Resolve lift and drag in the section's relative flow. Use a CG-height aerodynamic reference.
   load([0,at[1],0],[lift*sin(a)-drag*cos(a),0,-lift*cos(a)-drag*sin(a)])
  }
  if(u<0)force[0]+=rho*A*.4*u*u
  const ti=pts.findIndex(v=>v.role==='tail'),tail=localAir(ti,station(s,pts[ti]))
  const tailAlpha=Math.atan2(tail[2],max(3,tail[0])),tailBeta=Math.atan2(tail[1],max(3,tail[0]))
  const tailQ=.5*samples[ti].airDensity*(V*V+(m.jet?0:kw/m.maxKW*145))
  force[1]-=q*A*.36*beta
  force[0]-=q*A*.65*beta*beta
  mom[0]+=q*A*b*(-.08*beta-.18*P*b/max(10,2*V)+.05*Y*b/max(10,2*V))
  mom[1]+=tailQ*A*c*(.65*cmd.pitch+.32*(input.trim||0)-.91*(tailAlpha-m.trimRad)-(m.jet?.022:.09)*cmd.flaps-7*Q*c/max(12,2*V))
  mom[2]+=tailQ*A*b*(.135*tailBeta+.063*clamp(cmd.yaw+s.rudderTrim*.2,-1,1)-.17*Y*b/max(12,2*V))
  s.load=-force[2]/(s.mass*g)
  if(p.id==='lynx'||m.skiGear)for(const [key,letter] of skiPairs){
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
   if((role==='wheel'||role==='ski')&&s.gear<.99)continue
   if(m.skiGear&&((role==='ski'&&s.skiLift>.16)||(role==='wheel'&&s.skiLift<=.16)))continue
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
    s.crashed=true;s.propRPM.fill(0);s.n1L=s.n1R=0;s.rpm=0;s.flowLph=0;return
   }
   touching=true
   const nose=pt.name==='Nose'||pt.name.startsWith('tail')&&m.skiGear,tail=pt.name==='tail'||nose,ski=role==='ski'
   const steering=tail?(nose?.55:-.61)*cmd.yaw:0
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
    const fraction=tail&&ski&&m.skiGear?.06:tail?.12:ski?.25:.5
    N=clamp(s.mass*fraction*(158*pen-16*vn),0,s.mass*g*3)
    fx=-N*((ski?.055:.021)+(input.brake?(ski?.12:.45):0))*Math.tanh(speed*3)
    fy=-N*(ski?.3:.72)*Math.tanh(slip*1.7)
    if(!ski){
     const key=nose?'WheelNose':tail?'TailWheel':'Wheel'+pt.name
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
    s.mass=p.mass-(p.physics.tankL-s.fuelL)*(p.physics.fuelDensity||.72);
    initial=false
    const h=samples[0].water?.height??samples[0].ground
    if(start==='surface'){
     s.gear=s.gearTarget=1;s.n1L=s.n1R=22;s.pitch=p.id==='kestrel'?.209:p.id==='lynx'?.182:0
     s.h=max(...offsets(s).map((o,i)=>(samples[i].water?.height??samples[i].ground)-o[2]))+.01
     s.velocity=[0,0,0];s.power=0;s.rpm=p.physics.jet?0:700;s.v=hypot(...wind)
    }else{
     s.h=h+height;s.velocity=[s.v*sin(heading)+wind[0],s.v*cos(heading)+wind[1],wind[2]]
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
 return {close,reset,setFuel(liters){if(!Number.isFinite(liters))throw TypeError('Expected litres');s.fuelL=clamp(liters,0,p.physics.tankL);s.mass=p.mass-(p.physics.tankL-s.fuelL)*(p.physics.fuelDensity||.72)},get state(){return s},get waiting(){return waiting}};
}
globalThis.BushPlanes={fleet,mount,axes,offsets,advance,spawn,keyboard,rigInputs};
})();