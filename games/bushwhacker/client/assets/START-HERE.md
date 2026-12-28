# Broland aircraft • Flight dynamics edition

Start with **TANDEM.md** and **models/tandem.glb** for the new swappable bush plane. Use **tandem.mjs** to load the shared airframe once, then switch among wheels, skis and floats. The individual GLBs preserve existing per-ID loading.

Give the developer this entire directory. Each GLB includes its geometry, actuator pivots, probe locations, cockpit camera, static panel artwork and configuration. The included JavaScript supplies live physics, gauge painting, lighting and rig animation.

| Aircraft | Surface gear | Stations | Full mass | Tank | Rated output |
| --- | --- | ---: | ---: | ---: | ---: |
| Kestrel | Tundra tires and steerable tailwheel | 11 | 794 kg | 136.27 L | 111.9 kW |
| Osprey | Twin floats | 16 | 850 kg | 136.27 L | 111.9 kW |
| Lynx | Two main skis and tail ski | 13 | 813 kg | 136.27 L | 111.9 kW |
| Veyra S2 | Retractable tricycle | 14 | 5,035 kg | 1,785 L | 2 × 9.12 kN |
| Torren T4 | Tandem mains, twin nose wheels | 21 | 67,000 kg | 25,500 L | 4 × 3,505 kW |
| Torren T4 Polar | Retractable skis and wheels | 27 | 68,000 kg | 25,500 L | 4 × 3,424 kW |

All six aircraft use fictional names. The performance and handling estimates are for simulation. They have no flight-test calibration. See FLIGHT-MODEL.md for equations, simplifications and test coverage.

## Migrating existing integrations

The fleet order is unchanged. Update saved IDs, model URLs and any hard-coded aircraft comparisons with this map. The asset basename matches the ID for the GLB, JSON and PDF. Use the entire matching bundle so textures, switches and gauges stay synchronized.

| Zero-based index | Aircraft | ID |
| --- | --- | --- |
| 3 | Veyra S2 | veyra |
| 4 | Torren T4 | torren |
| 5 | Torren T4 Polar | torrenpolar |

Indices 0 to 2 keep the IDs kestrel, osprey and lynx. Old branded IDs have no alias. Existing control and telemetry field names are unchanged. Refresh all three bush point lists from this release. Each has a new belly station and a new landing gear layout. The jet adds StickR and a second UV region within InstrumentPanel.

## New in this build

The lab opens on Kestrel. Use Wheels, Skis or Floats to change kits. Choose Cabin for the tandem seats, Cockpit to fly or Switches to inspect the toggles. Selecting Veyra S2 or either Torren opens the left-seat view. For either transport, select it from the fleet menu, then choose Surface start, then Cargo and Open ramp to see ground deployment. In Cockpit or Switches, the red RAMP toggle commands the same sequence. See VEYRA.md for the Veyra S2’s twin-engine model, instrument data, simulation limits and published reference figures. MESH-BUDGET.md gives measured exterior, cockpit and wheel counts for all six planes. Open specs/ for a printable PDF per aircraft. The preview reads the triangle counts directly from the selected GLB.

See TORREN.md for the four-engine controls and ski mode. Both transports use paired ENG L and ENG R switches plus GEAR. The J adds SPLR to arm spoilers. The LC adds SKI to request skis or wheels. Select Surface start and Gear to inspect the mechanism.

Select **Switches** to click the modeled controls. NAV, STRB, TAXI and LAND operate the four lighting circuits. IGN and BRK control ignition and braking. FLAP cycles flap settings in 5° steps. TRIM increments pitch trim by 5%. Shift-click reverses the flap or trim step. Use the trim sliders or Reset trim for direct adjustment. The jet adds ENG L, ENG R, GEAR and AT. In the preview the switch bank is also clickable in Cockpit and Controls views. The host can raycast the named nodes and dispatch the matching command to its own controls.

The rig exposes SwitchNav, SwitchStrobe, SwitchTaxi, SwitchLanding, SwitchIgnition, SwitchBrake, SwitchFlaps and SwitchTrim. The jet also has SwitchIgnitionL, SwitchIgnitionR, SwitchGear and SwitchAutoThrottle. The channel is stored in each node's extras.switch and the JSON rig entry. Set nav, strobe, taxi, landing, ignition, brake, flaps and trim through rig.update. Boolean handles rotate between ±0.68 rad. Flight controls drive the flap and trim levers. The larger rig includes gear travel and both engine switches. The SwitchCheck clip exercises the bank in generic viewers. Use a positive frame interval to animate from the previous pose.

## Try it offline

Open index.html. The dashboard starts with simulated conditions and a 105 m/s jet, 100 m/s transport or 34 m/s bush-plane air start. You can change aircraft in the header.

