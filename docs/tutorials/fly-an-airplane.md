# Fly an airplane

In this lesson you build a light airplane in five steps, take off from a road or flat land, fly it, stall it and land. You paste each step into the browser console. To stop at any time, press `Q` or type `plane.stop()`; the camera is yours again.

The engine gives the world, not the aircraft ([simulator API](../reference/simulator-api.md)). There is no airplane to see, because the engine draws no vehicle models, and you fly through trees. The numbers describe a light four-seat airplane as an example. This is not a flight model to learn flying from.

![Forested hills and snow mountains seen from the airplane, with airspeed and height readings](../images/plane-air.webp)
*In flight, with the readings.*

## Before you start

1. Open the app and go to fairly flat land. A straight [road](../how-to/draw-roads-and-rivers.md) of 1 km or more makes a good runway; flat grass works too.
2. Fly so that the camera is above the start of the runway, then open the browser console. Close the editor if it is open.
3. After pasting step 1, click the picture so that the keys reach the page.

The airplane starts facing north. `plane.start(270)` starts it facing west. Take off into the wind: the readings say where the wind comes from, and that number is the heading to start with. With the wind from the side, hold the stick a little towards it.

| Key | Airplane |
|---|---|
| `R` `F` | More or less power |
| `S` or `↓` | Pull: nose up |
| `W` or `↑` | Push: nose down |
| `A` `D` or `←` `→` | Roll left or right |
| `Z` `X` | Rudder and nose wheel |
| `K` `I` | Trim nose up or down |
| `Space` | Wheel brakes |
| `C` | Cockpit or a camera behind |
| `Backspace` | Start again |
| `Q` | Stop and give the camera back |

## Step 1: on the runway

This step makes the `plane` object, sets it on the ground below the camera and writes the readings.

The planet is round, so up is not one direction. At every place, up points away from the planet's centre: `unit(plane.pos)`. Gravity pulls the other way, and pitch, bank, height and vertical speed are all measured against it. After 100 km of flight, up has turned by 0.9°, and nothing in the program has to know.

