# Clouds

Volumetric clouds that can be seen from below, flown through and seen from orbit, and that shade the ground and the air. The density field is in `src/clouds/field/`, the renderer in `src/clouds/render/`. Where the clouds are comes from the weather map, described in [weather.md](weather.md).

![Cumulus clouds with flat bases over land](../images/clouds-cumulus.webp)
*Heaped clouds with flat bases.*

## What it does

| Feature | What you see | Controlled by |
|---|---|---|
| Heaps and sheets | Cumulus with flat bases, lower and wider sheets | Weather map, Stability |
| Towers | Deep storm clouds up to about 8 km | Weather map, Temperature, Stability |
| Cirrus | Thin streaks at 7.5 to 8.8 km | Weather map |
| Cloud base height | Higher base over drier places | Weather map, Humidity |
| Motion and change | Clouds drift with the wind and slowly change shape | Wind strength, Weather speed, Pause weather |
| From orbit | Weather systems with streaks, translucent thin cloud | Camera altitude |
| Lighting | Bright edges against the sun, dark bases, ground-reflected light, lightning inside | Sun, [lightning](lightning.md) |
| Rain curtains | Falling rain and snow under dense cloud | See [rain-and-snow.md](rain-and-snow.md) |
| Shadows | Moving shade on ground and water, shafts in the air | Sun |
| Reflections | Clouds in water | |

![A grey overcast sky](../images/clouds-overcast.webp)
*Overcast: stable air makes a low layer.*

![Cloud tops seen from above](../images/clouds-above.webp)
*Above the cloud tops.*

There are no cloud settings of their own. The **Clouds** switch on the Air tab turns them on or off; the Mars-like, Dense and No air presets turn them off. The Sky tab's weather sliders shape them; see [sky-and-atmosphere.md](sky-and-atmosphere.md#sky-tab). Painting climate or ground changes the weather 0.7 s after the changes pause.

## How it works

### Coordinates and motion

Lookups use **wind coordinates**: planet-centred coordinates turned about the spin axis by the winds' mean drift, 15 m/s at the equator times the weather's drift time (`windAngle`). The weather map is at rest in them.

The noise moves on by the difference between the local wind and that turning (`src/clouds/field/drift.ts`, `drift.wgsl`). The difference is baked into a cube map with 128 texels a face. It runs in cycles that cross-fade, so the pattern is never stretched without limit:

| Clouds | Cycle | Cross-fade share | Offset between cycles | Wind heights |
|---|---|---|---|---|
| Near | 36 min of drift time | 0.2 | 100 km of noise | 2000 m (low), 8000 m (cirrus) |
| From orbit | 6 h of drift time | 0.3 | 4000 km of noise | 2000 m |

The noise also creeps through itself with weather time, so clouds change shape.

### Inputs

| Texture | Size | Content |
|---|---|---|
| Weather map | cube, 512 a face, 8 mips, `rgba8unorm` | r coverage, g kind, b cirrus, a base height (level 0: 1200 + 4800 a metres); higher mips hold the largest coverage in a |
| Shape noise | 128³, `r8unorm`, mips | Perlin-Worley, made once at start (`src/clouds/field/generate.wgsl`) |
| Detail noise | 32³, `r8unorm`, mips | Worley billows |
| Drift | cube array, 128 a face, `rgba16float` | Wind difference in m/s |

The noise is sampled three times:

| Sample | Volume | Repeats after | Weight | Creep, m/s |
|---|---|---|---|---|
| Shape | shape | 9 km | 0.68 | 0 |
| Mesoscale, which also displaces the first | shape | 41 km | 0.32 | (1.6, −1.1, 0.7) |
| Detail | detail | 1.1 km | 0.22 | (1.8, 1.4, −2.2) |

### Density

`cloud_density` in `src/clouds/field/density.wgsl` returns extinction per metre.

