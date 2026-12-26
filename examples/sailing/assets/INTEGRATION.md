# Boréal 47.2 · Broland integration · v3

## Explore offline

Open **index.html** in a WebGL browser. The file embeds the split-sail GLB, scripts and styles. No CDN, package install or server is needed for the demo. The initial sea and wind are synthetic. See the **Moving parts** section below. Select Full rig for the entire yacht, or use Cockpit, Deck, Overview and Profile for closer views. Drag to orbit, scroll or pinch to zoom, and shift-drag to pan. Heading is on the compass. The camera follows the boat's heading.

Start with 25% engine power and a 10° rudder angle. Center the rudder to stop commanding a turn. Switch the two sails independently. Adjust trim toward roughly half of the absolute apparent wind angle. Wind from directly ahead produces no sail drive. Demo Pause stops motion. Recenter resets motion and heading and keeps your controls.

## Use live Broland data

1. Serve this unpacked directory at **/boreal/** on the simulator's own origin. For example, an app serving a public directory at its root can use public/boreal/index.html. Match scheme, host and port. A file URL or a separate localhost port cannot see another window's API.
2. Open Broland at sea with the camera near the water. On that page, paste the contents of **open-panel.js** into its console, or load that script in the host page. It inserts a closable iframe. If your path differs, adjust frame.src in that script. An alternative from the same page is `window.open('/boreal/index.html','boreal')` with opener access enabled.
3. Check for **Broland · live**. If the API was initialized later, click Connect Broland. The live host owns pause and weather. The panel uses only sim.frame, sim.probe and sim.onStep. No simulator weather is modified. Recenter places the boat at sea level under the current camera. Switching to demo or unloading the panel stops sampling.
4. If your site blocks inline scripts, use the source files as permitted by your app's CSP or bundle them with your project. The standalone page uses inline JS and CSS. A blocked or cross-origin frame cannot connect. A missing API leaves the synthetic demo active.

The dashboard renders its own boat view. To put the yacht **in the host world**, use the next section. The supplied API has no scene insertion method.

## Moving parts

Use the GLB and scripts together. The moving parts are **telemetry-driven**, so an ordinary GLB viewer shows the rest pose. There are no baked clips. The embedded dashboard is self-contained. The optional Three.js adapter imports motion.js, queries the direct children of the assembled model and applies the same transforms each frame.

### Version 3 migration

Replace the entire earlier folder. Include motion.js before boreal.js in headless mode. The driver now samples 12 positions and emits a snapshot at `p.motion`. Do not use the older combined Rig or Cockpit geometry. Keep glTF node names and translations when re-exporting. Treat matrices as absolute local transforms, never as incremental rotations.

| GLB node | Actuation | Dashboard check |
| --- | --- | --- |
| Propeller | Three pitched blades and hub spin around the inclined shaft | Propeller, increase Engine from 0% |
| TurbineYaw | Vane and generator housing turn into apparent wind at the hub | Turbine, change Wind from |
| TurbineRotor | Yaws with the housing and spins on its own shaft | Turbine, change wind speed |
| Rudder | Rotates about the stock as steering catches up to the command | Rudder, sweep ±35° |
| WheelPort, WheelStarboard | Orange index marks rotate 12° per degree of actual rudder travel | Cockpit, move Rudder |
| Boom, Mainsail, MainSheet | Main trim, with anchored line to the moving clew | Deck, adjust Mainsheet |
| Genoa, GenoaSheet | Separate trim, with a simplified single active lead | Deck, adjust Genoa sheet |
| Interior | Accommodation visible by hiding overhead groups | Interior, zoom or orbit |

The other nodes are Hull, DeckShell, Foils, Deck saloon, Doghouse, Cockpit, Guardrails and Rig. The cutaway retains Hull, Foils, Interior, Propeller and Rudder. In the scene adapter call `boat.setInterior(true)` to cut away the overhead groups, then `boat.setInterior(false)` to restore them. Dashboard camera changes are local. The cabin represents a possible arrangement with twin aft berths, a forward berth, steps, navigation station, port dinette and starboard galley. It is not a surveyed arrangement.

### Propeller and engine speed

The propeller is a direct GLB child with a pivot at [−4.61, −0.665, 0] metres. The local shaft axis is normalized [1, 0.11, 0]. The supplied motion.js drives the dashboard and scene adapter. No extra Broland probe is needed. Use the v3 GLB with the v3 scripts.

- The default forward-drive demo maps 0–100% engine command to 0–3,000 engine RPM. The simulated engine accelerates at 1,800 RPM/s and slows at 2,300 RPM/s. Zero means stopped. The 2.5:1 reduction and rates are illustrative, not manufacturer data.
- To drive from external telemetry, write a finite nonnegative **engine** RPM to the existing driver's controls before each step. That overrides the throttle and bypasses the ramp. The supplied Broland API does not report engine RPM. Use null to resume throttle control.
- Propeller phase advances using real step time. Pause holds phase. Reset zeros the shaft state before the next valid step. Thrust follows shaft speed with a simplified linear cap of 5,000 N at 1,200 shaft RPM. No neutral clutch, reverse gear, or freewheeling under sail is modeled.
- At high RPM the blades may appear slow or reversed due to display sampling. One blade has a light tip for tracking. Use 5% throttle for a slow inspection at one revolution per second.

```js
driver.controls.engineRpm = 1500 // 600 propeller RPM with the example gearbox
driver.controls.engineRpm = null // release override when telemetry stops
```

### Controls and telemetry

Commands are degrees. `driver.controls.rudder` runs from −35 port to +35 starboard. `trim` sets the main angle magnitude, `genTrim` the genoa angle magnitude, each 5–90°. If genTrim is absent, the genoa follows trim. The panel sets both. Sail visibility excludes the corresponding sheet and driving area. The boom stays visible. Actual steering is rate limited to 48°/s and the wheel ratio is illustrative. Main and genoa move at up to 45°/s and 55°/s. Apparent wind selects the leeward side with a deadband near the bow and stern. Each sail section swings around its luff, and sheet endpoints follow the moving clew. This geometric model does not resolve interference with shrouds or calculate line tension.

| p.motion field | Units and interpretation |
| --- | --- |
| engineRpm, propRpm, propAngle | Engine and shaft revolutions per minute, then shaft phase in radians modulo 2π |
| trueSpeed, trueFrom | Hub wind in m/s and radians from north, clockwise |
| apparent, relativeFrom | Apparent wind projected onto the boat plane, m/s and incoming radians relative to the bow |
| yaw, rotor | Nacelle facing relative to bow and cumulative rotor phase modulo 2π, radians |
| rpm, watts, wh | Estimated rotor speed, electric output and energy since reset |
| rudder, wheel | Actual steering angle and both wheel angles, radians |
| main, genoa | Actual signed trim angles in radians, positive to starboard |
| tack | Selected sheet side, +1 starboard or −1 port |

Station 12 uses [−6.86, −1.59, 4.70] in forward, starboard, up metres. The adapter subtracts vessel forward and vertical speed from measured air velocity and projects into the moving boat basis. It neglects angular velocity at the hub. Yaw follows the shortest angular path at up to 1.6 rad/s and holds direction in near calm. Only the aligned component drives the rotor. The turbine coasts in falling wind and stops after a sustained calm. Real-time step.dt advances the mechanism, and a pause freezes the machinery and energy. Reset or a clock jump clears energy. Missing or unsafe water freezes mechanism state, so only use readings from valid poses.

The generator is a demonstration model. Radius is 0.568 m. Target RPM is 44 times the axial speed above 2 m/s, limited to 420 RPM. Spin-up and coast time constants are 1.45 and 2.5 seconds. Above 2.5 m/s the electrical estimate uses 0.5 × air density × swept area × 0.27 × axial speed³, reduced during spin-up and capped at 400 W. Energy accumulates as watts × dt / 3600. No charge controller, battery, mechanical load feedback or manufacturer power curve is modeled. These numbers are configurable in motion.js.

### Other rendering engines

For each direct GLB node, cache its original translation once. Use the driver's snapshots and the included shared math. Pseudocode for your engine follows.

```js
const rest = nodes.map(node => ({node, pivot: Array.from(node.translation)}))
function poseChildren(p, cutaway = false) {
  for (const {node, pivot} of rest) {
    node.visible = BorealMotion.shown(node.name, p.controls, cutaway)
    const m = BorealMotion.matrix(node.name, pivot, p.motion)
    setLocalMatrix(node, m) // implement for your scene graph
  }
}
```

The arrays are 16 column-major values. Preserve the entire matrix, including shear for sloped luffs. Apply position and worldAxes to the common yacht parent only. Use the assembled GLB for articulated rigging. Standalone extracts retain rest positions for editing.

### Rebuild

From the extracted directory run `python3 build.py` to refresh index.html after any source or model changes. To regenerate geometry, install NumPy and SciPy and run these first.

```sh
python3 model.py
python3 model.py Mainsail
python3 model.py Genoa
python3 model.py Interior
python3 model.py Propeller
```

The generator overwrites these five assets in the working directory. Back up custom mesh edits before regenerating. The small WebGL viewer is specific to this model. The mock UI tests do not create a real browser or GPU context.

## Connect a renderer to the dashboard

In live mode the panel dispatches a `boreal-pose` CustomEvent on the host window each step. Listen in your renderer. No second probe is needed.

```js
function drawBoat({detail: p}) {
  // p.position is a planet XYZ point, p.worldAxes are the GLB basis columns.
  // Replace this function body with your engine's transform and visibility calls.
  console.log(p.position, p.worldAxes, p.controls.main, p.controls.genoa)
}
window.addEventListener('boreal-pose', drawBoat)
// Later: window.removeEventListener('boreal-pose', drawBoat)
```

For a Three.js host, use its installed THREE, GLTFLoader, scene and coordinate conversion. Run this in the host's module code, with the dashboard open. The optional adapter uses the existing host renderer and lighting. It has no bundled Three.js dependency.

```js
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mountBoat } from '/boreal/scene-three.mjs'

// Example for a scene using a fixed local east/up/south basis at startup.
// Use your engine's actual scene origin and conversion if these differ.
const local = window.broland.sim.frame()
const origin = local.point(0, 0, 0)
const boat = await mountBoat({
  THREE, loader: new GLTFLoader(), scene,
  worldToScene(xyz) {
    const [east,north,up] = local.local(xyz.map((x,i) => x-origin[i]))
    return [east, up, -north]
  }
})
// On teardown: boat.dispose()
```

If scene coordinates already equal planet XYZ in metres, pass `worldToScene: p => p`. For floating origins, update the conversion using your current origin each frame. Convert positions before casting to single precision. A camera-relative scene may require applying the last pose again after camera updates. The adapter expects a right-handed scene and a point conversion returning three numbers in an array. It hides the boat for invalid locations and on the boreal-stop event.

## Run without the dashboard

Load **motion.js**, **boreal.js** and **example.js** in order in the Broland document, instead of open-panel.js. The example emits the same pose events, and logs at most once per second. Pair it with the renderer above. Avoid running two drivers for the same boat.

```html
<script src="/boreal/motion.js"></script>
<script src="/boreal/boreal.js"></script>
<script src="/boreal/example.js"></script>
```

```js
borealExample.controls.rudder = -12  // degrees, negative turns to port
borealExample.controls.power = 35    // percent, 0–100
borealExample.controls.main = false
borealExample.controls.genoa = true
borealExample.controls.trim = 42     // degrees, 5–90
borealExample.reset()                // recenter on the next step
// When finished: borealExample.close()
```

Or load motion.js followed by boreal.js, create the driver yourself, and pass your own callback. With the Three.js adapter above use `source: null` to disable event listening and set `onPose: boat.applyPose`.

```js
const driver = Boreal.attach(window.broland.sim, {
  heading: 45,  // initial compass degrees, clockwise from north
  controls: {rudder: 0, power: 20, trim: 35, genTrim: 28, main: true, genoa: true},
  onPose(p) { /* send p to your scene */ },
  onError(error) { console.error(error) }
})
// Later: driver.close()
```

## Coordinates and telemetry

- **Boreal-47-2.glb** contains 20 named top-level nodes including Mainsail and Genoa. **Mainsail.glb** and **Genoa.glb** are alternatives in the same coordinate system. Avoid duplicating them on the assembled model. Each sheet is a separate node. Propeller.glb is a standalone extract with its hub pivot. Interior.glb contains just the cabin in the same coordinates. The GLB uses metres with +X forward, +Y up, +Z starboard. Its origin is on the design waterline. Apply no extra draft offset. The centerboard is down.
- `p.position` is planet XYZ. `p.worldAxes` gives three planet vectors in model +X, +Y, +Z order. `p.basis` gives the same columns in local east, north, up. Each is a basis vector, not a position. Local east, north and height are metres relative to the starting tangent frame.
- Output heading, pitch, roll, windFrom and awa are radians. Positive roll is starboard down. Positive pitch is bow up. Wind bearings are directions **from**. A positive apparent wind angle means wind from starboard. Speed, windSpeed and aws use m/s. The display converts boat speed to knots. Drive is an estimated sail force in newtons. The clock counts integrated motion seconds.
- Heights are ten sea-surface readings in station order, in metres relative to sea level. Null means missing water. Depth is minimum still-water depth under the sampled hull. Point 11 samples the masthead for sailing. Point 12 samples the generator hub. Reserve 12 of the shared 128 probe slots. The adapter uses one probe with stable indices and makes no persistent reference to the API's reusable sample objects.
- Motion uses real step.dt in substeps no longer than 20 ms. Weather acceleration does not accelerate boat motion. Clock jumps reset pose. Acquisition freezes motion. Dry land, insufficient draft clearance or travel beyond 1.9 km from the starting frame stop the boat. Move the camera over open sea and recenter. Stay near the boat since sea state follows the camera.

## Scope and checks

This is an illustrative model with a conceptual interior and reduced-order sailing response. Mass, drag, sail efficiency, steering, damping and wave response are estimates. There is no collision solver, leeway model, cloth physics, navigation protection or wake. Trim moves the boom, sails and sheets and affects estimated drive. There is no aerodynamic cloth simulation. The shallow-water check is a simple stop condition. Do not use for navigation or engineering.

Source files are included. Run `python3 build.py` after editing the dashboard sources. The compact WebGL reader in view.js targets the supplied GLB layout and does not replace a general glTF loader. Run `node test.cjs`, `node motion-test.cjs` and `node smoke.cjs` for simulated API, mechanism and mock dashboard checks. No npm dependencies are required for these checks. The mock checks cannot verify your live renderer, camera origin or site permissions.