```js
window.plane?.stop(); // a plane from an earlier paste

var add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
var cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
var unit = (a) => add([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));
var clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
var heightOf = (p) => Math.hypot(...p) - 6_360_000; // metres above sea level
var contact = (s) => (s.water && (s.surface.kind === "ice" || s.surface.under === "ice") ? s.water.height : s.ground);

var plane = {
  // A light four-seat aeroplane, as an example. Metres, kilograms, newtons.
  spec: {
    mass: 1100, inertia: [1800, 2700, 1300], // about the right, up and forward axes
    area: 16, span: 11, chord: 1.5, // the wing
    thrust: 2800, power: 96000, // at rest, and what the propeller gives the air at speed
  },
  // Nose, left and right main wheel: right, up, forward of the centre of mass; spring and damper.
  wheels: [[0, -1.35, 1.5, 20000, 3000], [-1.3, -1.35, -0.4, 35000, 4000], [1.3, -1.35, -0.4, 35000, 4000]],
  at: ([x, y, z]) => add(add(add(plane.pos, plane.right, x), plane.up, y), plane.forward, z),
  key: (...codes) => codes.some((code) => plane.keys.has(code)),

  start(heading = 0) { // degrees clockwise from north
    plane.stop();
    const here = broland.sim.frame(), a = (heading * Math.PI) / 180; // under the camera
    const forward = add(add([0, 0, 0], here.north, Math.cos(a)), here.east, Math.sin(a));
    Object.assign(plane, { home: { pos: here.origin, forward }, chase: false, keys: new Set() });
    plane.reset();
    plane.panel = document.body.appendChild(document.createElement("pre"));
    plane.panel.style.cssText = "position:fixed;left:50%;bottom:90px;translate:-50%;margin:0;padding:8px 14px;" +
      "background:#000a;color:#fff;font:14px monospace;pointer-events:none;z-index:9";
    plane.probe = broland.sim.probe();
    plane.off = broland.sim.onStep(plane.step);
    addEventListener("keydown", plane.down);
    addEventListener("keyup", plane.release);
  },
  reset() { // back to where it started, standing
    const { pos, forward } = plane.home;
    Object.assign(plane, {
      pos, forward, up: unit(pos), right: cross(forward, unit(pos)), placing: true, crashed: "",
      vel: [0, 0, 0], spin: [0, 0, 0], throttle: 0, trim: 0, elevator: 0, aileron: 0, rudder: 0,
    });
  },
  stop() {
    if (!plane.off) return;
    plane.off();
    plane.off = null;
    plane.probe.close();
    plane.panel.remove();
    removeEventListener("keydown", plane.down);
    removeEventListener("keyup", plane.release);
    broland.sim.look(null); // the camera is yours again
  },
  down(e) {
    if (e.metaKey || e.ctrlKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (/Arrow|Space|Backspace/.test(e.code)) e.preventDefault();
    plane.keys.add(e.code);
    if (e.code === "KeyC" && !e.repeat) plane.chase = !plane.chase;
    if (e.code === "Backspace") plane.reset();
    if (e.code === "KeyQ") plane.stop();
  },
  release: (e) => plane.keys.delete(e.code),

  // Once a frame. Points: the three wheels, the centre of mass, the chase camera.
  step(step) {
    const points = [...plane.wheels.map(plane.at), plane.pos, plane.behind()];
    const samples = plane.probe.sample(points);
    if (plane.placing) plane.place(samples);
    else if (!step.paused && !plane.crashed) {
      plane.controls(step.dt);
      plane.physics(step.dt, points, samples);
      plane.check(samples[3]);
    }
    plane.look(samples[4]);
    plane.show(samples[3]);
  },
  place(samples) {
    if (!samples.every((s) => s.ready)) return; // the sea takes a few frames
    const up = unit(plane.pos);
    plane.pos = add(plane.pos, up, contact(samples[3]) + 1.23 - heightOf(plane.pos));
    plane.forward = unit(add(plane.forward, up, -dot(plane.forward, up)));
    Object.assign(plane, { up, right: cross(plane.forward, up), placing: false });
  },

  behind() {
    const up = unit(plane.pos);
    return add(add(plane.pos, unit(add(plane.forward, up, -dot(plane.forward, up))), -14), up, 3);
  },
  look(below) {
    if (!plane.chase) {
      broland.sim.look({ position: plane.at([-0.3, 0.6, 0.5]), forward: plane.forward, up: plane.up });
      return;
    }
    let eye = plane.behind();
    const floor = Math.max(below.ground, below.water?.height ?? -Infinity) + 1;
    eye = add(eye, unit(eye), Math.max(0, floor - heightOf(eye)));
    broland.sim.look({ position: eye, forward: add(plane.pos, eye, -1), up: unit(plane.pos) });
  },
  // Height of the wheels above the ground.
  height: (below) => heightOf(plane.pos) - contact(below) - 1.23,
  show(below) {
    const up = unit(plane.pos);
    const north = unit(add([0, 0, 1], up, -up[2])), east = cross(north, up);
    const degrees = (r) => (r * 180) / Math.PI;
    const compass = (v) => (degrees(Math.atan2(dot(v, east), dot(v, north))) + 360) % 360;
    const air = Math.hypot(...add(plane.vel, below.wind, -1)) * 3.6;
    const heading = compass(plane.forward), windFrom = compass(add([0, 0, 0], below.wind, -1));
    const pitch = degrees(Math.asin(clamp(dot(plane.forward, up), 1)));
    const bank = degrees(Math.atan2(-dot(plane.right, up), dot(plane.up, up)));
    plane.panel.textContent =
      `airspeed ${air.toFixed(0).padStart(3)} km/h   height ${plane.height(below).toFixed(0)} m` +
      `   vertical ${dot(plane.vel, up).toFixed(1)} m/s\n` +
      `throttle ${(plane.throttle * 100).toFixed(0)} %   trim ${(plane.trim * 100).toFixed(0)}` +
      `   heading ${heading.toFixed(0)}°   pitch ${pitch.toFixed(0)}°   bank ${bank.toFixed(0)}°\n` +
      `wind ${Math.hypot(dot(below.wind, east), dot(below.wind, north)).toFixed(0)} m/s from ${windFrom.toFixed(0)}°` +
      `   ${below.surface.kind}   ${plane.stalled ? "STALL   " : ""}${plane.crashed}`;
  },

  // The steps below replace these.
  controls() {},
  physics() {},
  lift: () => [0, 0, 0],
  moments: () => [0, 0, 0],
  check() {},
};

plane.start();
```

