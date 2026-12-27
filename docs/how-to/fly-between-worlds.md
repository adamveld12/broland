# Fly between worlds

A rocket from a low orbit of Terra to a landing on Luna. Paste it into the console and hold a [time button](../reference/interface.md) to get there sooner: the trip takes about five days of the clock. The calls are in the [simulator API](../reference/simulator-api.md#other-bodies).

The plan is half an ellipse about Terra, made in the system's axes (`"Sun"`), which do not turn: leave from the side away from where `luna.at(time)` says the Moon will be. The flight is integrated in the axes of the body you are at, and `step.bodyChanged` carries it across when that body changes. Gravity is from every mass, so the Moon's pull is felt all the way.

```js
const sim = broland.sim;
const [terra, luna] = ["Terra", "Luna"].map((name) => sim.bodies.find((body) => body.name === name));
const add = (a, b, k = 1) => a.map((x, i) => x + k * b[i]);
const times = (a, k) => a.map((x) => x * k);
const unit = (a) => times(a, 1 / Math.hypot(...a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const BRAKE = 8, THRUST = 30; // m/s²: braking as planned, and the most the engine gives

// The plan. The transfer time depends on how far the Moon is on arrival, and that on the time.
const mu = 6.6743e-11 * terra.mass, low = terra.radius + 200_000, start = sim.time;
const moon = (time) => [add(luna.at(time).position, terra.at(time).position, -1), add(luna.at(time).velocity, terra.at(time).velocity, -1)];
let duration = 4 * 86400, axis;
for (let i = 0; i < 20; i++) {
  axis = (low + Math.hypot(...moon(start + duration)[0])) / 2;
  duration = Math.PI * Math.sqrt(axis ** 3 / mu);
}
const [there, moving] = moon(start + duration);
const out = times(unit(there), -1), along = cross(unit(cross(there, moving)), out);
let craft = sim.convert(
  add(terra.at(start).position, out, low),
  add(terra.at(start).velocity, along, Math.sqrt(mu * (2 / low - 1 / axis))),
  "Sun", sim.body, start,
);

// What the craft feels in the turning axes: the pull, Coriolis, centrifugal and its own thrust.
const felt = (p, v, time, thrust) => {
  const g = sim.gravity(p, time), w = (2 * Math.PI) / sim.body.day;
  return [g[0] + 2 * w * v[1] + w * w * p[0] + thrust[0], g[1] - 2 * w * v[0] + w * w * p[1] + thrust[1], g[2] + thrust[2]];
};
const rk4 = ({ position: p, velocity: v }, time, h, thrust) => {
  const a1 = felt(p, v, time, thrust), v2 = add(v, a1, h / 2);
  const a2 = felt(add(p, v, h / 2), v2, time + h / 2, thrust), v3 = add(v, a2, h / 2);
  const a3 = felt(add(p, v2, h / 2), v3, time + h / 2, thrust), v4 = add(v, a3, h);
  const a4 = felt(add(p, v3, h), v4, time + h, thrust);
  return {
    position: add(p, add(add(v, v2, 2), add(v3, v4, 0.5), 2), h / 6),
    velocity: add(v, add(add(a1, a2, 2), add(a3, a4, 0.5), 2), h / 6),
  };
};

let time = start, landing = false;
const stop = sim.onStep((step) => {
  // The same craft in the new body's axes.
  if (step.bodyChanged) craft = sim.convert(craft.position, craft.velocity, step.bodyChanged, step.body, time);
  while (time < step.time) {
    const near = sim.convert(craft.position, craft.velocity, sim.body, luna, time);
    const height = Math.hypot(...near.position) - luna.radius, speed = Math.hypot(...near.velocity);
    if (height <= 0) {
      console.log(`down on Luna at ${speed.toFixed(1)} m/s after ${((time - start) / 86400).toFixed(2)} days`);
      return stop();
    }
    landing ||= height < speed ** 2 / (2 * BRAKE);
    const h = Math.min(step.time - time, landing ? 0.1 : 10);
    let thrust = [0, 0, 0];
    if (landing) {
      // Straight down over the turning ground, slower the lower, 2 m/s at the end.
      const down = times(unit(near.position), -Math.min(Math.sqrt(2 * BRAKE * height), height / 4) - 2);
      const aim = sim.convert(near.position, down, luna, sim.body, time).velocity;
      thrust = add(times(add(aim, craft.velocity, -1), 2), felt(craft.position, craft.velocity, time, thrust), -1);
      thrust = times(thrust, Math.min(1, THRUST / Math.hypot(...thrust)));
    }
    craft = rk4(craft, time, h, thrust);
    time += h;
  }
});
```

## What the engine does on the way

The body you are at follows the camera, so a craft whose camera stays behind never changes worlds. `step.bodyChanged` is set once, in the step where another body takes over.

- The world ahead is made beside the one you are at, from up to 30 seconds before its reach at the present speed. If it is not ready in time, you stay in the old world a little longer. The keys then cannot take the camera nearer than 5 radii, but `sim.look` can.
- `broland.sim` and `broland.scene` stay the same objects. Listeners, probes, hulls and what you added to the scene stay too. A hull is nowhere until its next `move`, and all points are in the new axes.
- `scene.lighting` is another object at each world. A pipeline made from the last one can still draw, but with that world's radius and light: make it again when the object changes.
- `broland.world` is undefined where nothing can be edited, as on Luna. Terra's edits are saved when you leave and are there when you return.

## Notes

- To ride along, call `sim.look({ position: craft.position, forward })` in the step.
- `luna.radius` is the mean: the ground there is higher or lower. Once `sim.body` is Luna, `sim.probe` gives it.
- Clock sliders move the planets under a craft in flight. Start again when `step.jumped`.
