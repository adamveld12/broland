# How the wind works

The engine has one wind (`src/wind/`). Clouds, rain, the sea, plants and simulators all read it. It is not a fluid simulation. It is a formula of place, height, weather time, season, seed and the controls, so the wind at any past or future moment can be computed directly, with no stored state.

The sun heats the planet unevenly, heat sets the pressure, and pressure drives the wind. The exact interface and constants are on the [wind reference page](../reference/wind.md).

## What you see

Winds circle lows and highs. A place has calm days and gales. Trades blow from the east in the tropics and westerlies from the west in the middle latitudes.

![World map of the wind](../images/map-wind.webp)

**Wind** at 10 m, without gusts, at one moment (weather time 324 600 s, weather seed 0, default controls). Arrows point where the air goes. Dark blue is calm, green about 6 to 9 m/s, orange 16, red 22. Rings with a calm middle are lows. The strong patches beside highs are where the pressure falls fastest. Land is darker than the sea beside it, because friction slows the air.

Mean speed by 10° of latitude, over the sea at 10 m over a year, without gusts, both hemispheres together:

| Latitude | m/s |
|---|---|
| 0° to 10° | 5.1 |
| 10° to 20° | 7.5 |
| 20° to 30° | 5.7 |
| 30° to 40° | 5.5 |
| 40° to 50° | 8.9 |
| 50° to 60° | 7.8 |
| 60° to 70° | 3.8 |
| 70° to 80° | 6.9 |

## The model, step by step

`smoothstep(a, b, x)` rises smoothly from 0 at `a` to 1 at `b`.

### 1. Season and heat