You see the runway from the cockpit. The airspeed is not zero when there is wind.

## Step 2: wheels and power

The airplane is a rigid body on three sprung wheels. The propeller pulls along the nose, with less force at speed and in thin air (`airDensity`).

The motion is integrated with `step.dt`, the seconds that have passed, so the airplane moves the same on a slow and a fast computer, and it stops while time is paused. Each frame is cut into parts of at most 1/240 s to keep the springs steady.

```js
plane.controls = (dt) => {
  const axis = (positive, negative) => plane.key(...positive) - plane.key(...negative);
  plane.throttle = Math.max(0, Math.min(1, plane.throttle + 0.5 * dt * axis(["KeyR"], ["KeyF"])));
  plane.trim = clamp(plane.trim + 0.15 * dt * axis(["KeyK"], ["KeyI"]), 0.5);
  // The stick moves towards the keys, and back to the middle when they are let go.
  const move = (now, want) => now + clamp(want - now, 2 * dt);
  plane.elevator = move(plane.elevator, axis(["KeyS", "ArrowDown"], ["KeyW", "ArrowUp"])); // pull: nose up
  plane.aileron = move(plane.aileron, axis(["KeyD", "ArrowRight"], ["KeyA", "ArrowLeft"]));
  plane.rudder = move(plane.rudder, axis(["KeyX"], ["KeyZ"]));
};

plane.physics = (dt, points, samples) => {
  const { mass, inertia, thrust, power } = plane.spec;
  const air = samples[3]; // wind and density at the plane
  const feet = points.slice(0, 3).map((p, i) => add(p, unit(p), contact(samples[i]) - heightOf(p)));
  const steps = Math.ceil(dt * 240), h = dt / steps; // fixed, small steps
  for (let n = 0; n < steps; n++) {
    const up = unit(plane.pos);
    // The airspeed: how fast the plane moves through the air, not over the ground.
    const flow = add(plane.vel, air.wind, -1);
    const pull = (plane.throttle * Math.min(thrust, power / Math.max(1, Math.hypot(...flow))) * air.airDensity) / 1.225;
    let force = add(add([0, 0, 0], up, -9.81 * mass), plane.forward, pull);
    force = add(force, plane.lift(flow, air.airDensity));
    let torque = plane.moments(flow, air.airDensity);

    plane.wheels.forEach((wheel, i) => {
      const at = plane.at(wheel);
      const squeeze = dot(add(feet[i], at, -1), up);
      if (squeeze <= 0) return; // in the air
      const v = add(plane.vel, cross(plane.spin, add(at, plane.pos, -1)));
      const load = Math.max(0, wheel[3] * squeeze - wheel[4] * dot(v, up));
      const f = add(plane.tyre(i, v, up, load, samples[i]), up, load);
      force = add(force, f);
      torque = add(torque, cross(add(add(at, up, squeeze), plane.pos, -1), f));
    });

    plane.vel = add(plane.vel, force, h / mass);
    plane.pos = add(plane.pos, plane.vel, h);
    [plane.right, plane.up, plane.forward].forEach((axis, i) => {
      plane.spin = add(plane.spin, axis, (dot(torque, axis) * h) / inertia[i]);
    });
    plane.forward = unit(add(plane.forward, cross(plane.spin, plane.forward), h));
    const top = add(plane.up, cross(plane.spin, plane.up), h);
    plane.up = unit(add(top, plane.forward, -dot(top, plane.forward))); // keep the axes square
    plane.right = cross(plane.forward, plane.up);
  }
};

// Wheels roll along, hold sideways, and brake with Space. The nose wheel steers with the rudder.
plane.tyre = (i, v, normal, load, { surface }) => {
  const rolling = { road: 0.02, rock: 0.04, dirt: 0.05, grass: 0.08, sand: 0.2, snow: 0.1, ice: 0.02, water: 0.5 };
  const slippery = { ice: 0.15, snow: 0.35 }[surface.kind] ?? 1 - 0.3 * surface.wetness;
  const steer = i === 0 ? (0.4 * plane.rudder) / (1 + (Math.hypot(...v) / 10) ** 2) : 0; // less at speed
  let along = add(add([0, 0, 0], plane.forward, Math.cos(steer)), plane.right, Math.sin(steer));
  along = unit(add(along, normal, -dot(along, normal)));
  const side = cross(along, normal);
  const brake = i > 0 && plane.key("Space") ? 0.5 * slippery : 0;
  const push = -clamp(dot(v, along) * plane.spec.mass * 12, (rolling[surface.kind] + brake) * load);
  const speed = Math.abs(dot(v, along));
  const sideways = clamp((-12 * load * dot(v, side)) / Math.max(3, speed), 0.7 * slippery * load);
  return add(add([0, 0, 0], along, push), side, sideways);
};
```

