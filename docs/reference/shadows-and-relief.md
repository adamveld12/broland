# Shadows and relief

Two systems shade the ground. Cascaded shadow maps give the shadows of trees near the camera (`src/shadows/`). Height maps around the camera give the shadows of hills and mountains, and how much sky each place sees (`src/relief/`). Both are applied by the [surface lighting](sky-and-atmosphere.md#surface-lighting).

![Shadows of trees on the ground of an open savanna](../images/shadows-forest.webp)
*Tree shadows near the camera.*

![Mountain shadows and darker valleys](../images/relief-ground.webp)
*Terrain shadows and sky openness.*

## What it does

| Shade | Range | What you see | Source |
|---|---|---|---|
| Trees on everything | fades between 2200 and 3000 m from the camera | Sharp shadows with soft edges; 20 % of sunlight still reaches the shade | Tree shadow maps |
| Terrain on everything | up to 295 km from the camera | Mountain shadows that move with the sun | Relief |
| Terrain on skylight | same | Valleys and gullies are darker than open ground | Relief |
| Terrain on the air | same | Light shafts | Relief, see [light shafts](sky-and-atmosphere.md#light-shafts) |
| Clouds | planet-wide | Moving shade | [cloud shadows](clouds.md#cloud-shadows) |
| Trees and terrain on a lightning strike's light | trees within 440 m, terrain within 18 km of the camera | Shadows away from the bolt while it is lit | [Strikes](#lightning-strikes) |
| Canopy on itself | every tree | Darker inside a stand | `sky_standOpenness` |

![Cloud shadows lying across a landscape](../images/clouds-shadows.webp)
*Cloud shadows come from the cloud system.*

There are no settings, keys or sliders for tree shadows or relief. The sun's position (time of day and season) drives both.

## Tree shadow maps

`TreeShadows` in `src/shadows/index.ts` draws three cascades into a 2048 × 2048 depth array.

| Cascade | Half side | Redrawn every | Casters | Depth bias |
|---|---|---|---|---|
| 0 | 70 m | 4 frames | plant impostors and near meshes | 0.20 m |
| 1 | 450 m | 4 frames | plant impostors | 0.48 m |
| 2 | 3000 m | 8 frames | plant impostors | 2.35 m |

- A cascade is also redrawn when the camera has moved 5 % of its half side. Between redraws its matrix is shifted to follow the camera.
- Light-space squares are snapped to their own texels, so shadow edges do not crawl. The grid hangs from an anchor that is reset every 2000 m.
- The light direction is held until the sun has turned 0.001 rad.
- Casters and receivers lie within 4000 m of the camera along the light.
- Nothing is drawn above 3000 m over the ground, or once the sun is more than about 1° below the horizon. Strength ramps between cosines −0.02 and +0.02 of the sun from the vertical.
- The plants system draws the casters (`drawShadow`).

`shadow_trees` in `src/shadows/shadow.wgsl` takes four bilinear comparisons, which makes an edge about three texels wide, and blends into the next cascade over the outer tenth.

The distant forest has its own self-shading; see [forest.md](forest.md).

## Relief

`Relief` in `src/relief/index.ts` keeps four square height windows of 384 × 384 texels, tangent to the planet at their centres.

| Level | Metres a texel | Half side |
|---|---|---|
| 0 | 24 | 4.6 km |
| 1 | 96 | 18.4 km |
| 2 | 384 | 73.7 km |
| 3 | 1536 | 294.9 km |

That is for a world of more than 177 km radius. On a smaller one the last level has texels of 1/115 of the radius, so that it reaches 59° round the body, and each finer one a quarter of that: 1.5 m on Phobos. Rays there follow the true shape, not a sphere's curve.

The heights are the terrain generator's, with the painted height offset, calm and biomes, and never below sea level. See [terrain.md](terrain.md).

### Stages

Each window is filled by compute passes:

1. **Heights** (`heights.wgsl`): the terrain function at the window's spacing.
2. **Openness** (`march.wgsl`): the horizon in 8 directions, 13 distances each, from 1.2 texels and growing by 1.45. A horizon sine of 0.02 or less counts as open. The result is the share of sky in sight.
3. **Sun** (`march.wgsl`): up to 96 steps towards the sun, growing with distance. Past a window's edge the coarser window is used. The penumbra is 0.04 rad, wider than the sun, to hide texels. It also stores the altitude at which half the sun is visible, and the height over which that changes, for the air.

Sun and openness go into an `rgba16float` array of five layers: four windows and one spare for the window being rebuilt.

### When it works

| Event | Action |
|---|---|
| Camera more than 1/8 of the side from a window's centre | Rebuild that window, 48 rows per frame for heights and openness, 96 for the sun march |
| Camera more than half the side away, or window empty | Rebuild it in one frame per stage |
| Painted ground changed inside the window | Rebuild; changes narrower than a texel are ignored |
| Sun moved 0.1° | March the sun again in every window, coarsest first |
| Nothing moved | No work |

Only one job runs at a time. New windows are offset from old ones by whole texels.

### Lookup

`src/relief/lookup.wgsl` blends from the finest window that contains the point into coarser ones over the outer eighth.

| Function | Returns |
|---|---|
| `relief_light(map, samp, params, p)` | x: share of sun that passes the terrain; y: share of sky open |
| `relief_air(map, samp, params, p, altitude)` | share of sun that passes at `altitude` metres |

`p` is in metres from the planet's centre. The effect fades out between 60 and 200 km altitude; above that both shares are 1 and no passes run.

## Lightning strikes

A ground strike within 12 km casts shadows, one strike at a time ([lightning](lightning.md#light)). Both systems make them once, in the frame in which the strike begins, and again only if something under them changes.

- **Trees:** two more cascades, 70 m and 450 m, in layers 3 and 4 of the same depth array, drawn from the direction of the bolt's middle. `shadow_strike` reads them. They fade between 330 and 440 m.
- **Terrain:** the `strike` pass of `march.wgsl` marches from each texel of the two finest windows to the bolt's middle, into two more layers of the light map. `relief_strike` reads them. Past those windows the light is unshaded.

## Canopy openness

`sky_standOpenness(density, depth)` in `src/sky/lighting.wgsl` gives the share of sky seen `depth` metres below the top of a stand with `density` trees per m²: 1 / (1 + 0.25 × depth² × density). It models the gap between neighbouring trees as a cylindrical hole (Bruneton and Neyret 2012, equations 9 and 12).

## Interfaces

| Name | File | Meaning |
|---|---|---|
| `TreeShadows` (implements `TreeShadowMap`) | `src/shadows/index.ts` | `map`, `params`, `casterLayout`, `wgsl`, `update(view, light, encoder, caster, strike)` |
| `setBasis(x, y, z, sx, sy, sz)` | `src/shadows/index.ts` | Light-space axes for a direction |
| `shadow_trees(map, samp, params, offset)` | `src/shadows/shadow.wgsl` | Share of sunlight passing the trees, `offset` in metres from the camera |
| `Relief` (implements `ReliefMap`) | `src/relief/index.ts` | `map`, `params`, `wgsl`, `update(view, light, encoder, strike)`, `invalidate(regions)` |
| `Relief.settled` | | Every window is filled, or none is needed |

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 70, 450, 3000 | m | Cascade half sides | `src/shadows/index.ts` |
| 2048 | texels | Cascade size | `src/shadows/index.ts` |
| 0.2 | share | Sunlight left in tree shade | `src/shadows/shadow.wgsl` |
| 24, 96, 384, 1536 | m | Relief texel spacings, less on small bodies | `src/relief/index.ts` |
| 384 | texels | Relief window side | `src/relief/index.ts` |
| 0.04 | rad | Terrain penumbra | `src/relief/march.wgsl` |
| 9100 | m | A sun ray above this cannot be blocked | `src/relief/march.wgsl` |

## Cost

A lightning strike's shadows take about 1 to 3 ms of GPU time in the frame in which it begins, in a dense rainforest on a busy machine, and 36 MB of memory. The rest is not measured. Relief does at most one band of work per frame, except when it fills a whole window after a jump. Both systems report their GPU memory as `gpuBytes`.

## Limits

- Only plants cast into the shadow maps. Roads, guardrails and terrain do not; guardrails draw their own shadow on the ground ([Roads](roads.md#guardrails)).
- Terrain shadows come from 24 m texels at best, but for small moons, so small cliffs and banks cast none.
- Relief heights are the generator's and the painted ground only; road and river earthworks are not in them.
- Tree shadows do not dim the air, so trees cast no light shafts.
