# Architecture

BROLAND is one page with no runtime dependencies. TypeScript decides what to do, WGSL does the heavy work, `src/globe.ts` wires the modules of one world together, and `src/main.ts` runs the frame. This page explains how they fit and why.

## The shape

```mermaid
flowchart TD
  accTitle: The modules of the engine and which of them use which
  main["<b>main.ts</b><br/>device, camera and page, runs the frame"]
  globe["<b>globe.ts</b><br/>all systems of one body"]
  ui["<b>Interface</b><br/>shell, studio, editor, paint tabs, world"]
  sim["<b>sim</b><br/>the world as a simulator sees it"]
  view["<b>Picture</b><br/>sky, clouds, terrain, plants, ocean, rivers, roads, fall, lightning, shadows, relief"]
  nav["<b>nav</b><br/>camera, walking, flying"]
  model["<b>Model of the planet</b><br/>planet, vector, paint store, weather, wind, precipitation, flora, forest"]
  contracts["<b>contracts.ts</b>"]

  main --> globe
  main --> nav
  globe --> ui
  globe --> view
  globe --> model
  globe --> sim
  ui --> model
  ui --> nav
  view --> model
  sim --> view
  sim --> model
  sim --> nav
  nav --> contracts
  view --> contracts
  model --> contracts
```

| Folder | Does |
|---|---|
| `src/planet/` | The ground: height and biomes on the CPU, tile production on the GPU |
| `src/vector/` | Rivers, lakes, islands and roads as splines |
| `src/paint/` | What was painted by hand, and the brush |
| `src/terrain/` | Which tiles to draw, their cache and the terrain pass |
| `src/flora/`, `src/forest/`, `src/plants/` | Species meshes, what grows where and the far forest, drawing plants |
| `src/rocks/` | Boulders on bare ground |
| `src/weather/`, `src/wind/`, `src/precipitation/` | The weather map, the wind, rain and snow |
| `src/clouds/`, `src/sky/` | Clouds, atmosphere and lighting |
| `src/post/` | Post-processing stages: SSAO, motion blur, bloom, tone mapping, FXAA |
| `src/ocean/`, `src/rivers/`, `src/roads/` | Water and roads near the camera |
| `src/shadows/`, `src/relief/` | Tree shadows and terrain shadows |
| `src/fall/`, `src/lightning/` | Falling rain and snow, bolts |
| `src/nav/` | Camera, walking, flying, frames of reference |
| `src/sim/` | The world as a simulator sees it, including what the ground is made of, and the lent camera |
| `src/shell/`, `src/studio/`, `src/editor/`, `src/world/` | Readouts, the editor panel, feature editing, saving |

The diagram is a summary. The order of work in one frame is in [The frame](../reference/frame.md).

## One world at a time

A `Globe` (`src/globe.ts`) is everything that belongs to one body. The device, targets, post-processing, readouts, editor panel, camera, and the `sim` and `scene` that games hold outlive it. When a globe opens, it gives those two the parts of its world that they read, as one object.

`src/crossing.ts` changes the world in flight:

1. When the camera's way leads to another body, it makes that body's globe aside and lets it load the view from there.
2. Once the camera is within the body's reach and the globe is ready, the navigator converts the camera to the new axes, and the new globe is shown.
3. The old globe saves its edits and is freed. A globe that is no longer wanted is freed too. At most two exist at once.

Far from its body a globe fades into the ball that other worlds show of it (`src/bodies/balls.ts`), so both sides of a change draw the same.

- `makeGlobe` yields between systems. `makeAside` uses that to make a world while another is shown: it first runs the making against a device that only notes the pipelines (`src/rehearsal.ts`), compiles those one a frame, then makes one system a frame with them.
- `src/owned.ts` counts the GPU memory made through a globe's device and frees all of it in `destroy()`. A system needs a `destroy` of its own only for workers.
- A body of bare ground, as Luna and Mars, has no sea, clouds or plants, and is made by `makeBare`. With `body.arid` it has air, wind and boulders too. `src/absent.ts` stands in for what the ground's shaders and the simulators read of them.
- No module keeps anything of a world in a constant or variable of its own, as two can exist at once.

## What may import what

The compiler does not enforce layers. These are the habits the code follows.