Press `R` for power and roll along the runway. `F` takes the power off, `Space` brakes, `Z` and `X` steer.

## Step 3: the air

Everything the wing feels depends on the airspeed: the velocity less the `wind` at the airplane. The wind includes gusts, so they shake the airplane without further code. Lift grows with the angle of attack and with the square of the airspeed. Past about 18° the flow breaks away, lift falls and drag rises: the stall.

```js
// The angle of attack: between where the nose points and where the air comes from.
plane.attack = (flow) =>
  Math.hypot(...flow) > 1 ? Math.atan2(-dot(flow, plane.up), dot(flow, plane.forward)) : 0;

// Lift, drag and side force, newtons.
plane.lift = (flow, density) => {
  const speed = Math.hypot(...flow);
  if (speed < 1) return [0, 0, 0];
  const a = plane.attack(flow) + 0.05; // the wing is set at 3° to the body
  const sideslip = Math.asin(clamp(dot(flow, plane.right) / speed, 1));
  plane.stalled = a > 0.31;
  // Lift grows with the angle, then breaks down past about 18°.
  let cl = 5.2 * a;
  if (Math.abs(a) > 0.31) cl = Math.sign(a) * Math.max(5.2 * 0.31 - 6 * (Math.abs(a) - 0.31), Math.sin(2 * Math.abs(a)));
  const cd = 0.03 + (Math.abs(a) > 0.31 ? 1.5 * Math.sin(a) ** 2 : 0.053 * cl * cl);
  const q = 0.5 * density * speed * speed * plane.spec.area; // dynamic pressure × wing area
  const up = unit(cross(plane.right, flow)); // at right angles to the air
  return add(add(add([0, 0, 0], up, q * cl), flow, (-q * cd) / speed), plane.right, -q * 0.5 * sideslip);
};
```

Roll again. The air now pushes: a side wind moves you, and at high speed the wing carries much of the weight. You cannot raise the nose yet. Press `Backspace` before the land runs out.

## Step 4: controls

These turning forces keep the airplane pointing into the air that meets it, damp its turning, and add what the elevator, ailerons and rudder do.

```js
// The turning forces: what keeps the plane straight, and what the controls do.
plane.moments = (flow, density) => {
  const speed = Math.hypot(...flow);
  if (speed < 1) return [0, 0, 0];
  const { area, span, chord } = plane.spec;
  const a = plane.attack(flow);
  const sideslip = Math.asin(clamp(dot(flow, plane.right) / speed, 1));
  const q = 0.5 * density * speed * speed * area;
  const damp = 0.25 * density * speed * area; // air resists turning
  const rolling = dot(plane.spin, plane.forward);
  const pitching = dot(plane.spin, plane.right);
  const yawing = -dot(plane.spin, plane.up);
  const elevator = plane.elevator + plane.trim;
  // Nose up, right wing down, nose right.
  const pitch = q * chord * (0.025 - 0.8 * a + 0.3 * elevator) - damp * chord * chord * 12 * pitching;
  const roll = q * span * (0.06 * plane.aileron - 0.05 * sideslip) - damp * span * span * 0.5 * rolling;
  const yaw = q * span * (0.05 * sideslip + 0.05 * plane.rudder) - damp * span * span * 0.12 * yawing;
  return add(add(add([0, 0, 0], plane.right, pitch), plane.forward, roll), plane.up, -yaw);
};
```

Take off:

