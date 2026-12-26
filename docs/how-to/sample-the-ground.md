# How to sample the ground

Find out what is under a wheel, a foot or a skid: its height and whether it is road, dirt, grass, sand, rock, water, snow or ice. Paste the code into the browser console. All fields are in the [simulator API](../reference/simulator-api.md).

## Read one place

```js
const sim = broland.sim;
const [s] = await sim.read([sim.frame().origin]);
console.log(s.ground, s.surface);
```

`ground` is metres above sea level. It does not depend on the height of the point you give. `surface` is `{ kind, under, snow, wetness }`.

## Follow a moving point

This moves a point east from below the camera at 30 m/s and logs each change.

```js
const sim = broland.sim;
const start = sim.frame();
const probe = sim.probe();
let metres = 0, last = "";
const stop = sim.onStep((step) => {
  metres += 30 * step.dt;
  const [s] = probe.sample([start.point(metres, 0)]);
  const { kind, under } = s.surface;
  if (kind === last) return;
  last = kind;
  console.log(`${metres.toFixed(0)} m: ${kind}${kind === under ? "" : ` over ${under}`}, ${s.ground.toFixed(2)} m high`);
});
// To end: stop(); probe.close();
```

## Stand wheels on it

Sample one point for each wheel, keeping the order. On ice the contact is the water's surface, because `ground` is the bed. Take pitch and roll from the wheel heights.

```js
const sim = broland.sim;
const car = sim.frame();
const probe = sim.probe();
// Metres ahead and to the right of the centre. The car heads north.
const offsets = [[1.4, 0.8], [1.4, -0.8], [-1.4, 0.8], [-1.4, -0.8]];
const wheels = offsets.map(([ahead, right]) => car.point(right, ahead));
const contact = (s) => (s.surface.kind === "ice" || s.surface.under === "ice" ? s.water.height : s.ground);
let since = 0;
const stop = sim.onStep((step) => {
  const samples = probe.sample(wheels);
  if ((since += step.dt) < 1) return;
  since = 0;
  const h = samples.map(contact);
  const pitch = Math.atan((h[0] + h[1] - h[2] - h[3]) / 2 / 2.8);
  const roll = Math.atan((h[1] + h[3] - h[0] - h[2]) / 2 / 1.6); // positive: left side higher
  console.log(samples.map((s) => s.surface.kind).join(" "),
    `pitch ${(pitch * 180 / Math.PI).toFixed(1)}°, roll ${(roll * 180 / Math.PI).toFixed(1)}°`);
});
// To end: stop(); probe.close();
```

## Put the camera on it

`sim.look` takes the camera; `sim.look(null)` gives it back. This rides 1.5 m above the ground, eastwards at 30 m/s.

```js
const sim = broland.sim;
const start = sim.frame();
const probe = sim.probe();
let metres = 0;
const stop = sim.onStep((step) => {
  metres += 30 * step.dt;
  const [s] = probe.sample([start.point(metres, 0)]);
  sim.look({ position: start.point(metres, 0, Math.max(0, s.water?.height ?? s.ground) + 1.5), forward: start.east });
});
// To end: stop(); probe.close(); sim.look(null);
```

## Kinds

`kind` is what is on top. `under` is the solid layer below it.

| `kind` | When | `under` | `snow`, `wetness` |
|---|---|---|---|
| `water` | Sea, river, lake, or a shallow pond of the tundra and boreal forest. Also ice too thin to carry (`ice` above 0). | The bed: `sand`, `dirt`, `rock`, or `road` in a ford. In a pond, the land's kind. | 0, 1 |
| `ice` | River or lake ice thick enough to walk on, with less than 2.5 cm of fresh snow. | `ice` | Fresh snow under 2.5 cm, the camera's wetness |
| `snow` | 2.5 cm or more of fresh snow, or a lasting snow field (cold, not steep). | What the snow lies on: `ice`, `road`, `grass`, `dirt`, `sand` or `rock`. A lasting field lies on no road or ice. | Fresh depth (0 on a bare lasting field), the camera's wetness |
| `road` | Within half the road's full width of its centre line, shoulders and median included, and on the paved corners of junctions. Any road material. | `road` | Fresh snow under 2.5 cm, the camera's wetness |
| `grass` | Rainforest, savanna, steppe, moist temperate forest, wetland, boreal forest, tundra. | `grass` | As above |
| `dirt` | Shrubland, dry temperate ground, desert away from dunes and washes. | `dirt` | As above |
| `sand` | Warm coast below 4 m, within 2 m of a river or lake, desert dunes and dry washes. | `sand` | As above |
| `rock` | Alpine ground, and slopes steeper than 30° (42° in rainforest). | `rock` | As above |

`snow` and `wetness` are measured at the ground under the camera, not at your point. They change with the [rain and snow](../reference/rain-and-snow.md) there. Lasting snow, ice, roads, water and the land's kind are at your point.

## Where it differs from the picture

The picture mixes colours; `surface` gives one answer per point, from the CPU.

- Borders between biomes are sharp here and blended on screen. Patches of soil and stones a few metres across are not reported.
- Rock is judged by the slope over 1 m. Rock on crests, scree and desert mesa tops (`dirt`) are not reproduced.
- The edge of lasting snow follows temperature and slope. The picture also uses which way a slope faces, gullies and ridges, so the line can differ by tens of metres of height. Small snow patches of the tundra are not reported.
- Under 2.5 cm of fresh snow the ground keeps its own kind, while the picture may already look dusted.
- At the shore of the sea the still water level decides. A wave running up the beach stays `sand`.