- `src/contracts.ts` imports nothing from the engine. Anything may import it.
- Only `globe.ts` and `main.ts` know every module. Nothing else imports them.
- The model (`planet`, `vector`, `paint`, weather) runs without the renderers that show it. It is what collision, the editor and simulators ask.
- A renderer takes another system through an interface in `contracts.ts` (`Lighting`, `CloudField`, `OceanSurface`, `ShadowCaster`, `ReliefMap`, `TreeShadowMap`, `HeightField`, `TileProducer`) or through a type-only import, and `globe.ts` passes the object in.
- `nav` depends on a `HeightField`, not on the planet. Its one other dependency is the rule for when ice carries a walker.
- Editor parts plug into `studio` through `Tab`, `CanvasTool` and `Section` (`src/studio/types.ts`).
- Small maths is shared from `src/nav/math.ts` and `src/cube.ts`.

The habits are not perfect. `planet` and `vector` use each other, as do `planet` and `paint`, `forest` and `plants`, and `editor` and `roads`; `shell` uses a `studio` control for the places menu, and `studio` uses `shell` builders.

## Contracts

`src/contracts.ts` fixes what would otherwise be agreed silently: units (metres, seconds, radians), the planet's constants, the three frames of reference, `ViewState`, the layout of terrain tiles, the depth and HDR formats, and, as comments, the WGSL functions one system offers another.

WGSL has no modules. A system that offers shader code exports it as a string with a name prefix (`cloud_`, `ocean_`, `relief_`), and the user concatenates it into its own shader and binds the group. This keeps one copy of each formula on the GPU without a build step for shaders. The cost is that the compiler sees clashes only at run time.

## Precision

The CPU works in 64-bit. A 32-bit float has 0.5 m steps at the planet's radius, so no absolute position goes to the GPU as a float. Rendering uses surface axes with the camera at the origin. See [Planet scale](planet-scale.md).

## The same formulas twice

Some things are needed on both sides: the GPU draws them, and the CPU must know them for collision, the camera and simulators, without waiting for a read-back. Those formulas are written twice and must change together.

| Subject | CPU | GPU |
|---|---|---|
| Ground height | `src/planet/terrain.ts`, `noise.ts` | `src/planet/terrain.wgsl` |
| Ground of Luna and Mars | `src/planet/bare.ts`, `airless.ts`, `arid.ts` | `src/planet/bare.wgsl`, `airless.wgsl`, `arid.wgsl` |
| Landforms, biomes | `src/planet/landforms.ts`, `biomes.ts` | `src/planet/landforms.wgsl`, `biomes.wgsl` |
| Where forest grows | `src/forest/density.ts` | `src/forest/density.wgsl` |
| Temperature and humidity | `src/weather/local.ts` | `src/weather/local.wgsl` |
| Wind | `src/wind/index.ts` | `src/wind/wind.wgsl` |
| Rain, snow, wetness | `src/precipitation/index.ts` | `src/precipitation/precipitation.wgsl` |
| River ice | `src/rivers/ice.ts` | `src/rivers/ice.wgsl` |
| Kind of ground (approximate) | `src/sim/surface.ts` | `src/planet/terrain.wgsl` |

The alternative is to compute only on the GPU and read back. That costs a few frames of delay, which collision cannot take. Waves are the exception: they exist only on the GPU, so the camera and `sim` read them back and carry them forward.

Where tuning constants are shared, one side can generate them for the other: `iceConstants` in `ice.ts` writes the WGSL constants.

Buildings do not keep two shape formulas. The one in `src/towns/shape.ts` is linear in a few measures of a building: `src/collision/` evaluates it on the CPU, and the renderer draws every building from one shared mesh made from it, whose vertex shader only weighs those measures. Each body or wing is 144 bytes, sent once per changed square, so that distant towns are cheap to keep. The collision index shares the vector system's 16 m bucket helper. It grounds only the buildings a query reaches and is independent of visibility.

## Workers

Work that makes garbage or takes long runs off the main thread, so that it never delays a frame.

| Worker | Does |
|---|---|
| `src/vector/worker.ts` | Generates river basins, one per message |
| `src/plants/worker.ts` | Decides which plant cells exist and builds them |
| `src/plants/flora-worker.ts` | Builds every species' meshes and paints the atlas, once |

The build bundles each separately and writes its file name into the main bundle. If the vector worker fails, the rest of the engine carries on without rivers and lakes.

## Determinism

The planet, its plants and its weather are functions of the seed, the place, the weather time and the controls. So little has to be saved: the edits, the paint, the weather and air settings and the camera ([World files](../reference/world-files.md)). It also lets the CPU ask about a place nobody is looking at.

## See also

- [How the weather fits together](how-the-weather-fits-together.md)
- [Water levels](water-levels.md)
- [Run and build](../how-to/run-and-build.md)
