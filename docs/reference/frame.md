# The frame

How one frame is made: the device, the targets, the order of passes, timing and quality scaling. The loop is in `src/main.ts`, and what each world does in it in `src/globe.ts`; shared types are in `src/contracts.ts`, the frame uniform and targets in `src/frame.ts`.

![The debug HUD with CPU and GPU frame times, time per stage, tile counts, memory and render scale](../images/interface-debug.webp)

*The debug HUD shows the numbers this page describes.*

## What it does

- Draws the planet into an HDR target with a reversed depth buffer, adds clouds and atmosphere, then runs the [post-processing stages](#post-processing) to the canvas.
- Lowers the scene resolution when the GPU takes too long.
- Times the GPU and counts memory for the debug HUD ([Interface](interface.md#debug-hud-backquote)).
- Stops with a message if the device cannot start or is lost.

## Device

`createDevice` in `src/shell/device.ts`:

| | Value |
|---|---|
| Requirement | `navigator.gpu`, which needs a secure context (https or localhost) |
| Adapter | `powerPreference: "high-performance"` |
| Required limit | `maxTextureArrayLayers` 512; the page stops if the adapter has fewer |
| Other limits | WebGPU defaults |
| Features, used if present | `timestamp-query`, `float32-filterable` |
| Canvas | preferred format, `alphaMode: "opaque"` |

A lost device stops the loop and shows the reason with a Reload button.

## Targets

| Texture | Format | Size | Owner |
|---|---|---|---|
| Scene colour | `rgba16float` | scene | `SceneTargets` |
| Scene depth | `depth32float` | scene | `SceneTargets` |
| The single-sample pass's colour, on frames with a 4-sample pass | `rgba16float` | scene | `SceneTargets` |
| Tree cover depth | `depth32float` | scene | `SceneTargets` |
| The 4-sample pass's colour and depth | as above | scene, 48 bytes a pixel: 95 MiB at 1920 × 1080 | `SceneTargets` |
| Cloud colour: scattered light, transmittance | `rgba16float` | half | `src/clouds/render/` |
| Cloud distance | `r32float` | half | `src/clouds/render/` |
| Sky colour after compositing | `rgba16float` | scene | `src/sky/` |
| Spare images for stages that cannot draw in place, when needed | `rgba16float` or canvas format | scene (tone mapped: the smaller of scene and canvas) | `src/post/` |
| Aerial perspective, hazed clouds, shafts | `rgba16float` (cloud span `rg16float`) | half | `src/sky/` |
| Bloom, up to 5 levels | `rgba16float` | half and down | `src/post/` |
| Ambient occlusion and its distance | `rg16float` | half | `src/post/` |

The canvas has one pixel per device pixel, but at most as wide as **Largest width** in the Settings tab (1920 by default). The **scene** has **Super resolution** times as many pixels as the canvas, and fewer while **Adaptive super resolution** finds the GPU too slow. Above 1× the canvas has the display's full width, and tone mapping scales the scene down to it. No side of the scene passes the device's texture limit. **Half** is half the scene size, rounded up. Targets are recreated only when the size changes.

**Depth** is reversed with an infinite far plane: depth is $0.1 / d$, where $d$ is the distance straight ahead in metres. It clears to 0 and compares "greater".

## Frame uniform

The pipelines that draw the view have it at group 0, binding 0 (`src/frame.wgsl`). It is 176 bytes. Shadow and post-processing passes use their own group 0.

| Offset | Field | Meaning |
|---|---|---|
| 0 | `viewProj` | camera-relative surface axes to clip |
| 64 | `invViewProj` | its inverse |
| 128 | `camUp` | unit vector, planet centre to camera |
| 140 | `camRadius` | distance to the planet's centre, m |
| 144 | `sunDir` | unit vector to the main light: the sun, or [at night a moon](sky-and-atmosphere.md#moonlight-and-eclipses) |
| 156 | `sunAngularRadius` | the main light's, rad |
| 160 | `viewport` | scene size, px |
| 168 | `time` | weather time, wrapped to one hour, s |
| 172 | `camAltitude` | above sea level, m, computed in 64-bit |

Group 2 is Sky's lighting for the pipelines that shade surfaces.

## Order of a frame

This is the order on a body with air, such as Terra. A world of bare ground has only steps 1, 7 and 14 to 22 of it, and no clouds, rain or lightning in them; [Mars](mars.md) also draws boulders and their shadows. `?at=` and the name of a world in the address starts there.

On the CPU, in order: choose the render scale, size the canvas and targets, run the simulators' steps (`sim.update`, so that the camera a game places is of the same frame as its vehicle), move the camera (`Navigator.update`, which also applies a pose given by `sim.look`), write the frame uniform, update vector features around the camera, update the editor tool and panel. Then one command encoder is recorded:

| # | Step | GPU work |
|---|---|---|
| 1 | Timer start | a trivial compute pass |
| 2 | `ocean.update` | wave simulation and reading (compute) |
| 3 | `sim.dispatch` | samples asked by simulators (compute) |
| 4 | `rivers.update` | flow sprites, their binning, wave ripples (compute) |
| 5 | `plants.update` | tree selection, view baking when needed, near culling |
| 6 | `roads.update` | none; CPU choice and meshing, uploads |
| 7 | `terrain.update` | new tiles (up to 6 a frame, plus 3 rebuilt) and their bounds (compute) |
| 8 | `lightning.update` | none |
| 9 | `shadows.update` | tree shadow cascades that are due, and a new lightning strike's (depth) |
| 10 | `cloudField.update` | weather map, cloud drift and cloud shadow maps when due (compute) |
| 11 | `wind.update` | none; uniforms |
| 12 | `precipitation.update` | weather history and the camera's values (compute) |
| 13 | `fall.update` | rain cover depth under trees, near the ground |
| 14 | `relief.update` | terrain shadow windows, a band at a time, and a new lightning strike's shadows (compute) |
| 15 | `sky.prepare` | atmosphere tables when the air changes; sky map when stale and below 10 km; view table |
| 16 | **Tree cover**, only from above the trees | depth of the parts of tree quads that fill their pixels, into a texture of its own |
|  | **Scene, one sample** | the tree cover's depth first, drawn in by a pixel and 0.1 % farther (`resolve.wgsl`), then the insides of a city's blocks and towers into depth alone, so that the ground behind them is not shaded either; terrain with the sea, roads on the ground, rivers and lakes unless a game draws, into colour and depth |
|  | **Scene, 4 samples**, only when something thin is in view | a full-screen triangle that puts the colour and depth so far into all samples, the buildings of cities, plants, rails and bridges, games' draws with rivers and lakes over them; colour resolves in the pass, its alpha the share of the pixel covered, then a pass resolves depth (`resolve.wgsl`) |
| 17 | `cursor.record` | one depth pixel, at most every 100 ms (compute) |
| 18 | SSAO, `lightning.shine`, then `clouds.render` | a lightning strike's light while one is near; half-resolution march, then temporal resolve |
| 19 | `sky.composite`, then `scene.drawTransparent` | aerial perspective, cloud haze, light shafts and blur, composite with rain and snow, lightning bolt; games' see-through draws |
| 20 | `post.present` | motion blur, bloom, tone mapping, FXAA, to the canvas |
| 21 | `studio.draw` | editor overlay on the canvas |
| 22 | Timer resolve, submit | |

The debug HUD's **Orbits and spheres** switch (`src/shell/orbit-lines.ts`) adds a pass after step 19: each body's equator, poles, sphere of influence and orbit as lines into the HDR image, tested against the scene's depth, with names over them. Off, it records nothing.

After submit: the read-backs are collected, the HUD is updated, and the pacer asks for the next frame.

The order matters: ocean before simulators and terrain, plants and lightning before shadows, cloud field and relief before Sky, depth before clouds.

**Tree cover.** From above a forest the crowns hide much of the ground, which would be shaded and then drawn over. Their depth is drawn first, and the ground behind it is rejected before shading. It pays only from above: it is on above 35 m over the ground and off below 25 m (`Plants.coverPays`), and a world of bare ground never has it. Near tree meshes are left out, as their thin gaps leave specks of sky.

**Why two scene passes.** WebKit (Safari) runs a fragment shader once for every sample of a 4-sample pass, so the ground's shading would cost four times as much. What shades heavily over much of the screen and has few edges is drawn with one sample; what is thin, whose edges would be grainy, with four. A frame with nothing thin, as from orbit, draws the first pass straight into the scene's colour and depth and skips the second. Rivers and lakes are in the first pass, so they lie under plants and bridge piers that stand in them: what is below the water there is hidden, not seen through it. While a game has something added to the scene, they are drawn at the end of the second pass instead, at four samples, so that its things, and plants and piers with them, are seen through the water. The sea is part of the terrain and hides what is below it.

## Post-processing

`PostPipeline` (`src/post/index.ts`) runs the stages given to it in `src/main.ts`. A stage that is off records nothing. Stages of one point run in the order given.

| Point | When | Image | Stages now | Meant for |
|---|---|---|---|---|
| `scene` | after the scene pass, before clouds and air | linear | [SSAO](#ambient-occlusion) | |
| `hdr` | after the composite | linear | [motion blur](#motion-blur), then bloom | |
| (tone mapping) | always | linear to encoded | | |
| `display` | after tone mapping | encoded | FXAA | sharpening, grading |

### Ambient occlusion

`src/post/ssao.ts` darkens creases and the foot of things, from the depth alone. A half-size pass takes 12 samples around each pixel, within 3 % of its distance (0.4 to 6 m). A second pass averages 4 × 4 of those results at a like distance and multiplies the scene by them. It fades out between 300 and 800 m. It darkens direct sunlight as well as skylight, because the scene holds only their sum. Rain, snow and clouds are drawn after it.

### Motion blur

`src/post/motion.ts` smears each pixel along the way its point has moved on screen since the last frame, found from the depth and the last frame's view. The shutter is open for 1/120 s, the same at any frame rate, and the smear is at most 4 % of the image's height. What a game marks as riding with the camera is left sharp ([Simulator API](simulator-api.md#what-rides-with-the-camera)). Otherwise only the camera's movement is blurred: waves, rain, swaying plants and a game's moving objects are not. Across a camera jump nothing is blurred. Off by default.

To add a stage:

1. Write a class that implements `PostStage`: `at`, `inPlace`, `enabled` and `encode(frame, source, target, timestampWrites)`.
2. Set `inPlace` if it only blends or multiplies onto the image; `target` is then `source`. A stage that reads the whole image while writing sets it to false and draws into `target`. A `display` stage is never in place.
3. A `display` stage passes `timestampWrites` to its last pass, for the GPU timer.
4. `frame` gives depth, the frame uniform, the view, the frame time and the camera's jump count. A stage that needs the last frame's view keeps it itself, and drops it when `jumps` changes.
5. A shader that only reads one image can use `PostPasses` (`src/post/passes.ts`). One that needs depth or more textures makes its own pipeline and bind groups.
6. Add it to the list in `src/main.ts`, and its switch to `src/shell/video.ts` and the Settings tab.

### Pipeline switches

The [Pipeline tab](interface.md#pipeline) turns whole parts of a world off. `globe.ts` reads them from `Shared.video` each frame and skips their updates, shadow casting and draws; a new part that costs frame time takes a switch there. Without an atmosphere `src/sky/plain.ts` takes the sky's place: the tables and the sky map that light the scene are kept up, the sky view, aerial perspective, cloud haze, shafts and composite are not.

## Timing

| Time | Meaning |
|---|---|
| Frame interval | from `requestAnimationFrame` |
| Camera step | interval, at most 0.1 s |
| Simulation time | advances by step × time speed (0, 1, 60, 600 or 3600); the clock sliders jump it |
| Weather time | the same, but not moved by jumps |
| Wave step | real time, at most 0.1 s; 0 while paused |

**Frame pacing** (`src/shell/pacer.ts`). The next frame is the next animation frame, unless two frames are still on the GPU: then it waits for one to finish, or a WebKit view that is off screen never frees the canvas's surfaces. With **Save memory (60 fps)** on, frames start at most 60 times a second and only after the GPU has finished the last one.

**GPU timer** (`src/shell/gpu-timer.ts`). One timestamp at the start of a small compute pass, one at the end of the last post-processing pass. It covers steps 1 to 20, not the editor overlay or queue uploads. Four read-back buffers; a frame is skipped when all are in flight. The value lags a few frames. It is null without `timestamp-query`.

**Time per stage** (`src/shell/profiler.ts`), only while the [debug HUD](interface.md#debug-hud-backquote) is open; closed, nothing is recorded or made. CPU time is taken between marks in `src/main.ts` and `src/globe.ts`. GPU time is each compute and render pass's own, by timestamps that the encoder adds to the passes of one frame in four; that frame is not timed as a whole. Terrain, roads and rivers share the ground pass, plants, buildings and a game's things the sample pass, and balls, spray and rain the sky's composite: their rows have CPU time only, unless the HUD's **Split passes** gives each its own. Passes overlap on the GPU, so each is counted from the end of the one before it in the frame: the rows add up to about the whole, and a pass that runs beside an earlier one shows less than it costs alone. Some browsers round timestamps to 0.1 ms. The number of trees comes from a copy of the indirect draws' arguments, read back on the same frames.

## Quality scaling

**Render scale** (`src/shell/adaptive.ts`), when **Adaptive super resolution** is on. From the chosen factor down to about half the canvas's width, in steps of 10% of the chosen width. The target is 16.6 ms. It decides every 30 frames, ignoring the 3 slowest, and skips 8 frames after a change.

- With GPU times: if the mean is over the target, drop at least one step, assuming cost is proportional to pixels. If the next step up is predicted under 90% of the target four windows in a row, go up.
- Without them: drop a step when the frame interval is over 110% of the target. Try a step up after a run of good windows; each failed try doubles the wait, up to 96 windows.

Other scaling done by the systems themselves:

| System | What scales | Detail |
|---|---|---|
| Terrain | tile split distance, 1.6 to 2 | keeps tile demand within the 512 slots; [Terrain](terrain.md) |
| Ocean | simulation stops when waves are too small to see from high up | [Ocean](ocean.md) |
| Clouds, aerial haze, shafts, bloom | half resolution | [Clouds](clouds.md), [Sky](sky-and-atmosphere.md) |
| Rain and snow | drop and splash counts follow the rate | [Rain and snow](rain-and-snow.md) |
| Shadows, roads, rivers, relief | off above set altitudes | their pages |

## Uploads

`src/upload.ts` keeps uploads small, because some WebKit builds never free data written to a queue while the GPU is busy.

- `Mirror` keeps a CPU copy of a buffer and writes only the words that changed, joining gaps of up to 16 words.
- `splitPosition` writes a position as whole metres and a remainder, so a shader can subtract two places exactly and stored data need not change when the camera moves.

## Interfaces

Exported by `src/contracts.ts`:

| Name | Use |
|---|---|
| `ViewState` | The viewer this frame |
| `FrameTargets` | Encoder, frame bind group, colour, depth, size |
| `Lighting`, `CloudLayer` | What surface renderers take from Sky and Sky takes from clouds |
| `OceanSurface`, `CloudField`, `TreeShadowMap`, `ReliefMap` | WGSL text and bindings one system gives another |
| `ShadowCaster`, `ShadowCascade` | Whatever casts tree shadows |
| `HeightField`, `TileProducer`, `TileTextures`, `TileId` | Terrain |
| `EngineStats` | CPU and GPU ms, tile counts, GPU bytes, render scale |
| `HDR_FORMAT`, `DEPTH_FORMAT`, `FRAME_UNIFORM_SIZE`, `SUN`, `AU` | Constants |

`src/frame.ts` exports `FrameUniforms` (`layout`, `bindGroup`, `write(view, sea, width, height)`, with the radius of the body), `SceneTargets` (`resize`, `color`, `depth`) and `NEAR`.

`main.ts` also sets `window.broland`, whose `sim`, `scene` and `lightning` are those of the world the camera is at. `lightning` is null, and `world` undefined, on a body without air.

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 0.1 | m | Near plane | `src/frame.ts` |
| 1920 | px | Default greatest canvas width | `src/shell/video.ts` |
| 16.6 | ms | Render scale target | `src/shell/adaptive.ts` |
| 0.5 to 2 | | Render scale range, scene width over canvas width | `src/shell/adaptive.ts`, `src/main.ts` |
| 512 | layers | Required texture array layers | `src/shell/device.ts` |

## Cost

The budget is 7 ms of GPU time a frame and 2.5 GB of GPU memory. See [Measure performance](../how-to/measure-performance.md).

GPU memory measured at 1920 × 1079, about 1,646 MB in all:

| Part | MB |
|---|---|
| Plant views | 889 |
| Terrain tiles | 439 |
| Shadows | 50 |
| Sky | 48 |
| Plant instances | 47 |

The debug HUD's **GPU memory** counts every buffer and texture of the world, but not the scene targets and post-processing. It read 1,398 MB at Terra's start and 490 MB on Luna with level ground. Later it read 550 MiB on Mars.

## Limits

- Only the scene pass is multisampled, and shading is once a pixel: shimmer from inside a surface remains, which FXAA softens.
- No WebGL fallback.
- Passes are timed one by one only while the debug HUD is open. Stages that share a pass share its GPU time, and work in command buffers of its own, such as one-off bakes, is not timed.