1. Press `Backspace`, then hold `R` until the throttle reads 100 %.
2. Keep straight with short presses on `Z` and `X`.
3. At about 110 km/h, pull with `S` until the pitch is about 8°. The airplane lifts off near 140 km/h.
4. Let go of the keys and press `S` or `W` briefly to hold 7° to 8°. It climbs about 4 m every second.

To turn, roll to 20° or 30° with `A` or `D`, then let go: the bank stays, or comes back only slowly. Pull slightly to keep your height, and roll back to level on the new heading. If you tire of holding the stick, trim with `K` and `I`.

To stall, climb to a few hundred metres, take the power off with `F`, and pull gently to hold your height as the speed falls. Near 96 km/h the readings say `STALL` and the airplane sinks. To recover, let go of `S`, give full power with `R`, and when the speed is above 130 km/h raise the nose gently. In our test this cost about 50 m of height.

## Step 5: landing and crashing

Until now the springs have taken any impact. This step ends the flight when the airplane hits it too hard, touches it with a wing or its roof, or goes into water.

```js
// Touching down too hard, on anything but the wheels, or in water ends the flight.
plane.check = (below) => {
  const up = unit(plane.pos);
  const low = plane.height(below);
  const wing = Math.abs(dot(plane.right, up)) * 5.5; // how far a wingtip is below the centre
  let why = "";
  if (below.water && !below.surface.under.includes("ice") && heightOf(plane.pos) - below.water.height < 1) why = "in the water";
  else if (low < -0.45) why = "hit the ground";
  else if (low + 1.23 < wing - 0.2 || (low < 0.3 && dot(plane.up, up) < 0.5)) why = "a wing or the roof touched";
  if (why) Object.assign(plane, { crashed: `CRASHED: ${why}. Backspace starts again.`, vel: [0, 0, 0] });
};
```

Land into the wind on the road or on flat ground:

1. Come down gently: reduce power and keep the speed near 120 to 140 km/h.
2. Keep the vertical speed above −3 m/s. A few metres above the ground, take the power off and raise the nose a little, so that the sink almost stops.
3. When the wheels are down, hold `Space` and steer with `Z` and `X`.

The height reading is above the ground below you, so it changes over hills. Rising ground can be hit while the airplane is flying level.

## What is left out

No flaps, engine torque, ground effect or fuel. There is no icing: the API gives temperature and humidity but no cloud data.

## The whole program

