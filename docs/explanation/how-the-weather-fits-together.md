# How the weather fits together

The weather in BROLAND is not simulated step by step. It is a set of formulas of place, time, season, seed and five controls. This page follows the chain from climate and heat to waves, says what holds everywhere and what only around the camera, and explains why it is built this way.

## Why formulas

A real atmosphere model carries state from one step to the next. Here, any moment at any place can be computed directly. This has three uses:

- The clock can jump, run 3600 times faster or go backwards in a slider, and nothing has to catch up.
- A saved world needs only the controls and two clock offsets.
- The ocean can ask what the wind was two days ago.

The price is that nothing accumulates. There is no water budget and no memory. Where history matters (wet ground, lying snow, sea waves) the engine reconstructs it from the present rules: it looks upwind, or asks for the wind at an earlier time.

## What feeds what

```mermaid
flowchart TD
  accTitle: What feeds what in the weather
  C[Controls and seed] --> S[Lows, highs, tropical clusters]
  SEA[Season] --> HE[Heat: land, sea, contrast]
  HE --> S
  HE --> T
  HE --> PR[Pressure]
  S --> PR
  K[Climate: temperature, moisture] --> M
  S --> M[Weather map: cover, type, cirrus, base]
  C --> M
  PR --> W[Wind]
  HE --> W
  C --> W
  SUN[Sun: time of day] --> T[Temperature]
  K --> T
  T --> D[Dew point, humidity]
  D --> M
  M --> R[Rain, snow]
  T --> R
  R --> G[Wet ground, lying snow]
  W --> G
  T --> G
  D --> H[Haze, fog]
  W --> H
  M --> L[Lightning]
  R --> L
  W --> O[Waves]
  W --> P[Plants, falling drops, clouds drifting]
```

## The chain

### Climate and weather systems

Each place has a climate: a temperature from latitude and height, and a moisture from latitude, height and noise (see [the planet](../reference/planet.md)). It is the yearly mean, and biomes follow it. The painter can change it.

Heat adds the season. Land swings widely and follows the sun 25 days late; the sea swings little and follows 55 days late. The temperature, snow and ice follow it.

Pressure is a sum of belts by latitude and of round centres: 24 lows, 12 highs, 12 tropical clusters and 12 centres fixed over the large land areas. The lows, highs and clusters are born, travel, grow and fade over 3 to 12 days. About one cluster in eight becomes a storm over warm sea. The climate decides where it is usually cloudy; the systems decide where it is cloudy today. Painting does not move the pressure, so editing a world does not change its weather.

### Wind

The push of the pressure, the turning by the planet's spin and friction balance. Air circles lows and highs, and the belts give trades and westerlies. The contrast of heat between the equator and the pole builds a jet aloft. See [how the wind works](wind-in-depth.md).

### Temperature over the day

The day's mean comes from the climate, plus the season, plus the temperature control, minus 6.5 °C per km of height. Around it the air swings, warmest three hours after noon. Deserts under a clear sky swing most (±11 °C at the equator), wet land less (±4 °C), the sea hardly (±0.5 °C).

### Dew point and humidity

The engine does not track water vapour. It gives each place a **gap** between temperature and dew point: small over the sea and wet ground, large over deserts, smaller under cloud, shifted up to 4 °C by the humidity control. The dew point stays put through the day while the temperature swings, so mornings are damp and afternoons dry. Relative humidity follows from the gap.

The gap drives several things at once, which is why they agree with each other:

- cloud base: 125 m per degree over land,
- haze and fog,
- how fast the ground dries.

### Stability

Stability has no physical profile behind it. It acts on the cloud map. Unstable air pushes cloud type toward towers. Stable air pushes it toward low sheets and spreads the cover.

### Clouds

