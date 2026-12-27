# Weather

The weather is the clock, the season, the five controls, the pressure with its lows and highs, the global cloud map and the air at a point (temperature, dew point, humidity, haze, fog). The code is in `src/weather/`; `src/globe.ts` connects it to the rest of the engine. For the chain of cause and effect, see [How the weather fits together](../explanation/how-the-weather-fits-together.md).

![The planet from orbit with spiral storm systems and fronts](../images/weather-orbit.webp)
*Cloud systems seen from orbit.*

Related pages: [rain and snow](rain-and-snow.md), [wind](wind.md), [clouds](clouds.md), [lightning](lightning.md), [ocean](ocean.md), [sky and atmosphere](sky-and-atmosphere.md). To read values from code, see [Look up weather](../how-to/look-up-weather.md) and the [simulator API](simulator-api.md).

## What it does

### Features

| Feature | What you see | Extent |
|---|---|---|
| Cloud map | Cloud cover, cloud type, high cirrus and cloud base that move and change | Whole planet |
| Pressure | Belts by latitude, 24 lows with cold fronts and spiral arms, 12 highs that clear the sky, 12 tropical clusters, 12 land centres | Whole planet |
| Season | Temperature, snow and ice change through the year; winter lows are stronger | Whole planet |
| Climate | Cloudier tropics and mid-latitudes, clearer subtropics; wet ground is cloudier | Whole planet |
| Daily temperature swing | Warm afternoons, cool mornings; changes the cloud base and fog | Every point, but the cloud cover used in it is the camera's |
| Haze | Damp air is hazier | One value, from the air at the camera |
| Ground fog | A low layer on land when the air is near its dew point and calm | One value, from the air under the camera |
| Start weather | Fair-weather cumulus and no storm over the start point for the first day | Seed 0 only |

![Weather controls in the Sky tab](../images/weather-panel.webp)
*The Sky tab of the panel.*

### Controls

The Sky tab (`src/studio/sky.ts`) has the time of day, the season and the weather controls. Each slider gesture is one undo step.

| Control | Field | Range (step) | Default |
|---|---|---|---|
| Humidity | `humidity` | −1 (dry) to 1 (moist), 0.05 | 0 |
| Temperature | `temperature` | −10 to +10 °C from normal, 0.5 | 0 |
| Stability | `stability` | −1 (unstable) to 1 (stable), 0.05 | 0 |
| Wind strength | `wind` | 0× to 3×, 0.1 | 1 |
| Weather speed | `speed` | 0.25× to 2×, 0.25 | 1 |
| Pause weather | `paused` | on, off | off |
| New weather | `seed` | random, 1 to 1 000 000 | 0 |
| Time of day | camera clock | 0 to 24 h, 1 minute | |
| Season | camera clock | day of the year | |

The **Clouds** switch in the Air tab (`src/studio/air.ts`) turns off the clouds and everything that needs water in the air: rain, snowfall, lightning, haze increase and fog. The Mars-like, Dense and No air presets have it off.

The time buttons run the planet's clock at 1×, 60×, 600× or 3600×, or pause it.

### What each control changes

| Change | Clouds | Rain and storms | Air and ground |
|---|---|---|---|
| Moister (`humidity` > 0) | Cover rises where the air is already near saturation; clear regions stay distinct. Base up to 500 m lower over land | More cloud passes the rain threshold; less rain evaporates below the lower base | Dew point up to 4 °C closer to temperature, more haze and fog, slower drying |
| Drier (`humidity` < 0) | Missing cover is multiplied by up to 2; at −1 everything under half cover clears. Less cirrus. Base up to 500 m higher over land | Less rain; light rain evaporates before it lands | Larger gap, less haze and fog, faster drying |
| Stable (`stability` > 0) | Type moves to 0 (sheets), cover rises, drawn layer is 600 m thick at 1 | No showers, towers or lightning at 1; steady rain from thick sheets remains | No direct effect |
| Unstable (`stability` < 0) | Type moves toward 1 (towers) | Heavy showers and lightning | No direct effect |
| Warmer (`temperature` > 0) | Type rises by 0.015 per °C | Warmer sea, so tropical clusters and storms form over more of it | Snow turns to rain higher up, snow melts and ground dries faster, less ice |
| Colder | Type falls | Fewer tropical clusters and storms; none at the slider's coldest | Lower snow line, lying snow lasts |
| Stronger wind (`wind` > 1) | Clouds and storms move and age faster | Rain slants more; showers change faster | [Wind](wind.md): waves, swaying plants; fog clears |
| `wind` = 0 | Clouds and storms stop and neither form nor fade | Rain stays where it is | Calm sea, no swell, fog is not stirred away |

