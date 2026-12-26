# Boréal 47.2 · Broland starter kit

## Explore offline

Open **index.html** in a WebGL browser. The file embeds the split-sail GLB, scripts and styles. No CDN, package install or server is needed for the demo. The initial sea and wind are synthetic. Select Full rig for the entire yacht, or use Cockpit, Deck, Overview and Profile for closer views. Drag to orbit, scroll or pinch to zoom, and shift-drag to pan. Heading is on the compass. The camera follows the boat's heading.

Start with 25% engine power and a 10° rudder angle. Center the rudder to stop commanding a turn. Switch the two sails independently. Adjust trim toward roughly half of the absolute apparent wind angle. Wind from directly ahead produces no sail drive. Demo Pause stops motion. Recenter resets motion and heading and keeps your controls.

## Use live Broland data

1. Serve this unpacked directory at **/boreal/** on the simulator's own origin. For example, an app serving a public directory at its root can use public/boreal/index.html. Match scheme, host and port. A file URL or a separate localhost port cannot see another window's API.
2. Open Broland at sea with the camera near the water. On that page, paste the contents of **open-panel.js** into its console, or load that script in the host page. It inserts a closable iframe. If your path differs, adjust frame.src in that script. An alternative from the same page is `window.open('/boreal/index.html','boreal')` with opener access enabled.
3. Check for **Broland · live**. If the API was initialized later, click Connect Broland. The live host owns pause and weather. The panel uses only sim.frame, sim.probe and sim.onStep. No simulator weather is modified. Recenter places the boat at sea level under the current camera. Switching to demo or unloading the panel stops sampling.
4. If your site blocks inline scripts, use the source files as permitted by your app's CSP or bundle them with your project. The standalone page uses inline JS and CSS. A blocked or cross-origin frame cannot connect. A missing API leaves the synthetic demo active.

The dashboard renders its own boat view. To put the yacht **in the host world**, use the next section. The supplied API has no scene insertion method.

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

Load **boreal.js** and **example.js** in order in the Broland document, instead of open-panel.js. The example emits the same pose events, and logs at most once per second. Pair it with the renderer above. Avoid running two drivers for the same boat.

```html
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

Or load only boreal.js, create the driver yourself, and pass your own callback. With the Three.js adapter above use `source: null` to disable event listening and set `onPose: boat.applyPose`.

```js
const driver = Boreal.attach(window.broland.sim, {
  heading: 45,  // initial compass degrees, clockwise from north
  controls: {rudder: 0, power: 20, trim: 35, main: true, genoa: true},
  onPose(p) { /* send p to your scene */ },
  onError(error) { console.error(error) }
})
// Later: driver.close()
```

## Coordinates and telemetry

- **Boreal-47-2.glb** contains all nine groups including Mainsail and Genoa. **Mainsail.glb** and **Genoa.glb** are alternatives in the same coordinate system. Avoid duplicating them on the assembled model. Sheets stay with Rig. The GLB uses metres with +X forward, +Y up, +Z starboard. Its origin is on the design waterline. Apply no extra draft offset. The centerboard is down.
- `p.position` is planet XYZ. `p.worldAxes` gives three planet vectors in model +X, +Y, +Z order. `p.basis` gives the same columns in local east, north, up. Each is a basis vector, not a position. Local east, north and height are metres relative to the starting tangent frame.
- Output heading, pitch, roll, windFrom and awa are radians. Positive roll is starboard down. Positive pitch is bow up. Wind bearings are directions **from**. A positive apparent wind angle means wind from starboard. Speed, windSpeed and aws use m/s. The display converts boat speed to knots. Drive is an estimated sail force in newtons. The clock counts integrated motion seconds.
- Heights are ten sea-surface readings in station order, in metres relative to sea level. Null means missing water. Depth is minimum still-water depth under the sampled hull. The wind comes from point 11 at masthead height. The adapter uses one probe with stable indices and makes no persistent reference to the API's reusable sample objects.
- Motion uses real step.dt in substeps no longer than 20 ms. Weather acceleration does not accelerate boat motion. Clock jumps reset pose. Acquisition freezes motion. Dry land, insufficient draft clearance or travel beyond 1.9 km from the starting frame stop the boat. Move the camera over open sea and recenter. Stay near the boat since sea state follows the camera.

## Scope and checks

This is an illustrative exterior model and reduced-order sailing response. Mass, drag, sail efficiency, steering, damping and wave response are estimates. There is no collision solver, leeway model, sail deformation, navigation protection, interior or wake. Trim changes the drive calculation, not mesh shape. The shallow-water check is a simple stop condition. Do not use for navigation or engineering.

Source files are included. Run `python3 build.py` after editing the dashboard sources. The compact WebGL reader in view.js targets the supplied GLB layout and does not replace a general glTF loader. Run `node test.cjs` for the simulated API checks. No npm dependencies are required for these checks. The mock checks cannot verify your live renderer, camera origin or site permissions.
