# Drive a car

In this lesson you build a small car in five steps and drive it through the world, from the driver's seat, with a line of readings at the bottom of the screen. You paste each step into the browser console. To stop at any time, press `Q` or type `car.stop()`; the camera is yours again.

The engine gives the world, not the vehicle ([simulator API](../reference/simulator-api.md)). There is no car body to see, because the engine draws no vehicle models. You cannot hit trees, plants or guardrails, and there are no bridges. The numbers describe a small car as an example; they are not a model of a real one.

![A road seen from the driver's seat, with speed, surface and grip readings](../images/car-road.webp)
*The finished car on a two-lane road.*

## Before you start

1. Open the app and [draw a road](../how-to/draw-roads-and-rivers.md) over fairly flat land, the longer the better. Press `V` to close the editor.
2. Fly so that the camera is above the road. The car starts on the ground below the camera.
3. Open the browser console.

The car starts facing north. For another direction, change the last line of step 1 to `car.start(90)` for east, and so on. After pasting, click the picture so that the keys reach the page.

| Key | Car |
|---|---|
| `W` or `↑` | Drive |
| `S` or `↓` | Brake; from rest, reverse |
| `A` `D` or `←` `→` | Steer |
| `Space` | Handbrake |
| `Z` `X` | Turn a standing car on the spot |
| `C` | Driver's seat or a camera behind |
| `Backspace` | Set the car upright where it is |
| `Q` | Stop and give the camera back |

## Step 1: four wheels on the ground

This step makes the `car` object. Once a frame it asks `sim` what is under each of the four wheels, puts the camera in the driver's seat with `sim.look`, and writes the readings. The later steps replace its empty parts.

- A wheel stands on `ground`. On ice it stands on `water.height`, because `ground` is the bed of the river or lake (`contact`).
- The way the ground faces comes from the two diagonals between the four wheel points (`footing`). The car starts with its axes laid on that plane.
- `step.jumped` means the clock was set or the camera moved far, so the car is set down again.

```js
window.car?.stop(); // a car from an earlier paste

var add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
var cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
var unit = (a) => add([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));
var clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
var heightOf = (p) => Math.hypot(...p) - 6_360_000; // metres above sea level
var onIce = (s) => s.water && (s.surface.kind === "ice" || s.surface.under === "ice");
var contact = (s) => (onIce(s) ? s.water.height : s.ground); // what a wheel stands on

var car = {
  // A small car, as an example. Metres, kilograms, newtons, watts.
  spec: {
    mass: 1100, inertia: [1500, 1800, 500], // about the right, up and forward axes
    track: 1.5, front: 1.2, rear: 1.3, below: 0.6, // where the wheels are
    spring: 30000, damper: 3000, travel: 0.3, // one wheel
    power: 55000, force: 3500, brake: 12000, drag: 0.7, // drag coefficient × frontal area
    eye: [-0.35, 0.65, 0.2], // the driver
  },
  // Front left, front right, rear left, rear right: right, up and forward of the centre of mass.
  wheels() {
    const { track: t, front, rear, below } = car.spec;
    return [[-t / 2, -below, front], [t / 2, -below, front], [-t / 2, -below, -rear], [t / 2, -below, -rear]];
  },
  at: ([x, y, z]) => add(add(add(car.pos, car.right, x), car.up, y), car.forward, z),
  key: (...codes) => codes.some((code) => car.keys.has(code)),

  start(heading = 0) { // degrees clockwise from north
    car.stop();
    const here = broland.sim.frame(), a = (heading * Math.PI) / 180; // under the camera
    Object.assign(car, {
      pos: here.origin, up: here.up, reset: true, chase: false, keys: new Set(),
      forward: add(add([0, 0, 0], here.north, Math.cos(a)), here.east, Math.sin(a)),
    });
    car.right = cross(car.forward, car.up);
    car.panel = document.body.appendChild(document.createElement("pre"));
    car.panel.style.cssText = "position:fixed;left:50%;bottom:90px;translate:-50%;margin:0;padding:8px 14px;" +
      "background:#000a;color:#fff;font:14px monospace;pointer-events:none;z-index:9";
    car.probe = broland.sim.probe();
    car.off = broland.sim.onStep(car.step);
    addEventListener("keydown", car.down);
    addEventListener("keyup", car.release);
  },
  stop() {
    if (!car.off) return;
    car.off();
    car.off = null;
    car.probe.close();
    car.panel.remove();
    removeEventListener("keydown", car.down);
    removeEventListener("keyup", car.release);
    broland.sim.look(null); // the camera is yours again
  },
  down(e) {
    if (e.metaKey || e.ctrlKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (/Arrow|Space|Backspace/.test(e.code)) e.preventDefault();
    car.keys.add(e.code);
    if (e.code === "KeyC" && !e.repeat) car.chase = !car.chase;
    if (e.code === "Backspace") car.reset = true;
    if (e.code === "KeyQ") car.stop();
  },
  release: (e) => car.keys.delete(e.code),

  // Once a frame.
  step(step) {
    const points = [...car.wheels().map(car.at), car.behind()];
    const samples = car.probe.sample(points);
    if (step.jumped) car.reset = true;
    if (car.reset) car.place(points, samples);
    else if (!step.paused) {
      car.controls(step.dt);
      car.physics(step.dt, points, samples);
    }
    car.look(samples[4]);
    car.show(samples);
  },
  // The ground under the four wheels, and the way it faces.
  footing(points, samples) {
    const feet = points.slice(0, 4).map((p, i) => add(p, unit(p), contact(samples[i]) - heightOf(p)));
    return { feet, normal: unit(cross(add(feet[1], feet[2], -1), add(feet[0], feet[3], -1))) };
  },
  place(points, samples) {
    if (!samples.every((s) => s.ready)) return; // the sea takes a few frames
    const { feet, normal } = car.footing(points, samples);
    const height = feet.reduce((sum, f) => sum + heightOf(f) / 4, 0);
    car.pos = add(car.pos, unit(car.pos), height + car.spec.below - 0.08 - heightOf(car.pos));
    car.up = normal;
    car.forward = unit(add(car.forward, normal, -dot(car.forward, normal)));
    car.right = cross(car.forward, car.up);
    Object.assign(car, { vel: [0, 0, 0], spin: [0, 0, 0], steer: 0, throttle: 0, brake: 0, reset: false });
  },

  behind: () => add(add(car.pos, unit(add(car.forward, unit(car.pos), -dot(car.forward, unit(car.pos)))), -7), unit(car.pos), 2),
  look(below) {
    const up = unit(car.pos);
    if (!car.chase) {
      broland.sim.look({ position: car.at(car.spec.eye), forward: car.forward, up: car.up });
      return;
    }
    let eye = car.behind();
    const floor = Math.max(below.ground, below.water?.height ?? -Infinity) + 0.5;
    eye = add(eye, up, Math.max(0, floor - heightOf(eye)));
    broland.sim.look({ position: eye, forward: add(add(car.pos, up, 0.8), eye, -1) });
  },
  show(samples) {
    const speed = Math.hypot(...(car.vel ?? [0, 0, 0])) * 3.6;
    const s = samples[0].surface;
    const [grip] = car.grip(s);
    car.panel.textContent = `${speed.toFixed(0).padStart(3)} km/h   ${s.kind}   grip ${grip.toFixed(2)}` +
      `   wet ${(s.wetness * 100).toFixed(0)} %   snow ${(s.snow * 100).toFixed(0)} cm\n` +
      `wheels: ${samples.slice(0, 4).map((w) => w.surface.kind).join(" ")}   height ${heightOf(car.pos).toFixed(2)} m`;
  },

  // The steps below replace these.
  controls() {},
  physics() {},
  grip: () => [0.9, 0.015],
};

car.start();
```

You see the road from the driver's seat. The readings say `road` for all four wheels. Press `C` to look from behind.

## Step 2: springs and dampers

The car is now a rigid body with a position, a velocity, three axes and a rate of turn. Each wheel has a spring and a damper: the deeper the wheel point is under the ground, the harder the spring pushes, and the damper resists the movement. Where the forces act decides how the body pitches and rolls.

The world calls you once a frame with `step.dt`, the seconds that have passed. Springs need shorter steps than that, so the step is cut into parts of at most 1/240 s. The ground is sampled once a frame and treated as a flat patch under each wheel in between.

```js
car.physics = (dt, points, samples) => {
  const { mass, inertia, spring, damper, travel, drag } = car.spec;
  const { feet, normal } = car.footing(points, samples);
  const steps = Math.ceil(dt * 240), h = dt / steps; // fixed, small steps
  for (let n = 0; n < steps; n++) {
    let force = add([0, 0, 0], unit(car.pos), -9.81 * mass), torque = [0, 0, 0];
    const push = (at, f) => {
      force = add(force, f);
      torque = add(torque, cross(add(at, car.pos, -1), f));
    };
    car.wheels().forEach((wheel, i) => {
      const at = car.at(wheel); // where the wheel's bottom is with the spring let out
      const v = add(car.vel, cross(car.spin, add(at, car.pos, -1)));
      push(at, car.water(samples[i], at, v));
      const squeeze = dot(add(feet[i], at, -1), normal);
      if (squeeze <= 0) return; // in the air
      const load = Math.max(0, spring * Math.min(squeeze, travel) - damper * dot(v, normal));
      push(add(at, normal, squeeze), add(car.tyre(i, v, normal, load, samples[i]), normal, load));
    });
    const air = add(car.vel, samples[0].wind, -1);
    force = add(force, air, -0.6 * drag * Math.hypot(...air)); // 0.6 ≈ half the density of air
    car.vel = add(car.vel, force, h / mass);
    car.pos = add(car.pos, car.vel, h);
    [car.right, car.up, car.forward].forEach((axis, i) => {
      car.spin = add(car.spin, axis, (dot(torque, axis) * h) / inertia[i]);
    });
    car.forward = unit(add(car.forward, cross(car.spin, car.forward), h));
    const up = add(car.up, cross(car.spin, car.up), h);
    car.up = unit(add(up, car.forward, -dot(up, car.forward))); // keep the axes square
    car.right = cross(car.forward, car.up);
  }
};
car.tyre = () => [0, 0, 0]; // no grip yet
car.water = () => [0, 0, 0]; // no water yet
```

The car drops a little onto its springs and settles. There is no grip yet: on a slope it slides away, because nothing holds it. Press `Backspace` to put it upright.

## Step 3: engine, brakes and steering

A tyre pushes along its wheel (engine, brakes, rolling resistance) and across it (against sliding). Both together cannot exceed the grip times the load on the wheel. Ask for more, by braking hard while turning, and the car runs wide.

```js
car.controls = (dt) => {
  const speed = car.vel ? dot(car.vel, car.forward) : 0;
  const go = car.key("KeyW", "ArrowUp"), back = car.key("KeyS", "ArrowDown");
  // S brakes, and from rest it reverses.
  const reversing = back && speed < 1 && speed > -6;
  car.throttle = go && speed > -1 ? 1 : reversing ? -0.5 : 0;
  car.brake = (back && !reversing) || (go && speed <= -1) ? 1 : 0;
  // Less lock at speed, and the wheels turn at a limited rate.
  const lock = Math.min(0.6, 20 / (speed * speed + 1));
  const want = lock * (car.key("KeyD", "ArrowRight") - car.key("KeyA", "ArrowLeft"));
  car.steer += clamp(want - car.steer, 1.5 * dt);
  // Z and X turn a standing car on the spot.
  const turn = car.key("KeyX") - car.key("KeyZ");
  if (turn && Math.abs(speed) < 1) car.forward = unit(add(car.forward, car.right, turn * dt));
};

car.tyre = (i, v, normal, load, sample) => {
  const front = i < 2, steer = front ? car.steer : 0;
  let along = add(add([0, 0, 0], car.forward, Math.cos(steer)), car.right, Math.sin(steer));
  along = unit(add(along, normal, -dot(along, normal))); // flat on the ground
  const side = cross(along, normal);
  const rolls = dot(v, along), slides = dot(v, side);
  const [grip, rolling] = car.grip(sample.surface);
  const { mass, power, force, brake } = car.spec;
  // Front-wheel drive: half for each front wheel.
  let push = front ? (car.throttle * Math.min(force, power / Math.max(1, Math.abs(rolls)))) / 2 : 0;
  // Brakes, mostly on the front wheels, stop short of locking them (anti-lock).
  // They and rolling resistance work against the motion, and fade out at rest.
  let drag = Math.min(car.brake * brake * (front ? 0.3 : 0.2), 0.9 * grip * load) + rolling * load;
  if (!front && car.key("Space")) drag += brake / 3; // handbrake
  push -= clamp(rolls * mass * 12, drag);
  // A tyre pushes back against sliding sideways, more the more it slides.
  // The rear tyres are the stiffer pair, which keeps the car from spinning.
  const stiffness = (front ? 5 : 8) * (load + mass * 2.5);
  let sideways = (-stiffness * slides) / Math.max(3, Math.abs(rolls));
  // All of it together cannot be more than grip × load.
  const share = (grip * load) / Math.max(Math.hypot(push, sideways), grip * load, 1e-9);
  return add(add([0, 0, 0], along, push * share), side, sideways * share);
};
```

Drive. In our test run the car reached 100 km/h in about 12 s and 140 km/h after 1.3 km, and stopped from 100 km/h in about 45 m.

## Step 4: grip from the surface

`surface.kind` says what each wheel touches, `surface.wetness` how wet it is and `surface.snow` how deep the fresh snow is ([sample the ground](../how-to/sample-the-ground.md)). The table gives each kind a grip and a rolling resistance. Water on the surface takes some of the grip away.

```js
// Grip, rolling resistance, and how much of the grip water takes away. Examples.
car.surfaces = {
  road: [0.95, 0.015, 0.3],
  rock: [0.8, 0.03, 0.3],
  dirt: [0.65, 0.04, 0.35],
  grass: [0.55, 0.08, 0.4],
  sand: [0.45, 0.15, 0],
  water: [0.4, 0.04, 0], // the bed under it
  snow: [0.25, 0.03, 0],
  ice: [0.1, 0.015, 0.3],
};
car.grip = ({ kind, wetness, snow }) => {
  const [grip, rolling, wet] = car.surfaces[kind];
  return [grip * (1 - wet * wetness), rolling + 0.1 * snow]; // deep snow holds the car back
};
```

Leave the road: the grip reading drops, and the car is slower to stop and to turn. Snow and wetness are those at the camera, so they appear when it snows or rains where you drive. Deep fresh snow can stop the car on a gentle rise.

## Step 5: water

A wheel below the water is pushed up and held back by the water. The push grows with depth, so the car wades through a ford, and in deep water it floats and its wheels no longer reach the bed. On ice this force is left out, because the wheels stand on top.

```js
// The force of water on one wheel's corner of the car.
car.water = (sample, at, v) => {
  if (!sample.water || onIce(sample)) return [0, 0, 0];
  const deep = Math.min(0.9, sample.water.height - heightOf(at));
  if (deep <= 0) return [0, 0, 0];
  const flow = add(v, sample.water.velocity, -1);
  const lift = add([0, 0, 0], unit(at), 3.2 * car.spec.mass * deep); // deep enough, the car floats
  return add(lift, flow, -deep * (300 + 150 * Math.hypot(...flow)));
};
```

Drive into a shallow river or lake: the car slows sharply.

## Make it a lorry

Change the numbers in `car.spec`, then set the car down again. A lorry has more mass, a longer wheelbase, stiffer springs and a higher driver.

```js
Object.assign(car.spec, {
  mass: 12000, inertia: [45000, 50000, 12000],
  track: 2, front: 2.2, rear: 2.6, below: 1.2,
  spring: 200000, damper: 25000, travel: 0.35,
  power: 250000, force: 30000, brake: 80000, drag: 5,
  eye: [-0.6, 1.3, 2.4],
});
car.reset = true;
```

It is slow to start and leans in corners.

## Drive on ice

Rivers and lakes freeze where it is cold. To drive on one, [draw a lake](../how-to/draw-roads-and-rivers.md#draw-a-lake) in a cold place, such as Tundra in the list of places. The reading says `ice` when the ice carries and less than 2.5 cm of fresh snow lies on it; with more, it says `snow`.

With the table above, the car stopped from 40 km/h in about 60 m on bare ice, against 7 m on a dry road. For winter tyres with studs, raise the grip:

```js
car.surfaces.ice = [0.25, 0.015, 0.3];
car.surfaces.snow = [0.35, 0.03, 0];
```

Press `Z` or `X` to line a standing car up, and brake long before you need to.

## The whole program

```js
window.car?.stop(); // a car from an earlier paste

var add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
var cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
var unit = (a) => add([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));
var clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
var heightOf = (p) => Math.hypot(...p) - 6_360_000; // metres above sea level
var onIce = (s) => s.water && (s.surface.kind === "ice" || s.surface.under === "ice");
var contact = (s) => (onIce(s) ? s.water.height : s.ground); // what a wheel stands on

var car = {
  // A small car, as an example. Metres, kilograms, newtons, watts.
  spec: {
    mass: 1100, inertia: [1500, 1800, 500], // about the right, up and forward axes
    track: 1.5, front: 1.2, rear: 1.3, below: 0.6, // where the wheels are
    spring: 30000, damper: 3000, travel: 0.3, // one wheel
    power: 55000, force: 3500, brake: 12000, drag: 0.7, // drag coefficient × frontal area
    eye: [-0.35, 0.65, 0.2], // the driver
  },
  // Front left, front right, rear left, rear right: right, up and forward of the centre of mass.
  wheels() {
    const { track: t, front, rear, below } = car.spec;
    return [[-t / 2, -below, front], [t / 2, -below, front], [-t / 2, -below, -rear], [t / 2, -below, -rear]];
  },
  at: ([x, y, z]) => add(add(add(car.pos, car.right, x), car.up, y), car.forward, z),
  key: (...codes) => codes.some((code) => car.keys.has(code)),

  start(heading = 0) { // degrees clockwise from north
    car.stop();
    const here = broland.sim.frame(), a = (heading * Math.PI) / 180; // under the camera
    Object.assign(car, {
      pos: here.origin, up: here.up, reset: true, chase: false, keys: new Set(),
      forward: add(add([0, 0, 0], here.north, Math.cos(a)), here.east, Math.sin(a)),
    });
    car.right = cross(car.forward, car.up);
    car.panel = document.body.appendChild(document.createElement("pre"));
    car.panel.style.cssText = "position:fixed;left:50%;bottom:90px;translate:-50%;margin:0;padding:8px 14px;" +
      "background:#000a;color:#fff;font:14px monospace;pointer-events:none;z-index:9";
    car.probe = broland.sim.probe();
    car.off = broland.sim.onStep(car.step);
    addEventListener("keydown", car.down);
    addEventListener("keyup", car.release);
  },
  stop() {
    if (!car.off) return;
    car.off();
    car.off = null;
    car.probe.close();
    car.panel.remove();
    removeEventListener("keydown", car.down);
    removeEventListener("keyup", car.release);
    broland.sim.look(null); // the camera is yours again
  },
  down(e) {
    if (e.metaKey || e.ctrlKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (/Arrow|Space|Backspace/.test(e.code)) e.preventDefault();
    car.keys.add(e.code);
    if (e.code === "KeyC" && !e.repeat) car.chase = !car.chase;
    if (e.code === "Backspace") car.reset = true;
    if (e.code === "KeyQ") car.stop();
  },
  release: (e) => car.keys.delete(e.code),

  // Once a frame.
  step(step) {
    const points = [...car.wheels().map(car.at), car.behind()];
    const samples = car.probe.sample(points);
    if (step.jumped) car.reset = true;
    if (car.reset) car.place(points, samples);
    else if (!step.paused) {
      car.controls(step.dt);
      car.physics(step.dt, points, samples);
    }
    car.look(samples[4]);
    car.show(samples);
  },
  // The ground under the four wheels, and the way it faces.
  footing(points, samples) {
    const feet = points.slice(0, 4).map((p, i) => add(p, unit(p), contact(samples[i]) - heightOf(p)));
    return { feet, normal: unit(cross(add(feet[1], feet[2], -1), add(feet[0], feet[3], -1))) };
  },
  place(points, samples) {
    if (!samples.every((s) => s.ready)) return; // the sea takes a few frames
    const { feet, normal } = car.footing(points, samples);
    const height = feet.reduce((sum, f) => sum + heightOf(f) / 4, 0);
    car.pos = add(car.pos, unit(car.pos), height + car.spec.below - 0.08 - heightOf(car.pos));
    car.up = normal;
    car.forward = unit(add(car.forward, normal, -dot(car.forward, normal)));
    car.right = cross(car.forward, car.up);
    Object.assign(car, { vel: [0, 0, 0], spin: [0, 0, 0], steer: 0, throttle: 0, brake: 0, reset: false });
  },

  behind: () => add(add(car.pos, unit(add(car.forward, unit(car.pos), -dot(car.forward, unit(car.pos)))), -7), unit(car.pos), 2),
  look(below) {
    const up = unit(car.pos);
    if (!car.chase) {
      broland.sim.look({ position: car.at(car.spec.eye), forward: car.forward, up: car.up });
      return;
    }
    let eye = car.behind();
    const floor = Math.max(below.ground, below.water?.height ?? -Infinity) + 0.5;
    eye = add(eye, up, Math.max(0, floor - heightOf(eye)));
    broland.sim.look({ position: eye, forward: add(add(car.pos, up, 0.8), eye, -1) });
  },
  show(samples) {
    const speed = Math.hypot(...(car.vel ?? [0, 0, 0])) * 3.6;
    const s = samples[0].surface;
    const [grip] = car.grip(s);
    car.panel.textContent = `${speed.toFixed(0).padStart(3)} km/h   ${s.kind}   grip ${grip.toFixed(2)}` +
      `   wet ${(s.wetness * 100).toFixed(0)} %   snow ${(s.snow * 100).toFixed(0)} cm\n` +
      `wheels: ${samples.slice(0, 4).map((w) => w.surface.kind).join(" ")}   height ${heightOf(car.pos).toFixed(2)} m`;
  },

  // The steps below replace these.
  controls() {},
  physics() {},
  grip: () => [0.9, 0.015],
};

car.start();

car.physics = (dt, points, samples) => {
  const { mass, inertia, spring, damper, travel, drag } = car.spec;
  const { feet, normal } = car.footing(points, samples);
  const steps = Math.ceil(dt * 240), h = dt / steps; // fixed, small steps
  for (let n = 0; n < steps; n++) {
    let force = add([0, 0, 0], unit(car.pos), -9.81 * mass), torque = [0, 0, 0];
    const push = (at, f) => {
      force = add(force, f);
      torque = add(torque, cross(add(at, car.pos, -1), f));
    };
    car.wheels().forEach((wheel, i) => {
      const at = car.at(wheel); // where the wheel's bottom is with the spring let out
      const v = add(car.vel, cross(car.spin, add(at, car.pos, -1)));
      push(at, car.water(samples[i], at, v));
      const squeeze = dot(add(feet[i], at, -1), normal);
      if (squeeze <= 0) return; // in the air
      const load = Math.max(0, spring * Math.min(squeeze, travel) - damper * dot(v, normal));
      push(add(at, normal, squeeze), add(car.tyre(i, v, normal, load, samples[i]), normal, load));
    });
    const air = add(car.vel, samples[0].wind, -1);
    force = add(force, air, -0.6 * drag * Math.hypot(...air)); // 0.6 ≈ half the density of air
    car.vel = add(car.vel, force, h / mass);
    car.pos = add(car.pos, car.vel, h);
    [car.right, car.up, car.forward].forEach((axis, i) => {
      car.spin = add(car.spin, axis, (dot(torque, axis) * h) / inertia[i]);
    });
    car.forward = unit(add(car.forward, cross(car.spin, car.forward), h));
    const up = add(car.up, cross(car.spin, car.up), h);
    car.up = unit(add(up, car.forward, -dot(up, car.forward))); // keep the axes square
    car.right = cross(car.forward, car.up);
  }
};
car.tyre = () => [0, 0, 0]; // no grip yet
car.water = () => [0, 0, 0]; // no water yet

car.controls = (dt) => {
  const speed = car.vel ? dot(car.vel, car.forward) : 0;
  const go = car.key("KeyW", "ArrowUp"), back = car.key("KeyS", "ArrowDown");
  // S brakes, and from rest it reverses.
  const reversing = back && speed < 1 && speed > -6;
  car.throttle = go && speed > -1 ? 1 : reversing ? -0.5 : 0;
  car.brake = (back && !reversing) || (go && speed <= -1) ? 1 : 0;
  // Less lock at speed, and the wheels turn at a limited rate.
  const lock = Math.min(0.6, 20 / (speed * speed + 1));
  const want = lock * (car.key("KeyD", "ArrowRight") - car.key("KeyA", "ArrowLeft"));
  car.steer += clamp(want - car.steer, 1.5 * dt);
  // Z and X turn a standing car on the spot.
  const turn = car.key("KeyX") - car.key("KeyZ");
  if (turn && Math.abs(speed) < 1) car.forward = unit(add(car.forward, car.right, turn * dt));
};

car.tyre = (i, v, normal, load, sample) => {
  const front = i < 2, steer = front ? car.steer : 0;
  let along = add(add([0, 0, 0], car.forward, Math.cos(steer)), car.right, Math.sin(steer));
  along = unit(add(along, normal, -dot(along, normal))); // flat on the ground
  const side = cross(along, normal);
  const rolls = dot(v, along), slides = dot(v, side);
  const [grip, rolling] = car.grip(sample.surface);
  const { mass, power, force, brake } = car.spec;
  // Front-wheel drive: half for each front wheel.
  let push = front ? (car.throttle * Math.min(force, power / Math.max(1, Math.abs(rolls)))) / 2 : 0;
  // Brakes, mostly on the front wheels, stop short of locking them (anti-lock).
  // They and rolling resistance work against the motion, and fade out at rest.
  let drag = Math.min(car.brake * brake * (front ? 0.3 : 0.2), 0.9 * grip * load) + rolling * load;
  if (!front && car.key("Space")) drag += brake / 3; // handbrake
  push -= clamp(rolls * mass * 12, drag);
  // A tyre pushes back against sliding sideways, more the more it slides.
  // The rear tyres are the stiffer pair, which keeps the car from spinning.
  const stiffness = (front ? 5 : 8) * (load + mass * 2.5);
  let sideways = (-stiffness * slides) / Math.max(3, Math.abs(rolls));
  // All of it together cannot be more than grip × load.
  const share = (grip * load) / Math.max(Math.hypot(push, sideways), grip * load, 1e-9);
  return add(add([0, 0, 0], along, push * share), side, sideways * share);
};

// Grip, rolling resistance, and how much of the grip water takes away. Examples.
car.surfaces = {
  road: [0.95, 0.015, 0.3],
  rock: [0.8, 0.03, 0.3],
  dirt: [0.65, 0.04, 0.35],
  grass: [0.55, 0.08, 0.4],
  sand: [0.45, 0.15, 0],
  water: [0.4, 0.04, 0], // the bed under it
  snow: [0.25, 0.03, 0],
  ice: [0.1, 0.015, 0.3],
};
car.grip = ({ kind, wetness, snow }) => {
  const [grip, rolling, wet] = car.surfaces[kind];
  return [grip * (1 - wet * wetness), rolling + 0.1 * snow]; // deep snow holds the car back
};

// The force of water on one wheel's corner of the car.
car.water = (sample, at, v) => {
  if (!sample.water || onIce(sample)) return [0, 0, 0];
  const deep = Math.min(0.9, sample.water.height - heightOf(at));
  if (deep <= 0) return [0, 0, 0];
  const flow = add(v, sample.water.velocity, -1);
  const lift = add([0, 0, 0], unit(at), 3.2 * car.spec.mass * deep); // deep enough, the car floats
  return add(lift, flow, -deep * (300 + 150 * Math.hypot(...flow)));
};
```

## Next

- [Fly an airplane](fly-an-airplane.md)
- [Simulator API](../reference/simulator-api.md)
