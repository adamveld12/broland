# Crossing preload: timing

The wait before the next world's terrain shows, without and with two changes: switching once the ground is loaded, and running several making steps a frame.

## Result

| Median `total` (ms) | Before | After |
|---|---|---|
| Terra → Luna | 1388 | 1358 |
| Luna → Terra | 10709 | 2875 |

Before is `main` (6aac557) with the timing log only; after is this branch.

## How it was measured

- Google Chrome, headless, WebGPU on Metal (Apple `metal-3`), 1280×800, production builds.
- Each crossing logs one `[crossing]` line to the browser console.
- The camera was put straight 200 km above the other body with `sim.look`, at 37.62° S 164.903° W, and held there. The old world stays on screen until the switch, so `total` is the whole wait. The flight in [fly between worlds](../docs/how-to/fly-between-worlds.md) was not run: there the 30 s look-ahead hides some or all of the wait.
- One session is Luna, Terra, Luna, Terra, with 14 s at each. Three sessions per build, each with a new browser profile, builds interleaved. Each value is the median of 6 crossings; first and later visits are alike, as nothing is kept between them.
- The system's Metal shader cache was warm (one session run first).

Stages: `rehearsal` finds the pipelines, `compile` compiles them one a frame, `build` makes the world, `restore` loads its saved edits, `ready` is the wait for loading after that. `total` runs from the start of the making to the switch. `made` (0 ms) is left out.

| Stage (ms) | T→L before | T→L after | L→T before | L→T after |
|---|---|---|---|---|
| rehearsal | 92 | 73 | 334 | 202 |
| compile | 534 | 528 | 1554 | 1550 |
| build | 71 | 62 | 345 | 187 |
| restore | 0 | 0 | 47 | 48 |
| ready | 676 | 673 | 8413 | 882 |
| **total** | **1388** | **1358** | **10709** | **2875** |

## What each change gave

- **Switch once terrain and relief are loaded:** `ready` on Terra falls by about 7.5 s. Nothing changes for Luna, which only ever waited for those two.
- **Several making steps a frame (4 ms):** `rehearsal` and `build` on Terra fall by about 290 ms together. Little on Luna, whose making has few steps.

What is left on arrival at Terra is mostly `compile` (about 1.55 s, at one pipeline a frame) and `ready` for the ground itself. Keeping pipelines between visits is not part of this change.

## When each system settles on Terra

The second `[crossing]` line gives the last time each system went from loading to settled. At 200 km, median of the same 6 crossings (switch at 2875 ms):

| System | After start (ms) | After switch (ms) |
|---|---|---|
| vectors, rivers, roads | 1983 | 0 |
| clouds | 10676 | 7760 |

Only the clouds are still loading at the switch. The camera is above the altitudes where vectors (100 km), rivers (100 km) and roads (5 km) load anything, so their time is just the first check.

At 3 km, one run made before `main`'s change to how worlds are made: vectors and rivers settled 24 s after the switch, roads at the first check, clouds 6.7 s after it. Rivers and roads are both built from vector data, but neither waits for `vectors.settled`: each counts as settled while it has nothing to build.

## Pop-in after the early switch

Screenshots at the switch and 2 s and 15 s after it, one run each, also made before `main`'s change:

- **200 km:** no visible difference between the three.
- **3 km (1 km above the ground):** rivers and a road in the valley are missing at the switch and 2 s later, and there at 15 s. The clouds also differ at 15 s; some of that may be ordinary drift.

## Risks and limits

- Vectors, rivers, roads and clouds now load while Terra is on screen. Where vectors reshape the ground, terrain can change after the switch, and a camera standing on it would be affected. This was not tested.
- Until they load, `sim` readings that depend on them (rails, river ice) can be incomplete.
- The loading work after the switch shares the frame with the picture. Frame times were not measured, so the effect of the 4 ms budget on `main`'s work to avoid long frames is unknown.
- The budget does not cut a long step short.
- Only one desktop GPU and browser were measured.
