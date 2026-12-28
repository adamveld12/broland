# One bush airframe, three landing gear sets

Use **models/tandem.glb** with **tandem.mjs** for a single downloaded plane. The shared cabin, exterior, instruments, controls and lights exist once. The three named gear groups include contact markers. The wheel group starts at unit scale. The other two groups start at zero scale for compatibility with viewers that do not support visibility metadata. Preserve those nodes on import. The additional standalone GLBs are ready-to-load exports for projects already using a model per ID.

| ID | Mount | Surface | Samples | Active triangles |
| --- | --- | --- | ---: | ---: |
| kestrel | Mount_kestrel | Wheels on ground | 11 | 19,688 |
| lynx | Mount_lynx | Skis on ground | 13 | 19,260 |
| osprey | Mount_osprey | Floats on water | 16 | 19,524 |

The complete GLB contains 13,562 exterior triangles including all gear, plus 9,526 cabin triangles. The combined 23,088 count includes inactive nodes. Each standalone preset has the same fuselage and cockpit. The lab loads the matching preassembled configuration for single-file downloads. The ZIP includes the modular master.

## Using the shared asset

```js
import { addTandem } from './tandem.mjs'

const cmd = { power: 0.52, pitch: 0, roll: 0, yaw: 0, flaps: 0,
  trim: 0, rollTrim: 0, rudderTrim: 0, ignition: true, brake: false }
const rig = { nav: true, taxi: false, landing: false, strobe: false, doorOpen: false }
const plane = await addTandem({
  THREE, loader, scene, sim: window.broland.sim,
  id: 'kestrel', start: 'air', controls: () => cmd,
  airframeInput: () => rig
})

// Later, select one configuration at a time.
plane.switchGear('lynx', 'air')
// For a water start, position the camera near open water and set power to idle.
cmd.power = 0
plane.switchGear('osprey', 'surface')
// Call plane.close() when unloading.
```

A change of gear reuses the loaded mesh and releases the old step and probe. The aircraft respawns under the current camera with the remaining fuel. The flight, cockpit and airframe properties then refer to the new bindings. Use the switch as a hangar action. The lab also restarts the scenario with its selected tank setting. For independent physics use selectGear(mesh, id) from tandem.mjs before binding the rig. It returns the active config. Dispose existing bindings before switching. Sample only that config's points and reset the probe when changing the point list. The common points occupy indices 0 through 7. The remaining indices are unique to the mount. The separate models/tandem.json mirrors Aircraft.extras.kits. No other aircraft's probe list should be combined with the active kit's list.

## Cockpit and rig

PilotEye is in the front seat on the centerline. The two-seat side-by-side aircraft elsewhere in the fleet use a left-seat camera. To display the loaded camera use plane.cockpit.eye, set its aspect ratio and call updateProjectionMatrix. The lab uses the same eye positions for Cockpit. Its Controls view is a separate inspection angle. Cabin opens the split door and temporarily omits the right lift struts in the inspection render. All struts remain in the GLB.

- The two upholstered seats have frames, lap and shoulder restraints, and buckles. The rear station has its own stick, throttle and pedals. The baggage bag, tubular frame, floorboards, trim and breaker panel are static.
- Stick and StickRear receive pitch and roll. Throttle and ThrottleRear share throttle. PedalL, PedalR, RearPedalL and RearPedalR use yaw. CabinTrim and CabinFlap drive the trim wheel and flap handle.
- Door and Window rotate separately around local Z. Use doorOpen or supply DoorRad and WindowRad for exact angles. Their viewing animation has no aerodynamic effect.
- Propeller uses PropellerRad or integrates rpm in the standalone mixer. Each wheel uses signed axle speed. The two main skis pitch independently from their front and rear heights. The tail ski follows the pitch model. Float stations use surface rise, normal and water velocity.
- The eight switch channels are nav, strobe, taxi, landing, ignition, brake, flaps and trim. The same controls drive the labeled 3D handles. The lab wires switch clicks to flight commands and visual state. In a host renderer raycast the switch handles and route their extras.switch values to your input state.
- InstrumentPanel is a 1440 × 640 live texture. The eight analog gauges report true airspeed, attitude, altitude, fuel remaining, RPM, heading, vertical speed and consumption. The host paints the instruments through bindCockpit. GLB-only viewers show the baked panel.
- For independent playback use SurfaceCheck, CockpitControls, PropSpin, SwitchCheck, CabinAccess, WheelRoll or SkiPitch as appropriate. Stop preview clips before applying the procedural mixer. Lighting is driven by the live adapter.

## Proportions and assumptions

The geometry is an original approximation based on the supplied photographs and the dimensioned three-view on printed page 4 of the [archived information manual](https://supercubproject.com/downloads/PA-18_Information_Manual.pdf#page=7). The drawing gives a span of 35 ft 2½ in and length of 22 ft 7 in. These convert to 10.7315 m and 6.8834 m. The model uses a 1.60 m main chord and 1.88 m propeller. The airframe dimensions exclude float overhang. The engine rating is 150 hp, about 111.9 kW, with a nominal 36 US gallon tank. The controls, panel and interior are a composite of the references. The tundra tires, skis, float dimensions and attachment hardware are modeled estimates.

Mass, drag, inertias, tire friction, snow support, float planing and engine response are game parameters. The Osprey and Lynx full-fuel masses represent assumed example loads. Terrain samples do not provide snow depth. No deformable snow, water rudder, individual suspension kinematics or certified flight data is included. The simulation has no flight-test validation.
