# Wind

One wind for everything that moves with the air (`src/wind/`), in metres a second, as a function of place, height, weather time, season, seed and controls. It comes from the slope of the air's pressure, with a jet aloft, gusts and, on the CPU, lift and shelter from the ground.

![Grass and shrubs on a hillside in a strong wind](../images/wind-trees.webp)
*Plants lean downwind and sway in gusts.*

See also [weather](weather.md), [ocean](ocean.md), [plants](plants.md) and the [simulator API](simulator-api.md).

## What it does

### Pressure and wind

The wind balances the push of the [pressure](weather.md#pressure), the turning by the planet's spin, and friction.

```
G    = slope of the pressure / 1.2 kg/m³
f    = turning by the spin at this latitude + turning around the centres near by
r    = friction, more over land, less with height
wind = (f · (up × G) − r · G) / (f² + r²)
```

| Result | What you see |
|---|---|
| Belts of pressure | Trades from the east in the tropics, westerlies in the middle latitudes; they move with the season |
| Lows and highs | Air circles them, leaks into lows and out of highs near the ground; anticlockwise around a low north of the equator |
| Between a high and a low | Strong wind |
| Middle of a low or high | Calm |
| Equator | Air flows straight down the slope |

A low's wind is strongest at 0.6 of its radius and ends at twice its radius. Above 1 km the thermal wind, from the contrast of heat between the equator and the pole, builds the westerlies into a jet up to 11 km, and the wind of the pressure's slope weakens to half by 10 km.

Mean speed over the sea at 10 m over a year, without gusts, is 7.5 m/s at 10° to 20°, 8.9 at 40° to 50° and 3.8 at 60° to 70°. See [the full table](../explanation/wind-in-depth.md#what-you-see).

![A storm at sea](../images/ocean-storm.webp)
*A deep low raises a rough sea.*

### Height

| Height | Profile factor, 10 m over sea = 1 |
|---|---|
| 2 m over sea | 0.85 |
| 10 m over sea | 1 |
| 10 m over land | 0.71 |
| 1 km over either | 1.43 |

This is a logarithmic profile with roughness length 0.2 mm over sea and 0.1 m over land, changing over the first 100 m of ground height. All wind fades out between 0.24 and 1 times the top, which is the lesser of 50 km and half the atmosphere's height (50 km on Earth).

### Gusts

Noise at three scales, 2000, 500 and 150 m, changing over 90, 30 and 10 s, and carried with the 10 m wind. Root-mean-square strength as a share of the mean speed:

| Where | Share |
|---|---|
| Sea | 0.12 |
| Land | 0.18 |
| Inside a low or tropical storm | up to 0.05 more |
| Above 3 km over ground | a quarter of these |

Vertical gusts are 0.4 of horizontal from 30 m up, and none at the ground.

### Ground (CPU only)

Within 1500 m above the ground, `Wind.at` reads the height 750 m up- and downwind.

- Lift: air rises on the windward side and sinks behind, by the slope times the speed, slope limited to ±0.5.
- Shelter: behind steep ground the wind falls by up to half.

Forests, buildings and roads have no effect.

### Controls

| Control | Effect |
|---|---|
| Wind strength (Sky tab, 0× to 3×) | Multiplies every speed, including gusts, and how fast weather moves |
| Season (the clock) | Moves the pressure belts, deepens winter lows, turns land centres from summer lows to winter highs, changes the jet |
| Atmosphere density (Air tab) | Below 0.02 × Earth, wind scales down to nothing |
| Atmosphere height | Sets the top (above) |
| Temperature | Warms or cools the sea, so more or fewer tropical clusters have depth |
| Seed | Different centres and gusts |
| Humidity, stability | No effect |

Painted land and climate do not move the pressure, so editing a world does not change its wind.

For seed 0, the start point is spared the centres of pressure for the first day of drift.

The readout shows the wind and the pressure at the camera below 50 km. The **Storm at sea** place goes to the windiest open sea near a deep low.

## Who reads the wind

| Reader | Which wind | Effect | File |
|---|---|---|---|
| Clouds | Smooth, at 2 and 8 km, without terrain | Cloud noise drifts | `src/clouds/field/drift.ts` |
| Rain history | Smooth, 10 m, sea | Where recent rain fell | `src/precipitation/passes.wgsl` |
| Drops and flakes | Mean, plus 0.4 of the gust | Slant and drift | `src/fall/index.ts` |
| Rain curtains | Smooth, at least 500 m up | Slant | `src/fall/index.ts` |
| Sea state | Smooth, 10 m, sea, now and up to 4 days back | Waves and swell | `src/ocean/state.ts` |
| Sea surface and foam | Smooth, 10 m, baked map | Wave direction on screen | `src/ocean/windmap.wgsl` |
| Plants | Smooth, 10 m above the ground at the camera | Lean, sway, flutter | `src/plants/sway.ts` |
| Fog | Smooth, 10 m | Clears fog from 3 m/s, all of it at 8 m/s | `src/globe.ts` |
| Simulator samples | Full wind at the point | Sailing, flight | `src/sim/index.ts` |

Rivers and lakes do not read it: their wind waves use a fixed west wind. Sand ripples also have a fixed direction.

### Plants

`Sway` takes one wind for all plants around the camera, eased over about 1 s of real time.

- No motion at 0.5 m/s or less. The lean is `0.6/√height` radians times a stiffness factor times `u²/(u² + 11²)`, with `u` the speed above 0.5 m/s and height in metres (at least 0.36 in the formula).
- Gust waves 67, 53, 41, 29, 23 and 31 m apart travel downwind.
- Sway, gust response and leaf flutter fade out between 40 and 90 m from the camera. Flutter is full at 9 m/s.
- Sprites only lean, at 0.65 of the angle.

The motion runs on real time and stops when time is paused.

## How it works

`src/wind/index.ts` (CPU) and `src/wind/wind.wgsl` (GPU) do the same arithmetic for the smooth wind.

1. `Pressure.prepare` (`src/weather/pressure.ts`) takes the centres at the drift time and season and builds a table of them.
2. The slope of the belts and of every centre in reach is summed. It is a formula, so no neighbouring points are sampled.
3. The balance above gives the wind from the slope and the turning.
4. The thermal wind, height profile and fade are applied, then the strength setting.
5. Lift and shelter (CPU).
6. Gusts: value noise on a lattice of space and time, two phases of 600 s cross-faded.

The result depends on no stored state, so past wind can be asked for. Past values use the present controls and season.

## Interfaces

`Wind`:

| Member | Meaning |
|---|---|
| `at(dir, altitude, options?, out?)` | Vector in surface axes, m/s |
| `local(dir, altitude, options?, out?)` | East, north, up |
| `update(camera)` | Writes the GPU buffer, once a frame |
| `wgsl`, `buffer` | GPU functions and `wind_Params` |
| `stormAtSea()` | A unit direction, or null in a calm |
| `pressureAt(dir)` | hPa at sea level now |

`dir` is a unit direction in surface axes, `altitude` metres above the sea.

| Option | Default | Meaning |
|---|---|---|
| `secondsAgo` | 0 | Weather seconds into the past |
| `gusts` | true | False for the smooth wind |
| `terrain` | true | False to treat the point as open sea |

GPU: `wind_mean(d, altitude)`, `wind_mean_over(d, altitude, ground)`, `wind_gust(d, altitude, offset, ground)`, `wind_at(d, altitude, offset, ground)`. `offset` is the point minus the camera in metres.

From a simulator, use the sample's `wind`. See the [simulator API](simulator-api.md).

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 1.2 | kg/m³ | Air density in the balance | `src/weather/pressure.ts` |
| 2.5e-5, 6e-5, 1.5e-5 | 1/s | Friction on sea, on land, above 2 km | `src/wind/index.ts` |
| 260 | K | Air temperature for the thermal wind | `src/wind/index.ts` |
| 2000, 500, 150 | m | Gust scales | `src/wind/index.ts` |
| 600 | s | Gust phase | `src/wind/index.ts` |
| 750, 1500 | m | Slope reach, height of ground influence | `src/wind/index.ts` |
| 15 | m/s | Counts as a storm for the place search | `src/wind/index.ts` |

## Cost

The GPU parameter buffer is about 2 kB. Each evaluation loops over 60 centres; a gust adds up to 96 lattice hashes. A CPU call with terrain reads the ground height three times. Time has not been measured.

## Limits

- The wind is not a flow solution: it does not conserve air or bend around mountains.
- No hurricanes' core or eye, and no fronts with a sudden change of wind.
- No sea breeze, valley wind or thunderstorm outflow.
- Lift and shelter are not in the GPU wind.
- Rivers and lakes do not feel the wind. Mars has its own weather.
