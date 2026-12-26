# Writing a simulator

`window.broland.sim` gives the world at points you name: the water, the ground under it, the wind and the air. It has no boat, physics or controls. Those are yours. Its types are in `src/sim/index.ts`.

Try it in the browser console, near the sea:

```js
await broland.sim.read()
```

## Use

- `sim.onStep((step) => ...)` calls you once a frame. It returns a function that stops it. A step that throws is removed.
- `sim.probe()` gives a set of points. Call `probe.sample(points)` every step, keeping each index for the same point, and `probe.close()` when done. All probes hold at most 128 points together. The returned objects are rewritten by the next call.
- `sim.read(points?)` samples once, as a promise.
- `sim.frame(at?)` gives east, north and up at a place, or at sea level under the camera. `frame.point(east, north, up)` makes a position and `frame.local(vector)` turns a vector into `[east, north, up]`.
- `sim.sea` is the sea state around the camera: significant height, peak period, direction, wind sea and swells.

## Units and axes

SI units. A position is `[x, y, z]` in metres from the planet's centre, in axes that turn with the planet, z along the spin axis. It may also be `{ lat, lon, height }`, degrees and metres. Heights are metres above sea level. Vectors are in the same axes.

Each sample holds:

| Field | Meaning |
|---|---|
| `ready` | False until the water at this point has been read, a few steps. |
| `water` | `null` over dry land and while not ready. |
| `water.height` | Height of the surface at the point's horizontal place. |
| `water.normal` | Unit normal of the surface. |
| `water.velocity` | Velocity of the water at the surface, m/s, for drag and added mass. |
| `water.rise` | How fast the surface rises at this fixed place, m/s. |
| `ground`, `depth` | Height of the ground or sea bed, and still-water depth (0 on land). |
| `ice` | Share of a river or lake under ice here, 0 to 1; 0 elsewhere. The sea does not freeze. |
| `wind` | Wind with gusts, m/s, the velocity of the air. |
| `airDensity`, `pressure`, `temperature` | kg/m³, Pa, K. 6.5 K/km up to 11 km. Near the ground the temperature swings over the day, most in dry places under a clear sky; the density allows for vapour. |
| `humidity` | Relative, 0 to 1. The cloud and rain in it are the camera's. |
| `rain`, `snow` | mm of water an hour, and the share of it that is snow. The camera's value for every point. |

There is no visibility: the picture has haze and ground fog that follow the humidity, but no single number for how far one sees.

## Time and delay

There are two clocks. Waves run on real time: `step.dt`, at most 0.1 s, and 0 while paused. Integrate motion with it. Weather runs on the planet's time, `step.weatherTime` and `step.weatherDt`, which the time buttons speed up to 3600 times. `step.paused` says the planet's clock is stopped. `step.jumped` says the clock was set or the camera was moved far at once: reset your state, because the sea may have changed.

The water is read from the GPU by the code that draws it. A reading is 1 or 2 frames old, at times 3, and is carried forward with the surface's rise and slope, so what you get is for the frame being drawn. A new point is ready after about 4 steps. A point that moves is asked for ahead of its path. One that jumps more than 10 m is not ready again for a few steps.

## Lightning

`broland.lightning.heard(from, to, at)` lists the flashes within about 75 km of the camera between two moments of weather time (`step.weatherTime`), as heard at the position `at`: `time`, `position`, `strength` from 0 to 1, `ground` for a strike, `distance` in metres, and `delay`, the seconds until the thunder arrives. The same moments always give the same flashes while the camera stays near. The picture leaves some out, so that it never flashes more than three times a second.

## Accuracy

Error against the reading made of the same frame, 64 still points within 100 m:

| Sea | Height rms / largest | Rise rms / largest |
|---|---|---|
| Storm, 6.9 m significant | 5 mm / 6 cm | 0.08 m/s / 0.7 m/s |
| Light swell, 1.8 m | 1.4 mm / 1.4 cm | 0.04 m/s / 0.2 m/s |
| Coast, 6 to 10 m deep | 3 mm / 3 cm | 0.06 m/s / 0.4 m/s |

The drawn triangles differ from the smooth surface that is read by another 1 cm rms, 8 cm at most. Points moving in the storm: height 2 cm rms and 30 cm at most at 5 m/s, 4 cm rms and 40 cm at most at 20 m/s.

## Cost

With no probes and no steps, nothing runs. The GPU work for 64 points is too small to see in the frame time. CPU time a frame over deep water was about 0.25 ms for 8 points and 0.6 ms for 64; near land it has not been measured.

## Limits

- One sea state, that of the camera. Use points within a few kilometres of it. High above the sea no waves are made and the surface reads flat.
- Wind up to about 20 m/s.
- No surf or breaking waves, no currents, no wake or waves made by your vessel. Rivers and lakes are flat and still.
- Land is the engine's terrain. Trees and buildings are not reported.

## Example: a hull's heights and the wind on it

Paste into the console at sea (`Storm at sea` in the places list).

```js
const sim = broland.sim;
const here = sim.frame();
const heading = 0; // radians, clockwise from north
// Metres ahead, to starboard and up: five points of a hull and a masthead.
const boat = [[4, 0, 0], [1, 1.3, 0], [1, -1.3, 0], [-4, 1.1, 0], [-4, -1.1, 0], [0, 0, 10]];
const points = boat.map(([ahead, right, up]) => here.point(
  ahead * Math.sin(heading) + right * Math.cos(heading),
  ahead * Math.cos(heading) - right * Math.sin(heading), up));
const probe = sim.probe();
let since = 0;
const stop = sim.onStep((step) => {
  const samples = probe.sample(points);
  if ((since += step.dt) < 1 || !samples.every((s) => s.ready)) return;
  since = 0;
  const heights = samples.slice(0, 5).map((s) => s.water?.height.toFixed(2) ?? "land");
  const [east, north] = here.local(samples[5].wind);
  const from = (Math.atan2(-east, -north) * 180 / Math.PI + 360) % 360;
  console.log(`heights ${heights.join(" ")} m, wind ${Math.hypot(east, north).toFixed(1)} m/s from ${from.toFixed(0)}°`);
});
// To end: stop(); probe.close();
```

## Example: a point that floats

```js
const sim = broland.sim;
const here = sim.frame();
const probe = sim.probe();
const draft = 0.3; // metres under water at rest
let height = 0, speed = 0, since = 0;
const stop = sim.onStep((step) => {
  const [sample] = probe.sample([here.point(0, 0, height)]);
  const water = sample.water;
  if (!water) return;
  if (step.jumped || Math.abs(height - water.height) > 20) {
    height = water.height - draft;
    speed = water.rise;
  }
  // Buoyancy grows with the depth under water; drag pulls towards the water's own motion.
  const under = Math.min(2, Math.max(0, (water.height - height) / draft));
  speed += (9.81 * (under - 1) - 4 * under * (speed - water.rise)) * step.dt;
  height += speed * step.dt;
  if ((since += step.dt) < 1) return;
  since = 0;
  console.log(`water ${water.height.toFixed(2)} m, float ${height.toFixed(2)} m`);
});
// To end: stop(); probe.close();
```
