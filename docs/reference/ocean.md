# Ocean

Waves on the sea, computed from the planet's wind and drawn as part of the terrain. The code is in `src/ocean/`, with the water's colour in `src/terrain/waves.wgsl` and `src/sky/lighting.wgsl`.

![Calm sea under a clear sky](../images/ocean-calm.webp)
*A calm sea: reflected sky and sun glitter.*

![Rough sea with whitecaps](../images/ocean-storm.webp)
*A storm: long waves, whitecaps and streaks of old foam.*

![Waves and foam along a shore](../images/ocean-coast.webp)
*At the coast the waves shrink and a wash of foam runs up the shore.*

## What it does

Water lies wherever the terrain is below 0 m. There is one sea level. [Lakes](rivers-and-lakes.md) have the same wind waves, without the swell: near the camera they move the lake's surface as they do the sea's.

| Feature | What you see | What controls it |
|---|---|---|
| Wind sea | Waves that grow with the wind speed, how long it has blown, and the open water upwind. Never less than about 10 cm high and 2.4 m long, also in calm air | The weather at the camera; the weather's time and seed |
| Swell | Up to three longer wave trains from distant storms, or left by a wind that turned | Storms of the last four days; land in the way |
| Shallow water | Long waves shrink in shallows and are flat at the shoreline | Water depth |
| Whitecaps | Breaking crests from about 4 m/s of wind, with lace-like foam that fades; lines of old foam along the wind above 11 m/s | Wind speed and wave period |
| Spray | Puffs torn off breaking crests and blown downwind, within 80 m of the camera | Wind from 13 m/s, full at 22; less in young seas, none in water under 8 m deep |
| Shore wash | A foam front running up and back in water under 1.2 m deep | Depth; repeats out of step along the shore |
| Colour | Dark blue deep water, green shallows, visible sea bed down to 80 m depth | Depth, sun, sky, cloud |
| Reflections | Sky, clouds and sun glitter; wider and duller where waves are smaller than a pixel | Wind speed, view distance |
| Rain rings | Raindrops tilt the normal near the camera | [Rain and snow](rain-and-snow.md) |
| Wakes and splashes | Bow and stern waves, the V, foam astern; rings from what strikes the water. Also on lakes, whose surface they raise, and on rivers, whose surface stays level | [`sim.hull` and `sim.splash`](../how-to/make-waves.md) |

Controls:

- **Wind strength** (Sky tab), 0× to 3×, default 1×. It scales the winds, and so the waves. At 0 there is no storm swell. See [wind](wind.md).
- The time controls. Waves run on real time, at most 0.1 s per frame, and stop when the planet's clock is stopped. A faster clock changes the weather, not the speed of the waves.
- **Storm at sea** in the places menu puts the camera about 3 m above the waves near a deep low, facing them. It [rides them](navigation.md).
- The on-screen readout shows the significant wave height (m) and peak period (s) while the camera is over the sea and below 1000 m.

The sea is computed once, for the camera's place. Waves far away use the same wave field, with the roughness of the local wind.

## How it works

### 1. Sea state (`src/ocean/state.ts`)

`seaAt` is a function of place, weather time, seed and the weather settings.

- **Lakes:** with the camera over a lake or river, or within 200 m of one and no sea that near, the fetch is 2 km and there is no storm swell. The rays below know only the sea.
- **Fetch:** three rays upwind (0 and ±0.35 rad) are walked until they meet land, at most 1000 km, and averaged. Land within 5 km of a camera ashore is stepped over. The fetch ends where the storm's wind ends: each stretch of open water counts by how much its own wind blows towards the place, compared with the wind there.
- **Wind sea:** the local wind at 10 m is looked up for each 3 h of the last 48 h. The sea grows by the JONSWAP duration and fetch relations, outlasts a dropping wind, and, where the wind turns away (cosine below 0.7), the old sea is kept as a swell. The result is a wind speed and an inverse wave age between 0.84 (fully grown) and 5. Above 10 m/s the sea stops short of fully grown, as strong winds seldom last long enough. From 10 to 20 m/s of wind its waves are made up to 1.45 times shorter at the same height, so that storms are steep, but never by so much that their height passes 0.05 of their length.
- **Least sea:** if the wind sea comes out lower than a 4 m/s breeze raises over 2 km (about 10 cm, 1.25 s), it is that sea, so that water is never a mirror by which no height can be judged. `windSpeed` and `waveAge` then give that sea. Whitecaps, foam and spray still go by the real wind. Far water is as rough as this at least.
- **Storm swell:** for each low, every 6 h over the last 96 h, the strongest wind towards the camera on a ring at 0.6 of its radius gives a height and period (at least 8 m/s). The height falls with distance from a source of the storm's size and arrives at the group speed of its period. Land on the great circle to the storm removes the swell, or cuts it to 0.4 if only one sample of 24 is land.
- At most three swells of at least 0.15 m are kept, highest first.

