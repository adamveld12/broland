# Geometry audit

Counts are actual triangles in the exported glTF primitives. Exterior includes the entire airframe, gear, fans or propeller, glass, lights and control surfaces. Cockpit includes the Cabin and CabinBacks meshes, InstrumentPanel, individual switch meshes, stick or yoke, and throttle levers. Wheels are a subset of the exterior column. No LOD assumptions or hidden-node discounts are used.

| Aircraft ID | Exterior | Cockpit | Wheels within exterior | Total |
| --- | ---: | ---: | ---: | ---: |
| kestrel | 10,162 | 9,526 | 1,452 | 19,688 |
| osprey | 9,998 | 9,526 | 0 | 19,524 |
| lynx | 9,734 | 9,526 | 0 | 19,260 |
| veyra | 9,668 | 5,162 | 540 | 14,830 |
| torren | 10,400 | 12,802 | 888 | 23,202 |
| torrenpolar | 10,960 | 12,792 | 888 | 23,752 |
| tandem (all kits) | 13,562 | 9,526 | 1,452 | 23,088 |

The tandem row includes all three gear kits even when two are stowed. Count either the master or the selected export for your rendering budget. All common geometry is stored once in the master. The side door and its window are counted in exterior. Interior includes seats, both sets of controls, pedals, hardware, switches and the gauge surface.

The wheel kit uses 1,452 triangles for the two mains and tailwheel. The jet has 540 wheel triangles. Each transport uses 888 wheel triangles. The transports keep their independent cargo door and ramp rigs.

Run node mesh-budget.mjs for the complete audit. Counts are measured in triangles, independent of draw calls, lighting, animation channels and gauge texture refresh cost. Run python check-clearance.py with NumPy to check the neutral cockpit geometry on the three side-by-side aircraft.
