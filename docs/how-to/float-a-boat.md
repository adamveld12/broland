# How to float a boat

Read the sea under a hull and move with it. Choose Storm at sea in the list of places, then paste the code into the browser console. All fields are in the [simulator API](../reference/simulator-api.md).

## Rules

- Keep one probe and sample the same points, in the same order, every step.
- Integrate motion with `step.dt`. It is 0 while paused.
- Wait while `water` is `null`: the sea is not yet read, or the point is over land.
- When `step.jumped` is true, put the boat back on the water.
- Stay within a few kilometres of the camera. `sim.look` moves the camera with the boat.

## Heights under a hull and wind on the mast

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

## A point that floats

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

## Extend it to a hull

Give several points their share of the displacement. Push each up by its depth under `water.height` along `water.normal`, pull each towards `water.velocity`, and turn the hull by the moments of those forces about its centre of mass.

On rivers and lakes the surface is flat and still: `velocity` and `rise` are 0, so there is no current to carry you.

See also [ocean](../reference/ocean.md) and [wind](../reference/wind.md).
