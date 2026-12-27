# How the wind works

The engine has one wind (`src/wind/`). Clouds, rain, the sea, plants and simulators all read it. It is not a fluid simulation. It is a formula of place, height, weather time, seed and the controls, so the wind at any past or future moment can be computed directly, with no stored state.

The exact interface and constants are on the [wind reference page](../reference/wind.md).

## What you see

![World map of the mean wind 10 m above ground or sea](../images/map-wind.webp)

The map is Terra in a fresh world (weather seed 0, default controls) at weather time 324600 s, with longitude -180° at the left edge. It shows the wind 10 m above the ground or sea, without gusts. Colour is speed in m/s (legend below the map). Arrows point where the air goes, and longer arrows are faster. White lines are coasts.

How to read it:

- **Bands.** Easterlies across the tropics, westerlies in the middle latitudes, weak easterlies near the poles.
- **Dark lines near 29° and 71°.** The belts change direction there, so the belt speed passes through zero.
- **Red and orange patches in the middle latitudes.** Lows. On one side the low's rotation adds to the westerlies, on the other it cancels them and leaves a dark patch.
- **Small spots in the tropics.** Tropical clusters, doing the same to the trades.
- **Darker land.** Rougher ground slows the wind at 10 m.
- **Speckles over high land.** See [height profile](#3-height-profile) and [terrain](#4-terrain-lift-and-shelter).

Mean speed by 10° of latitude, averaged over 24 times spread across a year (`docs/images/map-stats.json`; 360×180 samples, gusts off, terrain on):

| Latitude | North, m/s (eastward part) | South, m/s (eastward part) |
|---|---|---|
| 0° to 10° | 5.6 (−5.4) | 5.4 (−5.2) |
| 10° to 20° | 6.0 (−5.6) | 5.9 (−5.5) |
| 20° to 30° | 3.6 (−3.0) | 3.6 (−3.0) |
| 30° to 40° | 6.7 (+6.6) | 6.5 (+6.4) |
| 40° to 50° | 11.2 (+10.8) | 10.5 (+10.1) |
| 50° to 60° | 8.7 (+8.3) | 9.4 (+8.9) |
| 60° to 70° | 6.2 (+6.1) | 7.0 (+6.8) |
| 70° to 80° | 2.1 (−1.9) | 2.2 (−2.0) |
| 80° to 90° | 1.3 (−1.3) | 1.3 (−1.3) |

## The model, step by step

### 1. Belts

`smoothstep(a, b, x)` rises smoothly from 0 at `a` to 1 at `b`. `lat` is in degrees and `z` is the sine of the latitude.

```
a     = |lat|
u     = (-6 + 17*smoothstep(20, 42, a) - 14*smoothstep(62, 75, a)) * (1 - smoothstep(75, 90, a))
north = -2.5 * tanh(z / 0.1) * (1 - smoothstep(20, 35, a))
```

`u` is positive toward the east: trades of 6 m/s from the east, westerlies of 11 m/s, polar easterlies of 3 m/s that fall to zero at the pole. `north` is the trades' flow toward the equator. It is zero at the equator and fades out between 20° and 35°. The belt speeds and edges are in `src/weather/systems.ts`, shared with the weather map, which moves its large cloud patterns at the same `u`.

### 2. Lows and tropical clusters

There is no pressure field and there are no highs. The "pressure systems" are 32 rotating disturbances (`src/weather/systems.ts`): 20 mid-latitude lows and 12 tropical clusters. Each slot holds one system after another, and everything about it follows from the seed, the slot number and the time.

| | Lows | Tropical clusters |
|---|---|---|
| Born at latitude | 36° to 56° | 4° to 20°, the moistest of 6 candidates |
| Travel | 11 m/s east, 1.5 m/s poleward | 6 m/s west, 0.5 m/s poleward |
| Radius before age factor, planet radii | 0.1 to 0.23 | 0.06 to 0.13 |
| Life | 3 to 8 days | 3 to 8 days |

The radius is multiplied by 0.7 at birth, rising to 1.1 at 70 % of life. Strength rises over the first quarter of life and falls after 65 %.

For each system within twice its radius, with `x = distance / (0.6 * radius)` and `away = distance / radius` (`src/wind/index.ts`):

```
ring     = exp(0.5 * (1 - x*x)) * (1 - smoothstep(1.4, 2.0, away))
speed    ≈ 7.5 * strength * ring * x                          m/s
inflow   = 20° * (1 - smoothstep(200, 2000, height_above_ground))
velocity = speed * (cos(inflow) * around + sin(inflow) * inward)
         + min(strength, 1) * (1 - smoothstep(0.6, 2.0, away)) * (travel - belt_wind)
```

The speed peaks on a ring at 0.6 of the radius: 7.5 m/s for a full-strength low, times 0.65 for a tropical cluster. Rotation is anticlockwise north of the equator and clockwise south of it. The last term moves the air near the centre along with the system. `belt_wind` is subtracted at the system's own latitude, so the belt is not counted twice.

With weather seed 0, the area around the start point gets no storm wind at first. This protection fades out over the first day of wind.

![A rough sea with whitecaps and slanting rain](../images/ocean-storm.webp)
*A sea under a low's strong ring.*

### 3. Height profile

The belt and storm values are for 10 m above the open sea. Below 1 km the wind follows a logarithmic profile over the roughness length `z0`:

```
z0       = 0.2 mm over sea, 0.1 m over land (blended over the first 100 m of ground height)
gradient = ln(1000 / 0.0002) / ln(10 / 0.0002)                 ≈ 1.43
h        = height above ground, clamped to 1 .. 1000 m
surface  = gradient * ln(h / z0) / ln(1000 / z0)
```

| Height | Factor |
|---|---|
| 2 m over sea | 0.85 |
| 10 m over sea | 1 |
| 10 m over low land | 0.71 |
| 1 km | 1.43 |

Higher up, using altitude above sea level:

```
jet    = 1.5 in trades and polar easterlies, 2.5 in the westerlies
belts  = mix(surface, jet, smoothstep(1000, 10000, altitude))
storms = surface * (1 - smoothstep(6000, 16000, altitude))
top    = min(50 km, atmosphere_height * 500)
fade   = 1 - smoothstep(0.24 * top, top, altitude)
wind   = (belts_wind * belts + storm_wind * storms) * fade * setting
```

The trades' meridional part also fades out between 1 and 5 km. `setting` is the wind strength control (0× to 3×), scaled toward zero when the air density is below 0.02 of Earth's.

Because the jet blend uses altitude above sea level, not above ground, the wind 10 m above a high mountain is already partly blended toward the jet. This is why high land on the map can be faster than its surroundings.

### 4. Terrain: lift and shelter

This step runs on the CPU only. Within 1500 m of the ground, `Wind.at` reads the ground height 750 m upwind and 750 m downwind of the point.

```
near    = 1 - smoothstep(0, 1500, height_above_ground)
lift    = speed * near * clamp((downwind - upwind) / 1500, -0.5, 0.5)     upward, m/s
shelter = 1 - 0.5 * near * smoothstep(0.05, 0.35, (upwind - altitude) / 750)
```

Air rises where the ground climbs ahead and sinks where it drops. Behind ground that stands 37.5 m to 262 m above the point, the horizontal wind falls by up to half. Sea counts as height 0. Forests, buildings and roads do not affect the wind.

### 5. Gusts

Gusts are value noise on a lattice of space and time, at three scales:

| Cell size | Changes over | Amplitude |
|---|---|---|
| 2000 m | 90 s | 1 |
| 500 m | 30 s | 0.65 |
| 150 m | 10 s | 0.35 |

```
intensity = (0.12 + 0.06*land + 0.05*min(storminess, 1)) * (1 - 0.75*smoothstep(500, 3000, height_above_ground))
gust      = noise * intensity * |mean wind| * 2.1
```

The factor 2.1 is chosen in the code to give the noise a root-mean-square length along the ground of 1, so `intensity` is the gust strength as a share of the mean speed. Vertical gusts are zero at the ground and 0.4 of horizontal from 30 m up. On the CPU, terrain shelter scales gusts too.

The noise is carried downwind. Carrying it forever with a wind that differs from place to place would stretch it without limit, so there are two copies, each carried for 600 s (from 300 s behind to 300 s ahead) and then replaced with new noise. Their weights rise and fall as triangles, offset by half a cycle, and the sum is divided by `sqrt(w1² + w2²)` so the strength does not pulse.

The carrying velocity is the 10 m sea wind with a fixed 20° inflow, not the wind at the point's height.

## CPU and GPU

| | CPU (`index.ts`) | GPU (`wind.wgsl`) |
|---|---|---|
| Belts, systems, height profile, jet | Yes | Same arithmetic |
| Ground height | Reads it | Passed in by the caller |
| Lift and shelter | Yes | No |
| Gusts | Same hash and noise | Same hash and noise |
| Precision | 64-bit | 32-bit |

The two copies of the smooth wind are maintained by hand. The shader's header says they must stay the same arithmetic.

Techniques:

- **System table computed on the CPU.** `prepare` works out the 32 systems once per change of time, seed or temperature. `update` uploads them with the gust phases in a 1168-byte uniform buffer. The shader only loops over them.
- **Camera-relative gust coordinates.** At planet radius, 32-bit floats are too coarse for 150 m noise. The CPU splits the camera position into an integer lattice cell and a fraction for each scale, and the shader adds the point's offset from the camera.
- **Shared integer hash.** Both sides hash lattice coordinates with the same integer operations, so they get the same gust pattern.
- **Baking instead of looping per pixel.** The ocean, clouds and rain history evaluate the smooth wind in compute passes or along a few steps, not for every pixel on screen.

A full evaluation loops over 32 systems. A gust adds up to 96 lattice hashes (16 corners × 3 scales × 2 phases). A CPU call with terrain reads the ground height three times. The time cost has not been measured.

The GPU gust functions (`wind_gust`, `wind_at`) exist but no shader in `src/` calls them today. Every GPU reader uses `wind_mean`.

## Who reads it

| Reader | Wind used | Effect |
|---|---|---|
| [Sea state](#waves) | Smooth, 10 m, open sea, now and past | Wind sea and swell |
| Sea surface and foam | Smooth, 10 m, baked | Wave axis, roughness, whitecaps |
| [Plants](#plants) | Smooth, 10 m above ground at the camera | Lean, sway, flutter |
| [Precipitation](#precipitation-and-clouds) | Smooth and gusty | Rain history, curtain slant, drop motion |
| Clouds | Smooth, 2 and 8 km, no terrain | Noise drift |
| Fog | Smooth, 10 m | Fades fog from 3 m/s, gone at 8 m/s |
| [Simulators](#simulators) | Full wind at each sample point | Sailing, flight |

### Waves

`src/ocean/state.ts` computes the sea at the camera from wind history. It can do this because the wind can be evaluated in the past.

- **Fetch.** The open water upwind, averaged over three rays 0.35 rad apart, up to 1000 km.
- **Wind sea.** 16 looks back, 3 hours apart (48 hours). At each, the waves grow with the wind speed and duration, limited by the fetch. When the wind turns by more than about 45°, the old sea continues as swell.
- **Swell.** 16 looks back, 6 hours apart (4 days), at the 20 lows. A low with strength of at least 0.5 and wind of at least 8 m/s can send swell. It is delayed by travel time, weakened by distance and blocked by land. At most three swells are kept. Tropical clusters send none.

The growth formulas, with `u` the wind, `g` gravity and `t` time:

```
x      = min((g*t / (68.8*u))^1.5,  g*fetch / u²,  17890)     nondimensional fetch
period = 0.286 * x^(1/3) * u / g
height = 0.0016 * sqrt(x) * u² / g                             significant height
```

The speed and wave age then select the wave spectrum that the GPU simulates (`src/ocean/spectrum.ts`). The calculation is split into pieces and given about 1 ms per frame, and the surface eases toward a new result over a few seconds. These lookups use no gusts and no terrain.

For the surface away from the camera, `windmap.wgsl` bakes `wind_mean` at 10 m onto a cube of 96×96 texels per face, every 30 frames. Each pixel interpolates it instead of looping over the systems. Near the camera the pixel uses the local sea's direction, and this blends to the map's direction between 5 and 60 km. Whitecap coverage follows the wind `u`:

```
coverage = 3.84e-6 * u^3.41 * smoothstep(3.5, 5.5, u)
```

Foam drifts at 2 % of the wind speed.

### Plants

`src/plants/sway.ts` takes one wind for all plants around the camera, smoothed with a time constant of 1 s of real time. The shader bends each plant:

```
lean  = (v - 0.5)² / ((v - 0.5)² + 11²)            0 at 0.5 m/s or less
angle = 0.6 / sqrt(max(height, 0.36)) * stiffness * lean      radians
```

Near plants add travelling gust waves (spacings 67, 53, 41, 29, 23 and 31 m), a swing and leaf flutter, all fading out between 40 and 90 m. These are drawn by the plant system and are not the wind's own gust noise. Distant sprites only lean, by 0.65 of the angle.

![Grass and shrubs on a windy hillside](../images/wind-trees.webp)
*Plants on a hillside in a strong wind.*

### Precipitation and clouds

- **Rain history** (`src/precipitation/passes.wgsl`). The engine stores no wetness over time. To find what fell on a place hours ago, it steps downwind with the 10 m sea wind and reads the current weather map there. It takes 6 samples covering 12 hours, or 10 covering 4 days where snow is possible.
- **Rain curtains** (`src/fall/index.ts`). They slant by the smooth wind at the camera's altitude, or 500 m if the camera is lower.
- **Drops and flakes.** They move with the mean wind plus 0.4 of the gust, minus their fall speed. The mean wind near trees also tilts the view used to work out which drops the crowns block.
- **Clouds** (`src/clouds/field/drift.ts`). The cloud pattern turns about the planet's axis at 15 m/s at the equator times the wind setting. `drift.wgsl` bakes, on 128×128 texels per cube face, how the wind at 2 and 8 km differs from that turning (2 km only for the view from orbit). Cloud lookups are shifted by the difference, in cycles of 36 minutes near and 6 hours from orbit that cross-fade.

### Simulators

The [simulator API](../reference/simulator-api.md) returns `wind` in each sample: `Wind.at` at the sample's altitude with gusts and terrain, in m/s in surface axes (`src/sim/index.ts`). The sailing example subtracts the boat's velocity to get the apparent wind.

## Limits

- Not a flow solution. Air is not conserved and does not bend around mountains.
- Only lows and tropical clusters rotate. There are no highs.
- No sea breeze, valley wind or thunderstorm outflow.
- Terrain lift and shelter are missing from the GPU wind, so GPU readers do not see them.
- Turning with height is limited to the fading inflow angle of the systems.
- The rain history follows the 10 m wind, which is not exactly how the weather map itself moves, so it is an estimate of what fell where.
- Looking back in time uses the present control settings.
- Rivers and lakes do not read the wind: their wind waves come from a fixed westerly (`src/rivers/rivers.wgsl`). Sand ripples also have a fixed direction.

## Reference

[Wind reference](../reference/wind.md): interfaces, options, controls and constants. Related: [how the weather fits together](how-the-weather-fits-together.md), [ocean](../reference/ocean.md), [plants](../reference/plants.md).
