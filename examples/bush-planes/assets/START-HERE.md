# Broland bush aircraft • Flight dynamics edition

Give the developer this entire directory. Each GLB includes its geometry, actuator pivots, probe locations, cockpit camera, static panel artwork and configuration. The included JavaScript supplies live physics, gauge painting, lighting and rig animation.

| Aircraft | Surface gear | Stations | Full mass | Tank | Rated output |
| --- | --- | ---: | ---: | ---: | ---: |
| Kestrel | Tundra tires and steerable tailwheel | 10 | 690 kg | 115 L | 115 kW |
| Osprey | Twin floats | 15 | 1,420 kg | 225 L | 240 kW |
| Lynx | Two main skis and tail ski | 12 | 910 kg | 150 L | 150 kW |

All three are fictional. The performance and handling estimates are for simulation. They have no flight-test calibration. See FLIGHT-MODEL.md for equations, simplifications and test coverage.

## Try it offline

Open index.html. The dashboard starts with simulated conditions and a 34 m/s air start. You can change aircraft in the header.

1. Select Controls and move the stick and throttle sliders. Center returns stick and rudder to neutral. The aircraft keeps its momentum. Trim and flaps stay where you set them. Use Reset trim to zero pitch, roll and rudder trim together. Small positive roll or rudder trim inputs bias the aircraft right. These settings do not hold a bank angle or heading.
2. Choose Cockpit for the gauges. Change Set tank level to 10% for the warning or 0% for a power-off glide. Fuel in the tank, consumption and RPM are shown in the sidebar. Setting the level adds or removes fuel immediately. With ignition enabled the engine restarts when fuel returns.
3. Select Surface start for a ground or water departure. Turn on the engine if needed, leave the brake released and increase throttle. Choose Gear to watch the tires or skis and Overview to see the entire aircraft. Surface start sets idle. Air start sets 52% power. Both clear control and trim inputs.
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

For another renderer import bush-planes.js for its side effect and call globalThis.BushPlanes.mount with sim, id, controls and render. The render callback receives position, forward, right, up, state, frame, samples, step and elapsed. Use BushPlanes.rigInputs(state) to drive the rig and fromFlight(state) from instruments.mjs for gauges. Keep the camera near the aircraft. Reset or re-anchor for long trips. The flight object exposes state, waiting, setFuel(litres), reset() and close().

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

The lamp meshes use emissive materials. The Three.js binding adds a warm 15° downward taxi beam and two 6° downward landing beams. Custom planet shaders must support lighting or consume the lit flags directly. Pass {beams:false} to bindAirframe to disable the spotlights. GLB inspection clips include SurfaceCheck and CockpitControls, plus WheelRoll and TailSteer or SkiFlex where fitted. Stop clip playback before driving the same nodes with code.

## Instruments and panel hooks

Send a complete first telemetry sample, then partial updates. The panel retains omitted channels.

```js
panel.update({
  airspeedMps: 34, altitudeM: 120, verticalSpeedMps: 1.2,
  headingRad: 0.8, pitchRad: 0.06, bankRad: -0.12, rpm: 1900,
  throttle: 0.6, fuelL: 88, capacityL: 150, flowLph: 34
})
```

Airspeed is true airspeed. Altitude is MSL. Attitude uses radians, positive nose up and right wing down. The altimeter reads feet and the digital strip reads metres. Fuel is in litres, flow in litres per hour. The warning starts at 15%. The fuel display reads actual remaining quantity while Set tank level is a load command. A generic GLB viewer shows the static artwork. For another renderer call paintPanel(canvas, telemetry, config), using a 1440 × 640 sRGB unlit texture with glTF UV orientation.

In the preview use window.BushCockpit.update({fuelL:12,capacityL:115}) or the bush-plane-telemetry CustomEvent on that window. Use window.BushAirframe.update({nav:true,strobe:true,throttle:0.8,roll:0.25}) for rig overrides. Both expose read() and reset(). Overrides do not change fuel or forces.

## Coordinates and probes

Read config from the matching models/*.json or Aircraft.extras.broland. With GLTFLoader use aircraft.getObjectByName('Aircraft').userData.broland. GLB local axes are +X right, +Y up and −Z forward. The host rotation columns are right, up and negative forward. Rotate Propeller around local Z. Preserve scale, origin, PilotEye, InstrumentPanel and probe nodes when importing.

Each probe has an index and neutral coordinates [forward,right,up] in fru and [right,up,aft] in xyz. The built-in adapter rotates ski points about their hinges. If using probes.mjs directly, pass {position,forward,right,up,skis} to worldPoints(config, pose), with skis containing SkiL, SkiR and TailSki relative angles in radians. The GLB marker nodes describe the neutral rest pose. Use attachProbes(sim,config,getPose,onSamples) only with an external dynamics loop. Call the returned function on removal.

The three rigs use 37 of the shared 128 probe slots. Three.js and the planet engine are host dependencies. The preview embeds all needed assets. The supplied tests use mock samples and a mock scene binding. Verify live timing, terrain, cameras, UV orientation, exposure and light projection in the actual renderer.