The [weather map](../reference/weather.md#the-weather-map) holds four numbers everywhere: cover, type, cirrus and base height. It combines the climate, the systems, noise patterns carried by fixed belts of wind, and the controls. [Clouds](../reference/clouds.md) are drawn from it.

### Rain or snow

Only cover above 0.72 precipitates. Cloud type chooses steady rain (sheets, up to 2.8 mm/h) or showers (towers, up to 30 mm/h). Rain evaporates below a high base. Temperature chooses snow (≤ 0.5 °C), sleet or rain (≥ 2 °C). See [rain and snow](../reference/rain-and-snow.md).

### What lies on the ground

Because nothing is stored, the engine assumes the weather was carried past by the wind: what fell here hours ago is what falls now that far downwind. From that it gets a wetness and an amount of fresh snow. Wetness decays in 1 to 14 hours, faster in warm dry air. Snow melts 4 mm a day per degree above freezing. The day's mean temperature is used, so that snow does not vanish every afternoon.

This is cheap and works for any time, but it is only plausible, not consistent: ground can change when the wind changes, although nothing new fell. Keeping a real snowpack was rejected, because state would break jumping in time.

Ice on water follows the same day's mean temperature, the flow speed and the foam: see [rivers and lakes](../reference/rivers-and-lakes.md).

### Haze and fog

Damp air multiplies the dust, up to five times. Where the gap on land falls under 3.5 °C and the wind is light, a fog layer lies on low ground. Wind stirs it away between 3 and 8 m/s. See [sky and atmosphere](../reference/sky-and-atmosphere.md).

### Lightning

Flashes come from towers with heavy rain. Each second of weather time decides by hash which cells flash, so the same moment flashes the same way again. See [lightning](../reference/lightning.md).

### Waves

The [wind](../reference/wind.md) raises the sea. The sea at the camera is built from the wind of the last two days over the open water upwind, plus swell from mid-latitude lows of the last four days. Waves grow only over the water that the storm's wind reaches, and in strong winds they stop short of a fully grown sea. Tropical clusters send no swell. See [ocean](../reference/ocean.md). Lakes and rivers do not respond to the wind.

## Where each thing holds

| Holds everywhere on the planet | Holds only around the camera |
|---|---|
| Climate and season | Haze and fog (one value for the view) |
| Pressure and storm systems | Cloud cover, base and rain used in the humidity of any point |
| Cloud map | Snow share of what falls (particles, curtains, samples, readout) |
| Wind | Rain and snow reported in simulator samples |
| Temperature and its daily swing (cover in the swing: camera's) | Drops, splashes, rings, puddles |
| Rain rate, wetness, lying snow on screen | Sea state and swell |
| | Lightning flashes, plant sway |

A simulator that samples a point far from the camera gets the right temperature and wind there, but the camera's cloud, rain and sea.

## What you can set

| Setting | Where | What it moves |
|---|---|---|
| Humidity | Sky tab | Gap → cloud base, cover, haze, fog, drying, rain |
| Temperature | Sky tab | Snow or rain, melting, ice, towers, sea warmth for tropical storms |
| Stability | Sky tab | Cloud type and cover → showers, steady rain, lightning |
| Wind strength | Sky tab | Every wind, so also waves, plants, fog, slant, speed of the weather |
| Weather speed, pause | Sky tab | The weather's clock |
| New weather | Sky tab | Where systems and patterns are |
| Time of day | Sky tab | The sun, so temperature, cloud base and fog |
| Season | Sky tab | The sun, so temperature, snow, ice, pressure and wind |
| Clouds, air | Air tab | Whether there is water in the sky, and air for wind |
| Biomes, temperature, moisture | Painting | The climate (see [painting](../reference/painting.md)) |

## Predicting a change

**Turn humidity up.** The gap narrows. Over land the cloud base drops, cloudy regions fill, haze thickens and fog forms more easily. More sky passes 0.72 cover, so it rains in more places, and less evaporates on the way. The ground stays wet longer.

**Turn humidity down.** Small clouds thin and vanish, then larger ones. The base rises, so light rain no longer reaches the ground. The air is clear.

**Make the air unstable.** Flat cloud grows into towers. Rain comes as heavy local showers with lightning.

**Make it stable.** Towers collapse into a low sheet. Lightning and showers stop. Thick parts give steady rain.

**Warm it.** The snow line climbs about 150 m per degree. Snow melts and ground dries faster, ice retreats, tropical storms form over more sea and clouds grow somewhat taller. The cloud base and the biomes do not change.

**Cool it.** The reverse: snow reaches lower ground and stays.

**Strengthen the wind.** Weather passes faster, seas grow, plants bend, rain slants, fog clears. At zero the weather stands still, the sea calms and fog is left in peace.

Exact ranges and formulas are in [weather](../reference/weather.md). To read values from a program, see [Look up weather](../how-to/look-up-weather.md).