1. Select Controls and move the stick and throttle sliders. Center returns stick and rudder to neutral. The aircraft keeps its momentum. Trim and flaps stay where you set them. Use Reset trim to zero pitch, roll and rudder trim together. Small positive roll or rudder trim inputs bias the aircraft right. These settings do not hold a bank angle or heading.
2. Choose Cockpit for the gauges. Change Set tank level to 10% for the warning or 0% for a power-off glide. Fuel in the tank, consumption and RPM are shown in the sidebar. Setting the level adds or removes fuel immediately. With ignition enabled the engine restarts when fuel returns.
3. Select Surface start for a ground or water departure. Turn on the engine if needed, leave the brake released and increase throttle. Choose Gear to watch the tires or skis and Overview to see the entire aircraft. Surface start sets idle. Air start sets 19% jet power, 46% transport power or 52% piston power. Both clear control and trim inputs.
4. Switch Nav and Strobe independently. The port lens is red, starboard green. The white pair pulse together every 1.25 s. Taxi and landing lights have separate switches.
5. Run check cycles the visible parts. Change to Controls or Gear during the check. Airframe sliders override individual animations. Follow flight clears those overrides. Only the Flight controls section changes the physics. Pause the offline demo to freeze simulation time.

The preview uses local Canvas drawing, a synthetic horizon and simple synthetic ground, snow or waves. Connect Broland replaces the sample source and clock. The host renderer supplies the actual planet view and projected lighting.

## Integrate with Broland

Serve this folder on the host origin. Use one of these approaches per aircraft.

### A. Run the included flight model in your Three.js scene

Provide the existing Three.js namespace, GLTFLoader and planet scene. The host owns the camera and render loop.

```js
import { addPlane } from './three-example.mjs'

const cmd = { power: 0.52, roll: 0, pitch: 0, yaw: 0, trim: 0, rollTrim: 0, rudderTrim: 0,
              flaps: 0, brake: false, ignition: true }
const lamps = { nav: true, strobe: false, taxi: false, landing: false }

const plane = await addPlane({
  THREE, loader, scene, sim: window.broland.sim,
  id: 'kestrel', start: 'air', height: 120, heading: 0, fuelL: 90,
  controls: () => cmd,
  airframeInput: () => lamps,
  onPose({ state }, mesh) { /* update the host camera and HUD here */ }
})
// Mutate cmd and lamps in your input handlers.
plane.flight.setFuel(65)
const pilotCamera = plane.cockpit.eye
// Update pilotCamera.aspect and its projection matrix on resize.
// Call plane.close() to unregister the step and release the model.
```

The host scene is assumed to use rotating planet axes in metres. For rebased rendering supply origin as a callback returning the current ECEF origin array. Probe locations always use full planet coordinates. For a rotated or scaled scene map the basis and position in a custom renderer.

For another renderer import bush-planes.js for its side effect and call globalThis.BushPlanes.mount with sim, id, controls and render. The render callback receives position, forward, right, up, state, frame, samples, step and elapsed. Use BushPlanes.rigInputs(state) to drive the rig and fromFlight(state) from instruments.mjs for gauges. Keep the camera near the aircraft. Each retractable model requires a controls callback for gear and engine commands when running outside the preview. Reset or re-anchor for long trips. The flight object exposes state, waiting, setFuel(litres), reset() and close().

### B. Drive a scene from the dashboard

In Broland import followPanel from three-example.mjs and call await followPanel({ THREE, loader, scene }). Open index.html in a same-origin iframe or popup with an opener. Connect Broland discovers window.broland.sim in the current window, parent or opener. The panel emits bush-plane-pose with detail containing id, position, forward, right, up, prop, airframe, telemetry, elapsed and status. The receiver applies poses without allocating a second probe. Call its close() on teardown. A standalone file opened outside Broland remains in demo mode.

### C. Keep your own dynamics

```js
import { bindAirframe } from './airframe.mjs'
import { bindCockpit } from './instruments.mjs'

const { scene: aircraft } = await loader.loadAsync('./models/lynx.glb')
scene.add(aircraft)
const rig = bindAirframe(THREE, aircraft)
const panel = bindCockpit(THREE, aircraft)
function onFrame(step, actuators, telemetry) {
  if (step.jumped) rig.reset()
  rig.update(actuators, step.paused ? 0 : step.dt)
  panel.update(telemetry)
}
// Dispose rig and panel before releasing the model.
```

## Control and animation contracts

| Flight input | Range and sign |
| --- | --- |
| power | Absolute throttle 0–1. Without power, throttle is a signed rate command |
| roll, pitch, yaw | −1 to 1. Positive is right roll, pull back and right rudder |
| trim | −1 to 1, positive nose up |
| rollTrim | −1 to 1, up to ±3° differential aileron bias, positive rolls right |
| rudderTrim | −1 to 1, up to ±6° rudder bias, positive yaws right |
| flaps | 0–1, equivalent to 0–40° |
| brake, ignition | Booleans. Ignition defaults on |

The preview uses ±100% sliders. The controls callback and standalone rig accept normalized rollTrim and rudderTrim, which persist if omitted. Send zero to remove either bias. The cockpit stick and tailwheel steering still follow pilot input.