A change of temperature does not change the cloud base or the biomes. The terrain's permanent snow comes from the climate, not from this control.

### Clock and pause

Weather time is `offset + speed × simulated seconds`; paused, the rate is 0. A change of `speed`, `paused` or `wind` adjusts the offsets so that nothing jumps.

Pausing the weather freezes systems, clouds, showers, lightning and the ground's history. The sun still moves, so the daily swing, cloud base and season still change. Waves, swaying plants and falling drops run on real time and continue. Setting the time of day or the season moves the sun and not the weather's time: lows stay where they are, but the season changes temperature, pressure and wind.

### Places menu

The Places menu (`src/globe.ts`) has three weather destinations.

| Entry | Where it goes | If none |
|---|---|---|
| Storm at sea | About 3 m above the waves of deep open sea, facing the wind, on the windy side of a deep low (`Wind.stormAtSea`) | "There is no storm at sea just now." |
| Rain | The land point with the heaviest rain, by day if possible (`Precipitation.rainyPlace`) | "It rains nowhere on land just now." |
| Thunderstorm | 15 km from the tower with the most flashes, looking at it, 60 m above land or 30 m above sea (`Precipitation.stormyPlace`) | "There is no thunderstorm anywhere just now." |

If it is dark at the destination of the storm or thunderstorm entry, the clock is set to 15:00.

## How it works

Order within a frame (`src/globe.ts`): local air at the camera, ocean, simulators, …, cloud field (which repaints the weather map), wind, precipitation, falling particles, haze and fog, lightning, sky.

### Climate

`climateAt` in `src/planet/biomes.ts` gives a temperature and a moisture (0 to 1) for any direction and height. It is the yearly mean: it does not depend on time or season, and biomes follow it.

- Temperature: `29 − 46·sin²(latitude) − 0.0065·height` °C plus noise.
- Moisture: 0.5 plus noise, wetter on low ground and near the equator, drier above 500 m and near 26° latitude.
- Painted biomes, temperature and moisture replace or shift both.

### Season

