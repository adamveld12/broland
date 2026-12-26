# Broland cockpit handoff

Open index.html for the standalone cockpit preview. Select Kestrel, Osprey or Lynx. Throttle, bank and vertical speed drive the local flight model. The view through the windshield is illustrative, including when connected. Use Overview to inspect the aircraft and its probes.

## Integrate an aircraft with existing telemetry

Load the GLB from models/ with your existing glTF loader. Each file embeds its own instrument artwork, PilotEye camera, InstrumentPanel mesh, seats, controls, probe nodes and configuration. A generic model viewer displays a still panel. The JavaScript module repaints the panel from telemetry. Keep instruments.mjs with your app.

```js
import { bindCockpit } from './instruments.mjs'
const gltf = await loader.loadAsync('./models/osprey.glb')
scene.add(gltf.scene)
const cockpit = bindCockpit(THREE, gltf.scene)

// Call when your aircraft simulation produces a sample.
function onTelemetry(sample) {
  cockpit.update(sample)
}
onTelemetry({
  airspeedMps: 38, altitudeM: 850, verticalSpeedMps: 1.7,
  headingRad: 1.57, pitchRad: 0.06, bankRad: -0.21,
  rpm: 2250, throttle: 0.76
})

// Optional pilot camera. Keep its parent attached to the aircraft.
const camera = cockpit.eye
camera.aspect = canvas.clientWidth / canvas.clientHeight
camera.updateProjectionMatrix()
renderer.render(scene, camera)
// On removal call cockpit.dispose() and dispose your model resources.
```

Use a browser with Canvas 2D and a modern Three.js. A different renderer can use paintPanel(canvas, telemetry, config) from the same module and upload the canvas as the InstrumentPanel color texture with glTF UVs. Use a 1440 × 640 canvas, sRGB color, no vertical flip and unlit shading. The gauges share a single texture. The controls and seats are static geometry.

| Input | Convention | Display |
| --- | --- | --- |
| airspeedMps | True airspeed, m/s | Knots |
| altitudeM | Metres above mean sea level | Feet on dial, metres on display |
| verticalSpeedMps | Positive up | m/s |
| headingRad | Clockwise from true north | Degrees |
| pitchRad | Positive nose up | Horizon and degrees |
| bankRad | Positive right wing down | Horizon and degrees |
| rpm | Engine revolutions per minute | RPM |
| throttle | Fraction 0 to 1 | Percent |

Call update with a full sample first, then partial updates as needed. Unspecified or nonfinite fields retain their previous values. Initial values are zero. Send zero explicitly to clear a channel. Dial pointers saturate at the scale ends. Colored ranges are illustrative. In the supplied flight simulation RPM is an estimate of 700 + 2000 × throttle, or zero after a crash. The sim API supplies environmental samples. Your aircraft simulation or engine model supplies actual flight and engine telemetry.

## Test the standalone panel

In the console of index.html, call window.BushCockpit.update({rpm:2400, altitudeM:550}) or dispatch a CustomEvent named bush-plane-telemetry on that window with a telemetry object in detail. BushCockpit.read() returns the merged readings. BushCockpit.reset() restores the simulated feed. Overrides persist until cleared, recentered or switched to another plane. Overrides change the instruments and preview horizon only. The dashboard metrics continue to show the flight model.

## Optional Broland examples

Serve this directory on the Broland origin. Choose one path to avoid duplicate probes.

- With an existing aircraft simulation, use bindCockpit above and the probe helper below. Update the aircraft transform and propeller rotation in your own loop.
- To try the included assisted flight model, import addPlane from three-example.mjs and call await addPlane({THREE, loader, scene, id:'kestrel'}). It uses window.broland.sim. Use arrow keys to bank and pitch, W/S for throttle and B to brake. Call the returned object's close() on teardown.
- To drive a host scene from the dashboard, call await followPanel({THREE, loader, scene}) from three-example.mjs inside the host. Open index.html in a same-origin iframe or popup with an opener. Connect Broland reads sim from that host. The panel emits bush-plane-pose events with detail.telemetry and the aircraft pose, and bush-plane-stop on disconnect. The host receiver applies both the pose and gauge updates. Call close() on teardown.

The helpers expect a planet-fixed scene in metres. For rebased scenes pass origin as a function returning the current planet-frame origin array. The host controls camera selection and rendering. Test with node test.cjs and node verify.mjs. Live Broland and Three.js rendering still need testing inside the target app.

## Models and stations

| Model | Gear | Probe count |
| --- | --- | --- |
| kestrel.glb | Tundra tires | 10 |
| osprey.glb | Twin floats | 15 |
| lynx.glb | Skis | 12 |

Each GLB stands alone. The Aircraft node's extras.broland object matches its sibling JSON file. With Three.js GLTFLoader read gltf.scene.getObjectByName('Aircraft').userData.broland. Use either source once. Empty child nodes named probe_XX_* mark the same stations. Avoid optimizers that strip empties or extras.

## Transform

All lengths are metres. Apply pose to Aircraft or the imported scene once. Local +X is right, +Y up and −Z forward. Set the rotation matrix columns to right, up, negative forward. For a floating origin subtract the scene origin only when rendering. Feed full planet-centered coordinates to sim.probe. Propeller spins around its local Z axis. The origin lies on that axis. Keep probes fixed to Aircraft.

Each point has a zero-based index, role, node name, fru [forward,right,up] and equivalent xyz [right,up,aft]. At zero heading and level attitude, forward is north and right is east. A point [f,r,u] then maps to frame.point(r,f,u) relative to the frame origin. Do not recenter or normalize the mesh.

## Sampling

Use probes.mjs from the host. Pass a config from the GLB or JSON. Provide getPose(step) returning {position,forward,right,up} in planet-fixed axes, with unit directions. Reset host state on step.jumped before returning that pose.

```js
import { attachProbes } from './probes.mjs'
const detach = attachProbes(window.broland.sim, config, getPose, (samples, step, pose) => {
  if (step.paused || !step.dt) return
  // Consume samples[i] with config.points[i] here, in the same frame.
  // Use step.dt for flight integration.
})
// Call detach() before unloading or replacing this aircraft.
```

If you already own a probe, import worldPoints(config,pose) instead and sample once per step. The helper waits for all samples to be ready. Objects are reused. Keep indices stable, stay close to the camera, and budget 37 points for all three aircraft together out of 128 shared slots.

## Station semantics

- air, lift and tail are representative air sampling locations. Read wind and airDensity. These stations are not contact points.
- wheel, ski and float mark underside contacts. Compare the world height of each station to ground or water.height. Water may be null on land. Use water.rise and water.velocity for float response. The API does not report snowpack.
- strike marks wingtip locations and the lowest point of the propeller sweep in body coordinates. These are approximate clearance tests, not full collision volumes.
- span is nominal wing span excluding navigation lights. mass is kg, area m², thrust N and cd dimensionless. Flight parameters are illustrative estimates for fictional aircraft. No certified performance data or inertia tensors are supplied.

Acceptance check: at heading zero the nose faces north and the R wing points east. Confirm marker alignment, prop rotation, correct ground versus water contacts, pause, jump recovery and probe cleanup in the real host.