Use start 'air' or 'surface'. Height is initial clearance in metres and heading is radians clockwise from north. Without a controls callback use left/right arrows or A/D for roll, down/up for pull/push, Q/E for yaw, W/S to vary throttle and B for brakes. Sliders in the dashboard use percentages or degrees and are converted before calling the model.

The standalone rig accepts roll, pitch, yaw, flaps and **throttle** as actual positions. Here throttle is absolute 0–1. Use the model's rigInputs helper for the mapping. The Three.js binding exposes nodes, lights, update, apply, reset and dispose. Airframe parameters change animation only. Continuous inputs and light switches hold their last value until changed. Named surface angle and wheel speed overrides apply for a single update.

| Rig input | Behavior |
| --- | --- |
| roll, pitch, yaw | Differential ailerons ±22°, elevator ±25°, rudder ±30°. Stick moves in two axes |
| throttle, flaps | Lever sweeps 40° total, flaps 0–40° |
| nav, strobe, taxi, landing | Independent switches. Only nav defaults on |
| steering | Kestrel tailwheel ±35°. Positive means a right turn |
| groundSpeedMps | Signed fallback wheel travel speed, positive forward |
| WheelLMps, WheelRMps, TailWheelMps | Individual rolling speeds. WheelLRad, WheelRRad, TailWheelRad directly set axle angle |
| SkiLRad, SkiRRad, TailSkiRad | Lynx ski pitch relative to body, positive tip up, limited to −0.34 through +0.22 radians |

For precise surface angles use AileronLRad, AileronRRad, ElevatorLRad, ElevatorRRad, FlapLRad, FlapRRad and RudderRad. Positive local X lowers a trailing edge. Positive rudder moves its trailing edge right. For other engines use createAirframe(config).step(inputs, dt). Its output maps node names to local {x,y,z,lit} with YXZ Euler order. Preserve node translations. The named pivots and wheel radii are in config.rig.

The lamp meshes use emissive materials. The Three.js binding adds a warm 14–15° downward taxi beam and two 6° downward landing beams. Custom planet shaders must support lighting or consume the lit flags directly. Pass {beams:false} to bindAirframe to disable the spotlights. GLB inspection clips include SurfaceCheck and CockpitControls, plus WheelRoll, PropSpin, CabinAccess and SkiPitch where fitted. Stop clip playback before driving the same nodes with code.

## Instruments and panel hooks

Send a complete first telemetry sample, then partial updates. The panel retains omitted channels.

```js
panel.update({
  airspeedMps: 34, altitudeM: 120, verticalSpeedMps: 1.2,
  headingRad: 0.8, pitchRad: 0.06, bankRad: -0.12, rpm: 1900,
  throttle: 0.6, fuelL: 88, capacityL: 136.27, flowLph: 34
})
```

Airspeed is true airspeed. Altitude is MSL. Attitude uses radians, positive nose up and right wing down. The altimeter reads feet. The lab also reports metres. Fuel is in litres, flow in litres per hour. The warning starts at 15%. The fuel display reads actual remaining quantity while Set tank level is a load command. A generic GLB viewer shows the static artwork. For another renderer call paintPanel(canvas, telemetry, config), using an sRGB unlit texture sized by config.cockpit.textureSize (2160 × 750 for the jet, 2160 × 500 for transports and 1440 × 640 for the bush aircraft) with glTF UV orientation.

In the preview use window.BushCockpit.update({fuelL:12,capacityL:136.27}) or the bush-plane-telemetry CustomEvent on that window. Use window.BushAirframe.update({nav:true,strobe:true,throttle:0.8,roll:0.25}) for rig overrides. Both expose read() and reset(). Overrides do not change fuel or forces.

## Coordinates and probes

Read config from the matching models/*.json or Aircraft.extras.broland. With GLTFLoader use aircraft.getObjectByName('Aircraft').userData.broland. GLB local axes are +X right, +Y up and −Z forward. The host rotation columns are right, up and negative forward. Rotate Propeller around local Z on the three piston aircraft. Preserve scale, origin, PilotEye, InstrumentPanel and probe nodes when importing.

Each probe has an index and neutral coordinates [forward,right,up] in fru and [right,up,aft] in xyz. The built-in adapter rotates ski points about their hinges. If using probes.mjs directly, pass {position,forward,right,up,skis,gear,skiLift,rampRad} to worldPoints(config, pose), with skis containing SkiL, SkiR and TailSki relative angles in radians. The GLB marker nodes describe the neutral rest pose. Use attachProbes(sim,config,getPose,onSamples) only with an external dynamics loop. Call the returned function on removal.

The six rigs use 102 of the shared 128 probe slots. Three.js and the planet engine are host dependencies. The preview embeds all needed assets. The supplied tests use mock samples and a mock scene binding. Verify live timing, terrain, cameras, UV orientation, exposure and light projection in the actual renderer.
