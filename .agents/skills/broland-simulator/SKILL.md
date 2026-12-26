---
name: broland-simulator
description: "Build a boat, car, airplane or other simulator on BROLAND's window.broland.sim. Use when writing code that reads the ground, water, wind or weather at points, or that takes the camera."
---

# Build a simulator on BROLAND

Read `docs/reference/simulator-api.md` first, then the guide that fits:

- Car: `docs/tutorials/drive-a-car.md`
- Airplane: `docs/tutorials/fly-an-airplane.md`
- Boat: `docs/how-to/float-a-boat.md`
- Weather at a point: `docs/how-to/look-up-weather.md`
- Dirt, road, water, snow or ice: `docs/how-to/sample-the-ground.md`

## What goes wrong most

- Integrate motion with `step.dt`, not `weatherDt`: the weather's clock may run 3600 times faster.
- Keep each index of `probe.sample(points)` for the same point from step to step, and do not keep the returned objects: the next call rewrites them.
- Do nothing with a point until `ready`. Reset your state when `step.jumped` is true.
- Positions are metres from the planet's centre, in axes that turn with it. Up is the direction of the position, and differs from place to place. Use `sim.frame(at)`.
- `wind` is where the air moves to. The wind on a vehicle is `wind` less its own velocity.
- All probes hold 128 points together. Close a probe when done.
- Give the camera back with `sim.look(null)` when the simulator stops.
- Trees are not reported, and there are no bridges.

The engine supplies the world. Physics, controls, sound and the picture of the vehicle are the simulator's own.