The season is a number from −1 (the height of the north's winter) to 1 (the height of its summer). Land follows the sun 25 days late and the sea 55 days late (`src/weather/heat.ts`). It does two things for the wind: it moves the pressure, and it changes the **contrast**, the degrees by which it gets colder for each degree of latitude towards the pole.

### 2. Pressure

```
pressure = 1013 hPa + belts(latitude, season) + sum of centres(place, time)
```

![World map of the air pressure](../images/map-pressure.webp)

**Pressure** at sea level at the same moment as the wind map. Lines join places of equal pressure, 4 hPa apart. Where they are close together, the wind is strong. L is a low and H a high of 5 hPa or more. The striped background is the belts.

**Belts** (`src/weather/pressure.ts`) are bell curves in latitude: a trough of 5 hPa at the equator, highs of 8 hPa at 31°, troughs of 30 hPa at 65° and weak highs of 4 hPa at the poles. They move up to 6° north and south with the season.

**Centres** (`src/weather/systems.ts`) are round dips and bumps of one shape, `depth · (1 − q²)⁶`, with `q` the distance from the centre over its reach. The reach is twice the centre's radius. The shape is exactly 0 at its edge and its slope is a formula, so the wind needs no neighbouring samples.

| | Lows | Highs | Tropical clusters | Land centres |
|---|---|---|---|---|
| How many | 24 | 12 | 12 | 12 |
| Born at | 36° to 56° | 24° to 38° | 4° to 20° | fixed on large land areas |
| Moves | 11 m/s east, 1.5 m/s poleward | 4 m/s east | 6 m/s west, 0.5 m/s poleward | does not move |
| Life | 3 to 8 days | 5 to 12 days | 3 to 8 days | always |
| Middle, hPa | 17 to 40 below, times the contrast | 6 to 16 above | 3 below, or 17 to 29 for a storm | follows the season |

- A moving centre fills its depth over the first quarter of its life and loses it over the last third.
- Most lows are modest and a few are severe. The severe ones are tighter. A low is deeper where and when the contrast is higher, so winter lows are stronger.
- About one cluster in eight becomes a storm. A cluster has depth only over warm sea: it fades in between sea temperatures of 25.5 and 28 °C and fades out over land.
- A land centre is a low in summer and a high in winter: 0.5 hPa for each degree that the land differs from the sea, times the share of land around it.
- With weather seed 0, the area around the start point is spared the centres for the first day of wind.

### 3. The balance

Three forces balance: the push of the pressure, the turning by the planet's spin, and friction.

```
G    = slope of the pressure / 1.2 kg/m³
f    = turning by the spin at this latitude + turning around the centres near by
r    = friction: 2.5e-5 /s on the sea, 6e-5 /s on land, 1.5e-5 /s above 2 km
wind = (f · (up × G) − r · G) / (f² + r²)
```

- Air circles lows and highs, anticlockwise around a low north of the equator and clockwise south of it.
- Friction makes air leak into lows and out of highs.
- At the equator the planet's turning is 0 and air flows straight down the slope.
- The turning around a centre limits the wind of a deep low. It comes from the balance of the slope, the spin and the air's own circling. For highs it changes `f` by no more than half.
- Wind is strong between a high and a low, and calm in the middle of either.

Trades and westerlies come out of the belts and move with them.

![A rough sea with whitecaps and slanting rain](../images/ocean-storm.webp)
*A sea under a deep low.*

### 4. Height profile and jet

The balance gives the wind at 1 km. Below that it follows a logarithmic profile over the roughness length `z0`:

```
z0      = 0.2 mm over sea, 0.1 m over land (blended over the first 100 m of ground height)
h       = height above ground, clamped to 1 .. 1000 m
surface = ln(h / z0) / ln(1000 / z0)
```

| Height | Profile factor, 10 m over sea = 1 |
|---|---|
| 2 m over sea | 0.85 |
| 10 m over sea | 1 |
| 10 m over low land | 0.71 |
| 1 km | 1.43 |

Land also has more friction, which slows the wind further and turns it towards low pressure.

Higher up, using altitude above sea level:

```
low     = 1 − 0.5 · smoothstep(1000, 10000, altitude)
thermal = g / 260 K · contrast per metre · f / (f² + r²) · (altitude − 1000, held to 0 .. 10000)
          · smoothstep(0, 0.26, |sin(latitude)|)          eastward
top     = min(50 km, atmosphere_height · 500)
fade    = 1 − smoothstep(0.24 · top, top, altitude)
wind    = (balance · low + thermal) · surface · fade · setting
```

`thermal` is the thermal wind: the contrast of heat below makes the westerlies grow with height into the jet, strongest at about 11 km. Here `f` is the spin's alone and `r` is the friction above 2 km. `setting` is the wind strength control (0× to 3×), scaled toward zero when the air density is below 0.02 of Earth's.

### 5. Terrain: lift and shelter

This step runs on the CPU only. Within 1500 m of the ground, `Wind.at` reads the ground height 750 m upwind and 750 m downwind of the point.

```
near    = 1 - smoothstep(0, 1500, height_above_ground)
lift    = speed * near * clamp((downwind - upwind) / 1500, -0.5, 0.5)     upward, m/s
shelter = 1 - 0.5 * near * smoothstep(0.05, 0.35, (upwind - altitude) / 750)
```

Air rises where the ground climbs ahead and sinks where it drops. Behind ground that stands 37.5 m to 262 m above the point, the horizontal wind falls by up to half. Sea counts as height 0. Forests, buildings and roads do not affect the wind.

### 6. Gusts

Gusts are value noise on a lattice of space and time, at three scales:

| Cell size | Changes over | Amplitude |
|---|---|---|
| 2000 m | 90 s | 1 |
| 500 m | 30 s | 0.65 |
| 150 m | 10 s | 0.35 |

```
intensity = (0.12 + 0.06*land + 0.05*storm) * (1 - 0.75*smoothstep(500, 3000, height_above_ground))
gust      = noise * intensity * |mean wind| * 2.1
```

`storm` is 0 to 1, how much of the place lies inside a low or a tropical storm. The factor 2.1 is chosen in the code to give the noise a root-mean-square length along the ground of 1, so `intensity` is the gust strength as a share of the mean speed. Vertical gusts are zero at the ground and 0.4 of horizontal from 30 m up. On the CPU, terrain shelter scales gusts too.

The noise is carried downwind. Carrying it forever with a wind that differs from place to place would stretch it without limit, so there are two copies, each carried for 600 s (from 300 s behind to 300 s ahead) and then replaced with new noise. Their weights rise and fall as triangles, offset by half a cycle, and the sum is divided by `sqrt(w1² + w2²)` so the strength does not pulse.

The carrying velocity is the balanced wind at 10 m over sea, not the wind at the point's height.

## CPU and GPU

| | CPU (`index.ts`) | GPU (`wind.wgsl`) |
|---|---|---|
| Pressure, balance, height profile, thermal wind | Yes | Same arithmetic |
| Ground height | Reads it | Passed in by the caller |
| Lift and shelter | Yes | No |
| Gusts | Same hash and noise | Same hash and noise |
| Precision | 64-bit | 32-bit |

The two copies of the smooth wind are maintained by hand. The shader's header says they must stay the same arithmetic. The same holds for `src/weather/pressure.ts` and `pressure.wgsl`.

Techniques:

- **Table of centres computed on the CPU.** `Pressure.prepare` works out the 60 centres once per change of time, seed, temperature or season. `update` uploads them with the gust phases in a uniform buffer of about 2 kB. The shader only loops over them.
- **Camera-relative gust coordinates.** At planet radius, 32-bit floats are too coarse for 150 m noise. The CPU splits the camera position into an integer lattice cell and a fraction for each scale, and the shader adds the point's offset from the camera.
- **Shared integer hash.** Both sides hash lattice coordinates with the same integer operations, so they get the same gust pattern.
- **Baking instead of looping per pixel.** The ocean, clouds and rain history evaluate the smooth wind in compute passes or along a few steps, not for every pixel on screen.

A full evaluation loops over 60 centres. A gust adds up to 96 lattice hashes (16 corners × 3 scales × 2 phases). A CPU call with terrain reads the ground height three times. The time cost has not been measured.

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

- **Fetch.** The open water upwind, averaged over three rays 0.35 rad apart, up to 1000 km. It ends where the storm's wind ends: each stretch of water counts by how much its own wind blows towards the place, compared with the wind there.
- **Wind sea.** 16 looks back, 3 hours apart (48 hours). At each, the waves grow with the wind speed and duration, limited by the fetch. When the wind turns by more than about 45°, the old sea continues as swell.
- **Swell.** 16 looks back, 6 hours apart (4 days), at the 24 lows. A low with cloud strength of at least 0.5 and wind of at least 8 m/s can send swell. It is delayed by travel time, weakened by distance and blocked by land. At most three swells are kept. Tropical clusters send none.

The growth formulas, with `u` the wind, `g` gravity and `t` time:

```
x      = min((g*t / (68.8*u))^1.5,  g*fetch / u²,  17890 * min(1, 10/u))     nondimensional fetch
period = 0.286 * x^(1/3) * u / g
height = 0.0016 * sqrt(x) * u² / g                                           significant height
```

Above 10 m/s the sea stops short of fully grown, as strong winds seldom last long enough. Storm waves are then made shorter at the same height, so that they are steep.

The speed and wave age then select the wave spectrum that the GPU simulates (`src/ocean/spectrum.ts`). The calculation is split into pieces and given about 1 ms per frame, and the surface eases toward a new result over a few seconds. These lookups use no gusts and no terrain.

For the surface away from the camera, `windmap.wgsl` bakes `wind_mean` at 10 m onto a cube of 96×96 texels per face, every 30 frames. Each pixel interpolates it instead of looping over the centres. Near the camera the pixel uses the local sea's direction, and this blends to the map's direction between 5 and 60 km. Whitecap coverage follows the wind `u`, and levels off at about a tenth above 20 m/s:

```
coverage = 3.84e-6 * min(u, 20)^3.41 * smoothstep(3.5, 5.5, u)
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
- A strong high close to the equator can drive trades above 20 m/s under a clear sky, as on the right of the wind map. On Earth that is rare outside tropical storms.
- No hurricanes' core or eye.
- No fronts with a sudden change of wind.
- No sea breeze, valley wind or thunderstorm outflow.
- No swell from tropical storms.
- Terrain lift and shelter are missing from the GPU wind, so GPU readers do not see them.
- Painting does not move the pressure, so editing a world does not change its wind.
- The rain history follows the 10 m wind, which is not exactly how the weather map itself moves, so it is an estimate of what fell where.
- Looking back in time uses the present control settings and season.
- Rivers and lakes do not read the wind: their wind waves come from a fixed westerly (`src/rivers/rivers.wgsl`). Sand ripples also have a fixed direction.
- Mars has its own weather.

## Reference

[Wind reference](../reference/wind.md): interfaces, options, controls and constants. Related: [how the weather fits together](how-the-weather-fits-together.md), [ocean](../reference/ocean.md), [plants](../reference/plants.md).