```js
window.plane?.stop(); // a plane from an earlier paste

var add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
var cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
var unit = (a) => add([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));
var clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
var heightOf = (p) => Math.hypot(...p) - 6_360_000; // metres above sea level
var contact = (s) => (s.water && (s.surface.kind === "ice" || s.surface.under === "ice") ? s.water.height : s.ground);

var plane = {
  // A light four-seat aeroplane, as an example. Metres, kilograms, newtons.
  spec: {
    mass: 1100, inertia: [1800, 2700, 1300], // about the right, up and forward axes
    area: 16, span: 11, chord: 1.5, // the wing
    thrust: 2800, power: 96000, // at rest, and what the propeller gives the air at speed
  },
  // Nose, left and right main wheel: right, up, forward of the centre of mass; spring and damper.
  wheels: [[0, -1.35, 1.5, 20000, 3000], [-1.3, -1.35, -0.4, 35000, 4000], [1.3, -1.35, -0.4, 35000, 4000]],
  at: ([x, y, z]) => add(add(add(plane.pos, plane.right, x), plane.up, y), plane.forward, z),
  key: (...codes) => codes.some((code) => plane.keys.has(code)),

  start(heading = 0) { // degrees clockwise from north
    plane.stop();
    const here = broland.sim.frame(), a = (heading * Math.PI) / 180; // under the camera
    const forward = add(add([0, 0, 0], here.north, Math.cos(a)), here.east, Math.sin(a));
    Object.assign(plane, { home: { pos: here.origin, forward }, chase: false, keys: new Set() });
    plane.reset();
    plane.panel = document.body.appendChild(document.createElement("pre"));
    plane.panel.style.cssText = "position:fixed;left:50%;bottom:90px;translate:-50%;margin:0;padding:8px 14px;" +
      "background:#000a;color:#fff;font:14px monospace;pointer-events:none;z-index:9";
    plane.probe = broland.sim.probe();
    plane.off = broland.sim.onStep(plane.step);
    addEventListener("keydown", plane.down);
    addEventListener("keyup", plane.release);
  },
  reset() { // back to where it started, standing
    const { pos, forward } = plane.home;
    Object.assign(plane, {
      pos, forward, up: unit(pos), right: cross(forward, unit(pos)), placing: true, crashed: "",
      vel: [0, 0, 0], spin: [0, 0, 0], throttle: 0, trim: 0, elevator: 0, aileron: 0, rudder: 0,
    });
  },
  stop() {
    if (!plane.off) return;
    plane.off();
    plane.off = null;
    plane.probe.close();
    plane.panel.remove();
    removeEventListener("keydown", plane.down);
    removeEventListener("keyup", plane.release);
    broland.sim.look(null); // the camera is yours again
  },
  down(e) {
    if (e.metaKey || e.ctrlKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (/Arrow|Space|Backspace/.test(e.code)) e.preventDefault();
    plane.keys.add(e.code);
    if (e.code === "KeyC" && !e.repeat) plane.chase = !plane.chase;
    if (e.code === "Backspace") plane.reset();
    if (e.code === "KeyQ") plane.stop();
  },
  release: (e) => plane.keys.delete(e.code),

  // Once a frame. Points: the three wheels, the centre of mass, the chase camera.
  step(step) {
    const points = [...plane.wheels.map(plane.at), plane.pos, plane.behind()];
    const samples = plane.probe.sample(points);
    if (plane.placing) plane.place(samples);
    else if (!step.paused && !plane.crashed) {
      plane.controls(step.dt);
      plane.physics(step.dt, points, samples);
      plane.check(samples[3]);
    }
    plane.look(samples[4]);
    plane.show(samples[3]);
  },
  place(samples) {
    if (!samples.every((s) => s.ready)) return; // the sea takes a few frames
    const up = unit(plane.pos);
    plane.pos = add(plane.pos, up, contact(samples[3]) + 1.23 - heightOf(plane.pos));
    plane.forward = unit(add(plane.forward, up, -dot(plane.forward, up)));
    Object.assign(plane, { up, right: cross(plane.forward, up), placing: false });
  },

  behind() {
    const up = unit(plane.pos);
    return add(add(plane.pos, unit(add(plane.forward, up, -dot(plane.forward, up))), -14), up, 3);
  },
  look(below) {
    if (!plane.chase) {
      broland.sim.look({ position: plane.at([-0.3, 0.6, 0.5]), forward: plane.forward, up: plane.up });
      return;
    }
    let eye = plane.behind();
    const floor = Math.max(below.ground, below.water?.height ?? -Infinity) + 1;
    eye = add(eye, unit(eye), Math.max(0, floor - heightOf(eye)));
    broland.sim.look({ position: eye, forward: add(plane.pos, eye, -1), up: unit(plane.pos) });
  },
  // Height of the wheels above the ground.
  height: (below) => heightOf(plane.pos) - contact(below) - 1.23,
  show(below) {
    const up = unit(plane.pos);
    const north = unit(add([0, 0, 1], up, -up[2])), east = cross(north, up);
    const degrees = (r) => (r * 180) / Math.PI;
    const compass = (v) => (degrees(Math.atan2(dot(v, east), dot(v, north))) + 360) % 360;
    const air = Math.hypot(...add(plane.vel, below.wind, -1)) * 3.6;
    const heading = compass(plane.forward), windFrom = compass(add([0, 0, 0], below.wind, -1));
    const pitch = degrees(Math.asin(clamp(dot(plane.forward, up), 1)));
    const bank = degrees(Math.atan2(-dot(plane.right, up), dot(plane.up, up)));
    plane.panel.textContent =
      `airspeed ${air.toFixed(0).padStart(3)} km/h   height ${plane.height(below).toFixed(0)} m` +
      `   vertical ${dot(plane.vel, up).toFixed(1)} m/s\n` +
      `throttle ${(plane.throttle * 100).toFixed(0)} %   trim ${(plane.trim * 100).toFixed(0)}` +
      `   heading ${heading.toFixed(0)}°   pitch ${pitch.toFixed(0)}°   bank ${bank.toFixed(0)}°\n` +
      `wind ${Math.hypot(dot(below.wind, east), dot(below.wind, north)).toFixed(0)} m/s from ${windFrom.toFixed(0)}°` +
      `   ${below.surface.kind}   ${plane.stalled ? "STALL   " : ""}${plane.crashed}`;
  },

  // The steps below replace these.
  controls() {},
  physics() {},
  lift: () => [0, 0, 0],
  moments: () => [0, 0, 0],
  check() {},
};

plane.start();

plane.controls = (dt) => {
  const axis = (positive, negative) => plane.key(...positive) - plane.key(...negative);
  plane.throttle = Math.max(0, Math.min(1, plane.throttle + 0.5 * dt * axis(["KeyR"], ["KeyF"])));
  plane.trim = clamp(plane.trim + 0.15 * dt * axis(["KeyK"], ["KeyI"]), 0.5);
  // The stick moves towards the keys, and back to the middle when they are let go.
  const move = (now, want) => now + clamp(want - now, 2 * dt);
  plane.elevator = move(plane.elevator, axis(["KeyS", "ArrowDown"], ["KeyW", "ArrowUp"])); // pull: nose up
  plane.aileron = move(plane.aileron, axis(["KeyD", "ArrowRight"], ["KeyA", "ArrowLeft"]));
  plane.rudder = move(plane.rudder, axis(["KeyX"], ["KeyZ"]));
};

plane.physics = (dt, points, samples) => {
  const { mass, inertia, thrust, power } = plane.spec;
  const air = samples[3]; // wind and density at the plane
  const feet = points.slice(0, 3).map((p, i) => add(p, unit(p), contact(samples[i]) - heightOf(p)));
  const steps = Math.ceil(dt * 240), h = dt / steps; // fixed, small steps
  for (let n = 0; n < steps; n++) {
    const up = unit(plane.pos);
    // The airspeed: how fast the plane moves through the air, not over the ground.
    const flow = add(plane.vel, air.wind, -1);
    const pull = (plane.throttle * Math.min(thrust, power / Math.max(1, Math.hypot(...flow))) * air.airDensity) / 1.225;
    let force = add(add([0, 0, 0], up, -9.81 * mass), plane.forward, pull);
    force = add(force, plane.lift(flow, air.airDensity));
    let torque = plane.moments(flow, air.airDensity);

    plane.wheels.forEach((wheel, i) => {
      const at = plane.at(wheel);
      const squeeze = dot(add(feet[i], at, -1), up);
      if (squeeze <= 0) return; // in the air
      const v = add(plane.vel, cross(plane.spin, add(at, plane.pos, -1)));
      const load = Math.max(0, wheel[3] * squeeze - wheel[4] * dot(v, up));
      const f = add(plane.tyre(i, v, up, load, samples[i]), up, load);
      force = add(force, f);
      torque = add(torque, cross(add(add(at, up, squeeze), plane.pos, -1), f));
    });

    plane.vel = add(plane.vel, force, h / mass);
    plane.pos = add(plane.pos, plane.vel, h);
    [plane.right, plane.up, plane.forward].forEach((axis, i) => {
      plane.spin = add(plane.spin, axis, (dot(torque, axis) * h) / inertia[i]);
    });
    plane.forward = unit(add(plane.forward, cross(plane.spin, plane.forward), h));
    const top = add(plane.up, cross(plane.spin, plane.up), h);
    plane.up = unit(add(top, plane.forward, -dot(top, plane.forward))); // keep the axes square
    plane.right = cross(plane.forward, plane.up);
  }
};

// Wheels roll along, hold sideways, and brake with Space. The nose wheel steers with the rudder.
plane.tyre = (i, v, normal, load, { surface }) => {
  const rolling = { road: 0.02, rock: 0.04, dirt: 0.05, grass: 0.08, sand: 0.2, snow: 0.1, ice: 0.02, water: 0.5 };
  const slippery = { ice: 0.15, snow: 0.35 }[surface.kind] ?? 1 - 0.3 * surface.wetness;
  const steer = i === 0 ? (0.4 * plane.rudder) / (1 + (Math.hypot(...v) / 10) ** 2) : 0; // less at speed
  let along = add(add([0, 0, 0], plane.forward, Math.cos(steer)), plane.right, Math.sin(steer));
  along = unit(add(along, normal, -dot(along, normal)));
  const side = cross(along, normal);
  const brake = i > 0 && plane.key("Space") ? 0.5 * slippery : 0;
  const push = -clamp(dot(v, along) * plane.spec.mass * 12, (rolling[surface.kind] + brake) * load);
  const speed = Math.abs(dot(v, along));
  const sideways = clamp((-12 * load * dot(v, side)) / Math.max(3, speed), 0.7 * slippery * load);
  return add(add([0, 0, 0], along, push), side, sideways);
};

// The angle of attack: between where the nose points and where the air comes from.
plane.attack = (flow) =>
  Math.hypot(...flow) > 1 ? Math.atan2(-dot(flow, plane.up), dot(flow, plane.forward)) : 0;

// Lift, drag and side force, newtons.
plane.lift = (flow, density) => {
  const speed = Math.hypot(...flow);
  if (speed < 1) return [0, 0, 0];
  const a = plane.attack(flow) + 0.05; // the wing is set at 3° to the body
  const sideslip = Math.asin(clamp(dot(flow, plane.right) / speed, 1));
  plane.stalled = a > 0.31;
  // Lift grows with the angle, then breaks down past about 18°.
  let cl = 5.2 * a;
  if (Math.abs(a) > 0.31) cl = Math.sign(a) * Math.max(5.2 * 0.31 - 6 * (Math.abs(a) - 0.31), Math.sin(2 * Math.abs(a)));
  const cd = 0.03 + (Math.abs(a) > 0.31 ? 1.5 * Math.sin(a) ** 2 : 0.053 * cl * cl);
  const q = 0.5 * density * speed * speed * plane.spec.area; // dynamic pressure × wing area
  const up = unit(cross(plane.right, flow)); // at right angles to the air
  return add(add(add([0, 0, 0], up, q * cl), flow, (-q * cd) / speed), plane.right, -q * 0.5 * sideslip);
};

// The turning forces: what keeps the plane straight, and what the controls do.
plane.moments = (flow, density) => {
  const speed = Math.hypot(...flow);
  if (speed < 1) return [0, 0, 0];
  const { area, span, chord } = plane.spec;
  const a = plane.attack(flow);
  const sideslip = Math.asin(clamp(dot(flow, plane.right) / speed, 1));
  const q = 0.5 * density * speed * speed * area;
  const damp = 0.25 * density * speed * area; // air resists turning
  const rolling = dot(plane.spin, plane.forward);
  const pitching = dot(plane.spin, plane.right);
  const yawing = -dot(plane.spin, plane.up);
  const elevator = plane.elevator + plane.trim;
  // Nose up, right wing down, nose right.
  const pitch = q * chord * (0.025 - 0.8 * a + 0.3 * elevator) - damp * chord * chord * 12 * pitching;
  const roll = q * span * (0.06 * plane.aileron - 0.05 * sideslip) - damp * span * span * 0.5 * rolling;
  const yaw = q * span * (0.05 * sideslip + 0.05 * plane.rudder) - damp * span * span * 0.12 * yawing;
  return add(add(add([0, 0, 0], plane.right, pitch), plane.forward, roll), plane.up, -yaw);
};

// Touching down too hard, on anything but the wheels, or in water ends the flight.
plane.check = (below) => {
  const up = unit(plane.pos);
  const low = plane.height(below);
  const wing = Math.abs(dot(plane.right, up)) * 5.5; // how far a wingtip is below the centre
  let why = "";
  if (below.water && !below.surface.under.includes("ice") && heightOf(plane.pos) - below.water.height < 1) why = "in the water";
  else if (low < -0.45) why = "hit the ground";
  else if (low + 1.23 < wing - 0.2 || (low < 0.3 && dot(plane.up, up) < 0.5)) why = "a wing or the roof touched";
  if (why) Object.assign(plane, { crashed: `CRASHED: ${why}. Backspace starts again.`, vel: [0, 0, 0] });
};
```

## Next

- [Look up the weather](../how-to/look-up-weather.md)
- [Simulator API](../reference/simulator-api.md)