- **Height.** The base is the weather map's, 1300 m where the sample is too coarse to read it. Heaps top out between 2100 and 3300 m, raised by the same amount as their base. Kinds from 0.6 to 0.95 rise to 8200 m. Full stability flattens everything to base + 600 m.
- **Shape.** Coverage is full up to a share of the height (0.6 for low kinds, 0.2 for high kinds) and falls to zero at the top. This gives flat bases and rounded tops.
- **Threshold.** The noise is thresholded so that about `coverage` of the space is cloud.
- **Extinction.** 0.043 to 0.046 per metre, growing from the base as (height / 300 m)^(2/3).
- **Cirrus.** A parabolic layer from 7500 to 8800 m, up to 0.0005 per metre times a streak factor from the mesoscale noise.
- **Filtering.** Each sample picks noise mips to match its footprint. The variance that filtering removes is put back into the threshold, so distant clouds keep their average density.

**Seen from orbit** (`cloud_orbit`), the near noise would show its repeats. Above 20 km the density blends to a second form, complete at 150 km. It uses waves with periods of 1900, 530 and 145 km, stretched along the parallels, and sets the opacity of the whole column directly from the weather map.

### Rendering

The scene is drawn first. The cloud passes then run at half the scene resolution (`src/clouds/render/index.ts`):

