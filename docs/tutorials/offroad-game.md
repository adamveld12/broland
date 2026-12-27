# Build an offroad game

`examples/backcountry/` is a game beside the engine: five vehicles in the desert, on a snowfield and in the rainforest. [Play it](https://broland-docs.surge.sh/examples/backcountry/). This page builds its core in the order you would: a box on four springs that drives, hits trees and leaves ruts. The calls it uses are in the [simulator API](../reference/simulator-api.md).

```sh
mise exec -- bun run example backcountry
mise exec -- bunx serve dist-examples/backcountry
```

The code below is one `main.ts` in a folder of its own under `examples/`. It draws no vehicle: you see the world from the driver's seat.

## 1. A page beside the engine

The build (`scripts/build-example.ts`) builds the engine, then your `main.ts`, and writes your `index.html`, which loads the engine's script and then yours. Copy `index.html` and `files.json` from another example, and give the folder a `README.md` whose first line is its title. Wait for `window.broland`, and import the engine's types with `import type`.

```ts
import type { Vec3 } from "../../src/contracts.ts";
import type { Sample, Tree } from "../../src/sim/index.ts";
import type { Broland } from "../shared/broland.ts";

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => add([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));
/** Metres above sea level. */
const altitude = (p: Vec3) => Math.hypot(...p) - 6_360_000;

function start({ sim }: Broland): void {
  // Sections 2 to 6 go here.
}

function wait(): void {
  if (window.broland) start(window.broland);
  else requestAnimationFrame(wait);
}
wait();
```

## 2. Probe the ground

A probe is a set of points that the world answers for every step. Ask for one point under each wheel, always in the same order. All probes together hold at most 128 points.

```ts
const spec = { mass: 1300, radius: 0.4, width: 0.25, travel: 0.25, spring: 40_000, damper: 4_000 };
// Front left, front right, rear left, rear right: right and forward of the middle, metres.
const wheels = [[-0.75, 1.2], [0.75, 1.2], [-0.75, -1.2], [0.75, -1.2]];

const probe = sim.probe();
const here = sim.frame(); // under the camera
const car = {
  position: here.point(0, 0, 0), velocity: [0, 0, 0] as Vec3,
  right: here.east, up: here.up, forward: here.north,
  spin: [0, 0, 0] as Vec3, // rad/s
  steer: 0, placed: false,
  tracks: wheels.map(() => null as Vec3 | null),
};
/** The bottom of a wheel with its spring let out. */
const hub = ([x, z]: number[]) => add(add(add(car.position, car.right, x), car.forward, z), car.up, -0.6);
```

`sample.ground` is the height of what is there, roads, decks and ruts included. `sample.surface.kind` says what it is, `sample.soft` how far a wheel can sink, and `sample.water` is null on dry land.

## 3. Suspension

Each wheel is a spring and a damper. The deeper its bottom is under the ground, the harder the spring pushes; where the force acts decides how the body pitches and rolls. Springs need short steps, so cut each frame into parts of at most 1/240 s and sample once a frame.

```ts
const keys = new Set<string>();
window.addEventListener("keydown", (e) => keys.add(e.code));
window.addEventListener("keyup", (e) => keys.delete(e.code));
const key = (code: string) => (keys.has(code) ? 1 : 0);

function move(dt: number, samples: readonly Sample[], trees: readonly Tree[]): void {
  const steps = Math.ceil(dt * 240), h = dt / steps;
  car.steer = 0.5 * (key("KeyD") - key("KeyA"));
  for (let n = 0; n < steps; n++) {
    const vertical = unit(car.position);
    let force = add([0, 0, 0], vertical, -9.81 * spec.mass);
    let torque: Vec3 = [0, 0, 0];
    wheels.forEach((wheel, i) => {
      const at = hub(wheel);
      const squeeze = samples[i].ground - altitude(at);
      if (squeeze <= 0) return; // in the air
      const arm = add(at, car.position, -1);
      const velocity = add(car.velocity, cross(car.spin, arm));
      const load = Math.max(0, spec.spring * Math.min(squeeze, spec.travel) - spec.damper * dot(velocity, vertical));
      const push = add(add([0, 0, 0], vertical, load), tyre(wheel, velocity, load, samples[i]));
      force = add(force, push);
      torque = add(torque, cross(arm, push));
    });
    car.velocity = add(car.velocity, force, h / spec.mass);
    car.position = add(car.position, car.velocity, h);
    // One moment of inertia for all three axes, and a little damping.
    car.spin = add(add([0, 0, 0], car.spin, 1 - h), torque, h / 1500);
    car.forward = unit(add(car.forward, cross(car.spin, car.forward), h));
    const up = add(car.up, cross(car.spin, car.up), h);
    car.up = unit(add(up, car.forward, -dot(up, car.forward)));
    car.right = cross(car.forward, car.up);
    hit(trees);
  }
}
```

The game goes further: it fits a slope through all the samples so that the ground between two readings is not flat (`ground` in `physics.ts`), and has hard points at the corners of the body for when it rolls over.

## 4. Grip

A tyre pushes along its wheel and across it, and both together cannot exceed the grip times the load. Grip comes from the surface; wetness takes some away, and soft ground costs more and drags.

```ts
const GRIP = { road: 1, rock: 0.9, dirt: 0.8, grass: 0.65, sand: 0.6, water: 0.4, snow: 0.35, ice: 0.12 };

function tyre([, z]: number[], velocity: Vec3, load: number, sample: Sample): Vec3 {
  const steer = z > 0 ? car.steer : 0;
  const along = unit(add(add([0, 0, 0], car.forward, Math.cos(steer)), car.right, Math.sin(steer)));
  const side = cross(along, car.up);
  const { kind, wetness } = sample.surface;
  const grip = GRIP[kind] * (1 - 0.2 * wetness) * (1 - 0.35 * sample.soft) * load;
  const rolls = dot(velocity, along);
  let push = (key("KeyW") - key("KeyS")) * 2000 - rolls * (10 + 150 * sample.soft + 2000 * key("Space"));
  let across = -grip * Math.max(-1, Math.min(1, (9 * dot(velocity, side)) / Math.max(1.5, Math.abs(rolls))));
  const use = Math.hypot(push, across) / (grip || 1);
  if (use > 1) {
    push /= use;
    across /= use;
  }
  return add(add([0, 0, 0], along, push), side, across);
}
```

The game's `powertrain.ts` replaces the constant push with an engine, a gearbox and a fuel tank.

## 5. Trees

`sim.trees(at, radius)` returns the trees as drawn whose trunk comes within `radius` metres of `at` along the ground: `point` at the foot, `trunk` the radius and `height`. Ask once a frame, far enough for the step ahead, and test every substep. Here the car is a circle; the game uses boxes and turns the blow into spin.

```ts
function hit(trees: readonly Tree[]): void {
  const vertical = unit(car.position);
  for (const tree of trees) {
    const apart = add(car.position, tree.point, -1);
    const height = dot(apart, vertical);
    if (height > tree.height) continue; // over the top
    const level = add(apart, vertical, -height);
    const depth = 1.3 + tree.trunk - Math.hypot(...level);
    if (depth <= 0) continue;
    const normal = unit(level);
    car.position = add(car.position, normal, depth);
    const closing = Math.min(0, dot(car.velocity, normal));
    car.velocity = add(car.velocity, normal, -1.15 * closing);
  }
}
```

Trees exist only near the camera and only while it is slow and low enough for them to be generated. Shrubs and grass are not returned. See [asking for trees](../reference/plants.md#asking-for-trees).

## 6. Ruts, camera and the step

`sim.press(from, to, width, load)` presses a track from where a wheel was to where it is. `load` is the share, 0 to 1, of the deepest rut the surface takes, so give it the wheel's weight against its share of the car's. Road, rock, ice and water take none, and the call does nothing there. Later samples have the rut taken off `ground` and report it as `track`. More on it: [leave tracks in snow and mud](../how-to/leave-tracks-in-snow-and-mud.md).

```ts
function press(samples: readonly Sample[]): void {
  wheels.forEach((wheel, i) => {
    const at = hub(wheel);
    const squeeze = samples[i].ground - altitude(at);
    if (squeeze <= 0) {
      car.tracks[i] = null; // no track across a jump
      return;
    }
    const last = car.tracks[i];
    if (last && Math.hypot(...add(at, last, -1)) < 0.05) return;
    const load = Math.min(1, (spec.spring * squeeze) / ((spec.mass * 9.81) / wheels.length));
    if (last) sim.press(last, at, spec.width, load);
    car.tracks[i] = at;
  });
}

sim.onStep((step) => {
  const samples = probe.sample(wheels.map(hub));
  if (step.jumped) car.placed = false;
  if (!car.placed) {
    if (!samples.every((s) => s.ready)) return; // the sea takes a few steps
    const ground = Math.max(...samples.map((s) => s.ground));
    car.position = add(car.position, car.up, ground + 0.7 - altitude(car.position));
    car.velocity = [0, 0, 0];
    car.tracks.fill(null);
    car.placed = true;
  } else if (!step.paused) {
    move(step.dt, samples, sim.trees(car.position, 12 + Math.hypot(...car.velocity) * step.dt));
    press(samples);
  }
  sim.look({ position: add(car.position, car.up, 0.9), forward: car.forward, up: car.up });
});
```

Build it with `bun run example <your folder>`, point the camera at open ground before the first step, and drive with `W` `A` `S` `D`. The engine also listens to these keys, but does not move a taken camera.

## 7. From here to the game

| Add | Call or file |
|---|---|
| Vehicle models, turning wheels, lamps | `examples/shared/model.ts` draws a GLB through `broland.scene`; `pose.ts` moves its nodes. Set `ridesCamera` so that motion blur leaves it sharp. |
| A chase camera above the ground | `camera.ts`, with a probe of its own under the eye. |
| Water | `sample.water`: drag on each wheel, and a flooded engine when deep. |
| Places | `world.ts` paints biomes and lays tracks with the editor's code, and writes a [world file](../reference/world-files.md) that `broland.world.load` brings in. |
| Editing while playing | `examples/shared/editing.ts` watches `broland.editing` and holds the vehicle. |

## Next

- [Drive a car](drive-a-car.md): the same ideas in more steps, pasted into the console
- [Build a bush plane game](bush-planes.md)
- [Simulator API](../reference/simulator-api.md)
