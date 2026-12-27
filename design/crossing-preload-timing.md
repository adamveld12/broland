# Crossing preload: timing

The wait before the next world's terrain shows, before and after three changes.

## Result

| Median `total` (ms) | Before | After |
|---|---|---|
| Terra → Luna, first visit | 933 | 883 |
| Terra → Luna, again | 833 | 751 |
| Luna → Terra, first visit | 8483 | 1318 |
| Luna → Terra, again | 8566 | 1133 |

## How it was measured

- Google Chrome, headless, WebGPU on Metal (Apple `metal-3`), 1280×800, production builds.
- Each crossing logs one `[crossing]` line to the browser console.
- The camera was put straight 200 km above the other body with `sim.look`, at 37.62° S 164.903° W, and held there. The old world stays on screen until the switch, so `total` is the whole wait. The flight in [fly between worlds](../docs/how-to/fly-between-worlds.md) was not run: there the 30 s look-ahead hides some or all of the wait.
- One session is Luna, Terra, Luna, Terra, with 12 s at each. Three sessions per build, each with a new browser profile, builds interleaved. Values are medians of 3.
- The system's Metal shader cache was warm (one session run first). In that first session the Terra → Luna compile took 849 ms, against about 60 ms afterwards (one run).
- "First visit" is the first change to that body by a crossing. Terra is the world the page starts in, so it was built once at load, but not by a crossing.

Stages: `rehearsal` finds the pipelines, `compile` compiles them, `build` makes the world, `restore` loads its saved edits, `ready` is the wait for loading after that. `total` runs from the start of the making to the switch. `made` (0–14 ms) is left out.

## Terra → Luna (ms)

| Stage | First: before | First: after | Again: before | Again: after |
|---|---|---|---|---|
| rehearsal | 97 | 82 | 71 | skipped |
| compile | 60 | 58 | 2 | skipped |
| build | 75 | 55 | 66 | 62 |
| restore | 0 | 0 | 0 | 0 |
| ready | 686 | 671 | 680 | 668 |
| **total** | **933** | **883** | **833** | **751** |

## Luna → Terra (ms)

| Stage | First: before | First: after | Again: before | Again: after |
|---|---|---|---|---|
| rehearsal | 320 | 189 | 298 | skipped |
| compile | 4 | 7 | 4 | skipped |
| build | 295 | 190 | 296 | 192 |
| restore | 47 | 41 | 40 | 47 |
| ready | 7767 | 880 | 7907 | 881 |
| **total** | **8483** | **1318** | **8566** | **1133** |

## What each change gave

Median `total` (ms) with the changes added one at a time:

| Build | T→L first | T→L again | L→T first | L→T again |
|---|---|---|---|---|
| Timing only | 933 | 833 | 8483 | 8566 |
| + switch once the ground is loaded | 916 | 833 | 1550 | 1549 |
| + several making steps a frame | 917 | 818 | 1300 | 1250 |
| + pipelines kept per body | 883 | 751 | 1318 | 1133 |

1. **Switch once terrain and relief are loaded:** nearly all of the gain, about 7 s on arrival at Terra. Nothing changes for Luna, which only ever waited for those two.
2. **Several making steps a frame (4 ms):** about 250–300 ms on Terra. Little on Luna, whose making has few steps.
3. **Pipelines kept per body:** skips rehearsal and compile on later visits, about 80 ms on Luna and 120 ms on Terra. The "first visit" difference between the last two rows is run-to-run noise. With a cold shader cache the first compile costs more, but only the first visit pays it, with or without this change.

What is left on arrival is mostly `ready`: about 0.7 s on Luna and 0.9 s on Terra for the ground itself and the 10 quiet frames.

## Pop-in after the early switch

Screenshots at the switch and 2 s and 15 s after it (one run each, not kept in the repository):

- **200 km:** no visible difference between the three.
- **3 km (1 km above the ground):** rivers and a road in the valley are missing at the switch and 2 s later, and there at 15 s. The clouds also differ at 15 s; some of that may be ordinary drift.

## When each system settles on Terra

Luna → Terra, ms. `after switch` is 0 for a system settled before it. These come from the second `[crossing]` line, which gives the last time each system went from loading to settled.

| System | 200 km: after start | 200 km: after switch | 3 km: after start | 3 km: after switch |
|---|---|---|---|---|
| vectors | ≤474 | 0 | 25689 | 24289 |
| rivers | ≤474 | 0 | 25699 | 24299 |
| roads | ≤474 | 0 | ≤424 | 0 |
| clouds | 8100 | 6783 | 8135 | 6735 |

200 km is the median of 3 runs (switch at 1318 ms), 3 km one run (switch at 1400 ms). `≤` means already settled at the first check.

- At 200 km only the clouds are still loading, and they account for the 7–8 s the switch used to wait. The camera is above the altitudes where vectors (100 km), rivers (100 km) and roads (5 km) load anything.
- Rivers and roads are both built from vector data, so what they show cannot be complete before the vectors they need have loaded. Neither waits for `vectors.settled`: each counts as settled while it has nothing to build.
- At 3 km roads never went back to loading, probably because no road is within their range there.
- At 3 km `vectors` stays busy well after the rivers first appear (they are in the 15 s screenshot).

## Risks and limits

- Vectors, rivers, roads and clouds now load while Terra is on screen. Where vectors reshape the ground, terrain can change after the switch, and a camera standing on it would be affected. This was not tested.
- Until they load, `sim` readings that depend on them (rails, river ice) can be incomplete.
- The loading work after the switch now shares the frame with the picture. Frame times were not measured.
- The 4 ms budget does not cut a long step short.
- Kept pipelines stay in memory for the session. A lost device stops the engine, so they are not rebuilt.
- Only one desktop GPU and browser were measured.