`src/weather/heat.ts` (and `heat.wgsl`). The season runs from −1 (height of the north's winter) to 1 (height of its summer). Land lags the sun by 25 days, the sea by 55.

| What | Swing about the yearly mean |
|---|---|
| Land | Up to ±22 °C at the pole, falling to 0 at the equator (`22·sin²(latitude)`) |
| Sea | Up to ±4.5 °C outside the tropics, 0 at the equator |

A point takes land's and sea's swing by the share of land around it. The temperature shown, snow and ice follow the season; biomes keep the yearly mean. The sea temperature that feeds tropical clusters is `28.5 − 34·|sin(latitude)|^2.4` plus the season, at least −1.8 °C.

### Pressure

`pressure = 1013 hPa + belts(latitude, season) + sum of centres(place, time)`, at sea level.

**Belts** (`src/weather/pressure.ts`): a trough of 5 hPa at the equator, highs of 8 hPa at 31°, troughs of 30 hPa at 65° and highs of 4 hPa at the poles. They move up to 6° with the season.

### Storm systems

The centres of pressure, `Systems` in `src/weather/systems.ts`. There are 60: 48 slots that each hold one moving system after another, and 12 that stay. Their state is a function of seed, drift time, temperature setting and season alone, so any moment can be computed directly. Drift is "seconds of normal wind": it advances `wind` seconds per weather second.

| | Lows | Highs | Tropical clusters | Land centres |
|---|---|---|---|---|
| Count | 24, half per hemisphere | 12, half per hemisphere | 12 | 12 |
| Born at | 36° to 56° | 24° to 38° | 4° to 20°, the moistest of 6 random places | fixed on large land areas |
| Life | 3 to 8 days | 5 to 12 days | 3 to 8 days | always |
| Travel | east 11 m/s, poleward 1.5 m/s | east 4 m/s | west 6 m/s, poleward 0.5 m/s | none |
| Radius | about 290 to 1600 km | about 1100 to 1900 km | about 250 to 570 km | about 1400 km |
| Middle, hPa | −17 to −40, times the contrast of heat | +6 to +16 | −3; a storm −17 to −29 | −0.5 per °C that land is warmer than sea, times the share of land |

- A moving system fills over the first quarter of its life and fades over the last third.
- About one cluster in eight becomes a storm. Clusters have depth and cloud only over warm sea (fading in from 25.5 to 28 °C), not over land.
- Lows and storms turn anticlockwise north of the equator and clockwise south of it.
- Land centres act on the wind and pressure, not on the cloud map.
- Painted land and climate do not move the pressure, so editing a world does not change its weather.

### The weather map

`Weather` (`src/weather/index.ts`) and `src/weather/map.wgsl`. A cube map with 512×512 texels per face and 8 mip levels:

| Channel | Meaning |
|---|---|
| r | Cloud cover, 0 to 1 |
| g | Cloud type: 0 stratocumulus sheet, 0.45 cumulus, 1 tower |
| b | Cirrus |
| a | Cloud base: `1200 + 4800·a` m above the sea (level 0). Coarser levels hold the maximum cover |

Its inputs:

- Two pattern cube maps baked once (`src/weather/pattern.wgsl`): systems, cirrus, cells and cloud streets; fair-weather fields, type and towers.
- Climate moisture, 64 texels per face, sampled at sea level.
- Mean ground height, 128 texels per face, read on the CPU within 6 ms per frame and reread where the ground is edited.
- The moving systems. Lows bring cloud by their depth, and deep lows spread wider. Highs clear the sky.

For each texel:

1. Wanted cloudiness from latitude and moisture: 0.27, plus 0.3 in a belt around 5° N, minus 0.12 around 23°, plus 0.24 around 50°, plus 0.06 near the poles, plus `0.45·(moisture − 0.5)`.
2. The background pattern, carried by the wind belt of the latitude, twisted by nearby systems. Two copies half a cycle of 4 days apart are cross-faded, so the pattern renews.
3. `level` = pattern + systems' arms and fronts, less the highs' clearing, + `0.62·(wanted − 0.5)`. Cover, type, towers and cirrus follow from it.
4. Humidity. The cover relation follows Sundqvist, `cover = 1 − sqrt(deficit / critical deficit)`: dry air multiplies what is missing from a full sky by `exp(0.7·|humidity|)` and thins small clouds by `1 + humidity`. Moist air mixes cover toward 1 where `level` is high enough, fully from `humidity` ≈ 0.7.
5. Stability and temperature:
   - `type = mix(type, 1, max(−s, 0)·(0.6 + 0.35·core)) + 0.015·warm`, then `type ·= 1 − max(s, 0)`.
   - `cover = 1 − (1 − cover)^(1 + 1.5·max(s, 0))`, and stable air adds a sheet of up to 0.7 where the air is near saturation.
6. Cloud base over land: 125 m per degree of dew-point gap (see below), limited to 1200 to 3200 m, plus the ground's mean height. Over the sea it is 1200 m.

Painting is spread over frames in bands of 512×128. A new sweep starts when drift has advanced 100 s, when the sun has turned 0.065 rad (15 minutes), or after a change of controls, climate or ground. A change is blended in over three sweeps (half, half, full). A drift jump of more than 6 h is painted in one frame. Between sweeps the whole map turns about the spin axis at 15 m/s at the equator, and [clouds](clouds.md) move further with the local wind.

### Temperature, dew point, humidity

`LocalAir` in `src/weather/local.ts`; the map uses the same formulas from `src/weather/local.wgsl`.

**Daily swing.** It has the form `amplitude · cos(skewed hour angle)`, highest three hours after noon and lowest near sunrise.

| Surface | Half range at the equator, clear sky |
|---|---|
| Sea | 0.5 °C |
| Dry land (moisture ≤ 0.1) | 11 °C |
| Wet land (moisture ≥ 0.8) | 4 °C |

It is multiplied by `1 − 0.6·cover`, shrinks toward the poles, and falls to 1/e at 800 m above the ground. "Land" is the share of nine points within 2.5 km that are above sea level.

**Temperature** = climate at sea level + season + temperature setting − 6.5 °C/km up to 11 km + swing.

**Dew-point gap at the ground** = `max(0.3, 3.5 + (inland − 3.5)·land − 4·humidity + swing)`, where `inland = 10.4 − 6·(m − 0.65) − 3·(min(cover, 0.6) − 0.1) + 6·(1 − smoothstep(0.1, 0.5, m)) − 4.5·smoothstep(0.4, 1, m)` and `m` is moisture. Because the swing is in the gap, the dew point stays constant through the day: the same air is dry in the afternoon and damp at dawn.

**Aloft** the gap closes linearly to 0 at the camera's cloud base and opens by 1 °C per 125 m above it, at most 30 °C. Rain at the camera narrows it by up to 85 % (full at 2 mm/h). Relative humidity is `e(dew point) / e(temperature)` with the Magnus formula.

### Haze and fog

`src/globe.ts` computes them from the air under the camera; `src/sky/index.ts` and `src/sky/atmosphere.wgsl` draw them.

![Hazy humid air](../images/weather-humid-haze.webp)
*Damp air multiplies the dust.*

**Haze** multiplies the dust by `min(5, 0.8·(1.001 − RH)^−0.7)`: 0.8 in dry air, about 1.3 at 50 % and 4 at 90 % relative humidity. The extra fades out between 3 and 20 km camera altitude. It follows over 3 s, or at once after a move of more than 10 km in a frame.

![Fog on low ground at dawn](../images/weather-ground-fog.webp)
*Ground fog in calm damp air.*

**Fog** = `land · smoothstep(3.5 → 1, gap) · (1 − smoothstep(3, 8, wind at 10 m in m/s))`. Extinction is `0.012·fog²` per metre at the lowest ground around, thinning upward with a height of `40 + 0.7·(ground − lowest ground)` m. It fades out between 2000 and 6000 m above the low ground.

## Interfaces

`Weather` (`src/weather/index.ts`):

| Member | Meaning |
|---|---|
| `settings: WeatherSettings` | The fields in the controls table |
| `set(change)` | Changes controls; the clock and drift continue |
| `time` | Weather seconds |
| `drift`, `driftAt(time)` | Seconds of normal wind; past and future use the present controls |
| `season` | `{ land, sea }`, −1 to 1, set from the clock; a look into the past uses the present one |
| `climateVersion` | Counts readings of the climate |
| `repainting`, `regrounding` | The map is out of date |
| `sampleClimate()` | Rereads ground moisture |
| `reground(regions)` | Rereads ground height there |

`LocalAir` (`src/weather/local.ts`): `update(sun)` once a frame, then `at(dir, altitude, place)` → `{ temperature (°C), dewPoint (°C), humidity (0 to 1) }` and `fog(dir, place)` → 0 to 1 in calm air. `dir` is a unit vector in surface axes, altitude is metres above the sea, `place = newPlace()` caches the lookup for 200 m or 1 s. `vapourPressure(celsius)` returns Pa and `snowShare(celsius)` 0 to 1.

The weather controls have no public scripting interface; `window.broland` exposes `sim` and `lightning`.

**Saved state.** The world file has a `weather` section with the settings, `offset` and `windShift`. Loading rejects a section with a missing or non-finite field. Export and import are in the World tab (`src/studio/world.ts`); see [world files](world-files.md).

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 512, 8 | texels, levels | Weather map face and mips | `src/weather/index.ts` |
| 100 | s of drift | Repaint when exceeded | `src/weather/index.ts` |
| 4 | days | Life of a background pattern | `src/weather/index.ts` |
| 24, 12, 12, 12 | systems | Lows, highs, tropical clusters, land centres | `src/weather/systems.ts` |
| 25, 55 | days | Lag of land and sea behind the sun | `src/weather/heat.ts` |
| 0.0065 | °C/m | Lapse rate | `src/weather/local.ts` |
| 125 | m/°C | Cloud base per degree of gap | `src/weather/map.wgsl` |
| 1200 to 3200 | m | Cloud base over land, above mean ground | `src/weather/map.wgsl` |
| 0.012 | 1/m | Thickest fog | `src/sky/index.ts` |
| 5 | × dust | Most haze | `src/sky/index.ts` |

## Cost

The weather map is painted in at most 3 bands per frame for passing time, 4 after a change or a turn of the sun. The pattern and map textures take about 8 MB. Frame time has not been measured here.

## Limits

- There is no simulation of the atmosphere. Nothing is conserved and nothing depends on its history.
- No seasons in the biomes; the season changes temperature, pressure and wind.
- No hurricanes' core or eye, and no sea breeze or valley wind.
- Mars has its own weather.
- Temperature does not change along a coast or with wind direction: no advection, fronts carry no cold air.
- Humidity at any point uses the camera's cloud cover, cloud base and rain.
- Haze and fog are single values for the whole view.
- There is no visibility value.
- The map's texels are about 25 km across at a face centre.
