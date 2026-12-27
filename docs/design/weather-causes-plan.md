# Weather from causes: build plan

How [the design](weather-causes.md) is built with several agents at once, and lands as one pull request.

Launch bar: heat, pressure and wind, with waves and clouds that fit them. Hurricanes and local winds are not in it. After that the values are tuned from feedback.

## Fixed before anyone starts

The main agent writes these first, in one commit. It type checks, and the engine runs as before. Every agent starts from it.

| File | What it fixes |
|---|---|
| `src/weather/heat.ts` | `Season`, and the functions that give sea temperature, land and sea swing, and contrast |
| `src/weather/systems.ts` | How many centres of each kind, their order, and the numbers each one has |
| `src/weather/pressure.ts` | The interface between pressure and wind: the table of centres, and pressure and slope at a point |

Rules that all parts share:

- Pressure is in hPa, as a difference from 1013. A low is negative.
- The season comes from the clock, not from the weather's own time, and a look into the past uses today's season.
- The GPU has the same formulas, with the same names in the same order.

## Parts

All start together. Each has its own worktree, owns its files and changes no others.

| Agent | Work | Files | Lines | Tokens |
|---|---|---|---|---|
| Heat | Season in the temperature of the air, snow and ice, on CPU and GPU | `src/weather/heat.ts`, `local.ts`, `src/precipitation/` | 150 | 1.5 M |
| Pressure | Belts, depths, highs, tropical storms, land centres; tuned to the targets | `src/weather/systems.ts`, `pressure.ts`, `pressure.wgsl` | 350 | 3 M |
| Wind | Wind from the slope, the jet, CPU and GPU compared, storm search | `src/wind/` | 250 | 2.5 M |
| Waves | Fetch that ends where the storm's wind ends | `src/ocean/state.ts` | 60 | 1 M |
| Sky | Highs that clear the sky, clouds by depth | `src/weather/map.wgsl` | 80 | 1.5 M |

The main agent owns `src/globe.ts`, `src/weather/index.ts` and `src/shell/hud.ts`, and puts in the lines that others need there.

## Order

```mermaid
flowchart LR
  A[Shared interfaces] --> B[Heat]
  A --> C[Pressure]
  A --> D[Wind]
  A --> E[Waves]
  A --> F[Sky]
  B --> G[Combine]
  C --> G
  D --> G
  E --> G
  F --> G
  G --> H[Tune to the targets]
  H --> I[Look at it in the page]
  I --> J[Docs and pull request]
```

Wind and Pressure meet at one interface, so both can be written and tested alone. Their numbers can only be tuned together, which happens after combining.

## Checks

| What | How |
|---|---|
| Every commit | `bun run check` |
| Wind, storms and waves against the targets | A script that samples the real code over the sea, for a year of weather |
| CPU and GPU wind | The same thousands of points on both, near centres, the equator and the poles |
| Looks | Pictures before and after: the start, storm at sea, inside a high, from orbit, a winter coast |
| Cost | GPU time a frame before and after, never above 7 ms |
| Games | Sailing and bush planes start and play |

## Rules for every agent

- Sonnet at medium effort or lower. One worktree each, no commits or pushes.
- 30 minutes, then a report with what is missing.
- No browser. The main agent looks at the page once, after combining.
- No ticket or pull request numbers in comments.

## Landing

One branch, `feat/weather-causes`, with one commit for each part, and one pull request. It stays open while the values are tuned from feedback. The reference pages for wind, weather and the ocean change in the same pull request.