The work is a generator that runs about 1 ms per frame. A new look starts about once a second. After a jump of more than 1800 s or 20 km it runs in one go.

### 2. Spectrum (`src/ocean/spectrum.ts`, `simulate.wgsl`)

The wind sea uses the spectrum of Elfouhaily et al. 1997. Each swell adds a narrow Gaussian peak (0.12 in the logarithm of wavenumber, 0.14 rad in direction) holding the variance (H/4)².

The method is that of Bruneton, Neyret and Holzschuch 2010, "Real-time Realistic Ocean Lighting using Seamless Transitions from Geometry to BRDF", ported from their code (licence in `src/ocean/LICENSE`). Differences visible in this code:

- The transforms are compute-shader Stockham FFTs, not butterfly render passes.
- The spectrum follows the weather. Amplitudes ease to a new sea over about 4 s.
- Phases are accumulated per texel, so they stay exact over long runs.
- Swell, shallow water, whitecaps and the shore wash are added.
- The pattern is carried over a sphere: the axes are parallel-transported as the camera moves, so waves stay where they are on the water.

Four grids of 256 × 256 are used, with sides 5488, 392, 28 and 2 m. Each grid starts in wavenumber where the previous one ends.

Each frame in which waves are visible and time has moved (`Ocean.update`):

1. `shape` writes the wanted amplitudes, when the sea state is new.
2. `ease` moves the shown amplitudes towards them.
3. `spectrum` advances the phases, with dispersion ω² = gk(1 + (k/370)²), and writes heights, slopes and horizontal displacements (scaled by 1.25 to sharpen crests).
4. `rows` and `columns` run the inverse FFTs.
5. `foam.wgsl` computes where the horizontal displacement folds the surface, marks breaking there, and fades older foam.
6. `mips.wgsl` builds the mip levels.

A table of the slope variance that a pixel filters out is computed once at start (`variances.wgsl`), for a 5 m/s sea, and scaled to each sea. The smooth wind over the whole planet is baked every 30 frames into a small cube (`windmap.wgsl`).

Above the altitude where a pixel spans half of the longest wave (assuming a screen at most 2000 pixels tall), none of this runs and the sea is flat, with roughness only.

### 3. Geometry (`src/terrain/terrain.wgsl`, `ocean_displace`)

The terrain mesh is the water mesh: under the sea it lies at sea level plus the wave displacement. Each grid is sampled at a mip chosen from the vertex spacing, max(0.75 m, 1 % of the distance). The displacement depends on its arguments only, and morphing vertices blend their parents' waves, so tiles meet without cracks.

Waves in shallow water are reduced per grid: by tanh(2πd/λ) for depth d and a typical wavelength λ; for the two long grids also by shelter below 45 m depth and by a breaking limit near 0.6 of depth over significant height.

### 4. Shading

`ocean_surface` (`surface.wgsl`) returns a normal, the wind axis, the unresolved slope variance along and across the wind, and foam. Within 5 km it uses the camera's sea; beyond 60 km only the wind of each place; between, a blend.

Whitecap coverage follows Monahan and O'Muircheartaigh 1980: 3.84·10⁻⁶ U^3.41, faded in between 3.5 and 5.5 m/s. It levels off at about a tenth above 20 m/s. Near the camera U is lessened for young seas, by (0.84 / wave age)^0.32, as short waves break less (after Zhao and Toba 2001): close to a coast that the wind blows off there is little foam. Near the camera the foam is drawn where crests break; where it is smaller than a pixel the mean coverage is used. Foam drifts at 2 % of the wind speed and fades to 1/e in 3.5 s.

Spray (`src/fall/spray.ts`, `spray.wgsl`) keeps nothing for its 16,000 puffs. They sit on a lattice on the water around the camera, and each shows only while the foam under it is fresh and on the upper half of a wave. It lasts 1.5 s, is thrown up and carried at 0.35 to 0.85 of the wind.

`shade_water` (`src/sky/lighting.wgsl`) mixes the water's own light and the reflected sky by a mean Fresnel term, adds sun glitter with Smith shadowing for Gaussian slopes, and lays foam on top. Reflections come from a sky map near the ground and from a sky table and cloud cover otherwise.

`water_shade` (`src/terrain/waves.wgsl`) blends in the lit sea bed, attenuated per metre by (0.45, 0.09, 0.06) for red, green, blue.

### 5. Height at the camera and for simulators

`height.wgsl` reads the wave height under the camera back from the GPU, when the camera is below 100 m over water. It arrives a few frames late. Navigation and rain use it. Simulators read their own points with `src/sim/probe.wgsl`, using the same `ocean_displace`; see the [simulator API](simulator-api.md) and [float a boat](../how-to/float-a-boat.md).

### 6. Wakes and splashes (`src/ocean/wake.ts`, `waves-made.wgsl`)