1. **March** (`march.wgsl`) at a quarter of the scene resolution: one pixel of each 2 × 2 block of the half-resolution image per frame, so every pixel is marched once in four frames.
2. **Resolve** (`resolve.wgsl`) reprojects the last image, clamps it to the new neighbourhood and blends in the new samples.
3. The [sky composite](sky-and-atmosphere.md#passes-per-frame) puts aerial perspective on the clouds and upsamples them with scene depth.

Nothing is marched when the planet is less than 3 pixels wide, or when the camera is under the cloud base and sees only sea and land below the horizon.

**March steps.** The ray covers the shell from 1200 to 9000 m, up to the scene surface.

| Rule | Value |
|---|---|
| Step length | max(60 m, 0.028 × distance), capped at max(400 m, span / 64); 1900 m above 150 km |
| Step budget | 120; steps lengthen after the 64th |
| Stop | transmittance below 0.01 |
| Empty space | a stretch of 6 steps is skipped if `cloud_bound` finds nothing there |
| Dense cloud | a step with optical depth over 1 is redone as 8 short steps |
| Jitter | interleaved gradient noise plus a golden-ratio sequence over visits |

**History.** Accumulation is up to 64 samples. History is dropped where terrain uncovers or hides it. It is discarded as a whole when the camera jumps (more than 2 km or a tenth of the altitude in a frame, or a turn over 60°), or the weather time or clock jumps by more than 900 s. While lightning is lit, and six frames after, new samples replace most of the history.

### Lighting

Each sample with cloud is lit by `radiance` in `march.wgsl`.

1. **Single and double scattering.** Two octaves in the manner of Wrenninge 2013: the second has 0.55 of the light, 0.4 of the extinction and a rounder phase function. The phase function is three Henyey-Greenstein lobes: 0.5 at g = 0.8, 0.45 at g = −0.25, 0.05 at g = 0.95 (the silver lining). The depth towards the sun comes from 3 steps of 90 to 180 m, each three times the last. Above 150 km altitude the sample's own density over 600 m stands in.
2. **Higher orders.** The column is treated as a flat layer whose optical depth d lets 1 / (1 + 0.085 d) of the light through and sends the rest back. d comes from the shadow maps, or from the sun march and local density outside them. A sample's share depends on how far it lies from the lit face.
3. **Heaps.** Where coverage is broken and the air unstable, up to 0.8 of the light that would pass leaks out of the sides instead.
4. **Sky, ground and night** light, [lightning](lightning.md), and the lamps of [cities](cities.md#light-in-the-air-glowts-glowwgsl) from below.

The flat-layer law is from Bouthors, Neyret and Lefebvre 2006, *Real-time realistic illumination and shading of stratiform clouds*. The constant 0.085 matches their multiple-scattering transmittance for their example droplets. The departures:

| Paper | Here |
|---|---|
| Cloud surface as a height field, shaded as a slab | A marched volume; the slab law only estimates the higher orders inside it |
| Stratiform clouds only | Also heaps and towers, with the side-leak correction |
| Mie phase function; analytic single and double scattering fitted to Monte Carlo | Henyey-Greenstein lobes and two octaves |
| Correction for thin slabs, depending on sun angle | Not used |
| Iterated radiosity between ground and cloud base | One ground-bounce term with a fixed albedo |

### Cloud shadows

`src/clouds/field/shadow.wgsl` defines an atlas of 512 × 1280 texels, `rgba8unorm`, baked by `bake.wgsl`. It stores optical depth towards the sun, indexed by where the ray to the sun leaves the cloud base.

| Part | Covers | Snapped to | Moved towards the sun |
|---|---|---|---|
| Local map, 512² | 40 km | 2 km | 0 |
| Wide map, 512² | 200 km | 10 km | up to 50 km, for a low sun |
| Planet rows, 512 × 256 | whole planet, longitude and latitude | | cloud fraction only |

- The three channels hold the depth above the lowest base (1200 m), above 2500 m and above 4500 m, so a point inside the clouds gets its own shade.
- Depth is stored as 1 / (1 + 0.25 × depth).
- One map is baked at a time, 1/16 per frame. It is redone when its centre moves, the sun turns 0.003 rad, 20 s of weather time pass or the weather map is repainted. A missing map, a camera jump or a newly set clock bakes it in one frame.
- Between bakes the lookup is shifted by the cloud motion since the bake.
- Above 60 km the local maps are dropped. Outside them, and from space, the planet rows give an estimate.

`cloud_light` returns two numbers: the share of sunlight that comes straight through, and the share that gets through straight or scattered. `cloud_shadow` returns the first. Surfaces, the [light shafts](sky-and-atmosphere.md#light-shafts), rain curtains, reflections and the exposure meter use them.

![Cloud shadows lying across a landscape](../images/clouds-shadows.webp)
*Cloud shadows on the ground.*

### Reflections

Water does not march clouds. `sky_cloudCover` in `src/sky/cloudsky.wgsl` reads the shadow map where a reflected ray crosses 1300 m and mixes in a flat cloud colour, fading with distance (60 km scale).

## Interfaces

| Name | File | Meaning |
|---|---|---|
| `Clouds` (implements `CloudField`) | `src/clouds/field/index.ts` | Density field, weather map, shadow maps. `wgsl`, `layout`, `bindGroup`, `shadow`, `weather` |
| `Clouds.present` | | False on a planet without clouds |
| `Clouds.velocity` | | Cloud motion over the camera at 2 km, m per second of drift time, surface axes |
| `Clouds.settled` | | The weather map is up to date |
| `Clouds.paintChanged(regions, climate)` | | Tells of painted changes |
| `windAngle(drift)` | | Radians the winds have turned the pattern |
| `CloudRenderer` (implements `CloudLayer`) | `src/clouds/render/index.ts` | `color`: light in rgb, transmittance in a; `distance`: mean cloud distance in m, 0 where none |
| `CLOUDS` | `src/contracts.ts` | `base` 1200 m, `top` 9000 m |

WGSL for other shaders: `cloud_density(offset, altitude, footprint)` (metres in, extinction per metre out), `cloud_bound`, `cloud_light`, `cloud_shadow`, `cloud_column`.

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 1200, 9000 | m | Shell the march covers | `src/clouds/render/common.wgsl` |
| 1300 | m | Usual cloud base | `src/clouds/field/density.wgsl` |
| 7500, 8800 | m | Cirrus layer and ceiling | `src/clouds/field/density.wgsl` |
| 9, 41, 1.1 | km | Noise repeat distances | `src/clouds/field/index.ts` |
| 20, 150 | km | Camera altitude of the change to the orbit form | `src/clouds/field/index.ts` |
| 120 | steps | March budget | `src/clouds/render/march.wgsl` |
| 0.085 | per optical depth | Flat-layer transmission | `src/clouds/field/shadow.wgsl` |
| 0.25 | per optical depth | Shadow-map storage scale | `src/clouds/field/shadow.wgsl` |
| 40, 200 | km | Shadow map sizes | `src/clouds/field/index.ts` |

## Cost

Not measured. The work is bounded by the march budget, the quarter-resolution march and one shadow slice per frame.

## Limits

- One cloud shell from 1200 to 8800 m, for every planet setting with clouds.
- Clouds are not simulated: the weather map and noise define them as a function of place and weather time.
- Heaps do not shade each other beyond the sun march and shadow maps.
- Light scattered more than twice is estimated by the flat-layer law.
- Reflections show an average cloud colour, not the cloud's shape in detail.