Behind a hull are Kelvin's ship waves, taken from the stationary phase of a point source on deep water: two wave directions at each point inside 19.5° of the track, from a source at the bow and a negative one at the stern, added with their phases. A splash is the same for one place and moment, waves of length 8πr²/gt². Each wave dies by its own length, short ones first: 2νk² for its height (ν = 2·10⁻³ m²/s, standing for the sea's turbulence) and k√(ν₀ω/2)/2 under the surface film (ν₀ that of water; after Jeschke and others 2018, *Water Surface Wavelets*, section 6.1).

Each frame the tracks are drawn as ribbons into a window of the sea seen from above (1024², 0.5 m a texel, with mips): height, its two slopes and foam. Heights and slopes add, so wakes interfere. The terrain shader adds the height to the vertices, the slopes to the normal before lighting, and the foam to the sea's, and cuts the sea out of hulls, in a pipeline built when a hull first shows; without one the sea is drawn as before. The waves shrink with depth towards shore and in high seas. Slopes are lit 1.5 times steeper than they are (`ocean_WAKE_CONTRAST`), and the crests of the V carry more foam than a yacht makes (`made_ARM_FOAM`): from high above water shows little of its slopes.

A trail was chosen over a stepped height field: it keeps the exact phases, has no history to go unstable at a low frame rate, in a pause or after a jump, and costs nothing where there is no wake.

Probes that ask for wakes evaluate the same functions on the GPU from the tracks. The plain water readings leave them out.

## Interfaces

`Ocean` (`src/ocean/index.ts`) implements `OceanSurface` (`src/contracts.ts`).

| Member | Meaning |
|---|---|
| `update(view, dt, encoder)` | Call once a frame; `dt` in seconds, 0 when paused |
| `state` | `SeaState` at the camera, or null before the first frame and high above |
| `heightAtCamera` | Wave height at the camera, m; 0 over land or high up |
| `maxHeight` | No wave goes further from sea level than this, m |
| `wgsl`, `layout`, `bindGroup` | Shader code and bindings (group 3, names prefixed `ocean_`) |
| `gpuBytes` | GPU memory held |

`SeaState` (`src/ocean/state.ts`):

| Field | Unit and meaning |
|---|---|
| `windSpeed` | m/s at 10 m, as given to the spectrum |
| `waveAge` | Inverse wave age, 0.84 to 5 |
| `fetch` | m of open water upwind that the wind raises the sea over |
| `significantHeight` | m, whole sea |
| `peakPeriod`, `direction` | s, and unit vector of travel, of the highest train |
| `windSea` | `{ height, period, direction }` |
| `swells` | At most three, with `distance` (m), `travel` (s), `storm` (index, −1 for a turned wind) |

Directions are in surface axes. `maxHeight` and `heightAtCamera` are used by navigation; `maxHeight` also pads terrain culling.

Nothing of the sea is saved. It follows from the weather.

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 256 | texels | Grid size | `src/ocean/spectrum.ts` `N` |
| 5488, 392, 28, 2 | m | Grid sides | `src/ocean/spectrum.ts` `GRIDS` |
| 1.25 | | Horizontal displacement factor | `src/ocean/spectrum.ts` `CHOP` |
| 3 | | Swell trains | `src/ocean/state.ts` `TRAINS` |
| 48, 96 | h | History of wind and of storms | `src/ocean/state.ts` |
| 4 | s | Easing to a new sea | `src/ocean/index.ts` `EASE` |
| 3.5 | s | Foam fades to 1/e | `src/ocean/index.ts` `FOAM_LIFE` |
| 0.02 | | Foam drift over wind speed | `src/ocean/index.ts` `DRIFT` |
| 100 | m | Camera height for reading waves | `src/ocean/index.ts` `RIDE_ALTITUDE` |
| 96, 30 | texels, frames | Wind map size per face, bake interval | `src/ocean/index.ts` |
| 80 | m | Depth below which the bed is not drawn | `src/terrain/waves.wgsl` `WATER_BED_DEPTH` |

## Cost

Frame cost has not been measured here. The work per frame is one spectrum update, FFTs of five layers, foam and mips, when waves are visible; the sea state takes about 1 ms of CPU time per frame while it is being computed.

With hulls or splashes in sight, the window and its mips add about 11 MiB and are redrawn each frame; its GPU time was below the noise of a loaded machine (1600 × 900, one and eight hulls). Without them none of it is allocated or run.

## Limits

- One sea state at a time, the camera's.
- No swell from tropical storms.
- No breaking surf as geometry, no refraction or diffraction around coasts, no currents, no tides.
- Lakes share the camera's sea: by the coast a lake can carry the sea's waves of grids 2 to 4, and over a lake the sea nearby has the lake's.
- Wakes and splashes are not reflected from shores or hulls, and are drawn only near one hull: see [make waves](../how-to/make-waves.md#limits).
- The sea does not freeze.
- No underwater rendering. Navigation keeps the camera above the water; a camera taken with `sim.look` is not kept above it.
- Reflections show sky and clouds, not land or objects.
- Rivers and lakes are a separate system: [rivers and lakes](rivers-and-lakes.md).
