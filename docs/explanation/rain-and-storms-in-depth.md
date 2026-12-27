# Rain and storms in depth

Terra has no simulation of the atmosphere. Cloud, rain and storms are formulas of place, weather time, season, seed and the controls. This page follows them from the moving storm systems to the drops in front of the camera.

All maps are equirectangular, with longitude −180° at the left edge and north at the top. They show a fresh world (weather seed 0, default controls), at weather time 324 600 s for the maps of things that change. They were drawn with the engine's own code by `bun scripts/render-maps.ts`; the numbers are in [map-stats.json](../images/map-stats.json). Towards the poles the projection stretches everything sideways.

## What you see

![Rain rate reaching the ground](../images/map-rain-rate.webp)

**Rain rate** at the ground, or at sea level over sea, with snow counted as water. Dark areas are dry. Blue is under 1 mm/h, green about 1, yellow 2, red 10. The scale is not linear. Rain comes in small patches: a band north of the equator, two belts in the middle latitudes, long strips near the poles, and very little around 25°.

### Rain statistics

The mean rain over the globe is **0.116 mm/h, which is 2.8 mm a day or 1018 mm a year**. Earth has about the same: 2.7 to 3 mm a day, about 1000 mm a year.

These figures average 24 times spread over one year, each in its season, weighted by area.

| Quantity | Value |
|---|---|
| Mean, whole globe | 0.116 mm/h (2.8 mm/day, 1018 mm/year) |
| Mean over land / sea | 0.123 / 0.112 mm/h |
| Lowest and highest global mean of the 24 times | 0.096 and 0.142 mm/h |
| Area with any rain or snow | 10.8 % |
| Area above 0.1 mm/h | 9.4 % |
| Mean where above 0.1 mm/h | 1.2 mm/h |
| Median / 95th percentile where raining | 0.96 / 2.0 mm/h |
| 95th / 99th percentile over all area | 1.1 / 2.0 mm/h |
| Highest sample | 29 mm/h |
| Mean cloud cover | 22 % |
| Area more than half covered | 21 % |

| Latitude band | North | South |
|---|---|---|
| 0–10° | 0.215 | 0.119 |
| 10–20° | 0.047 | 0.055 |
| 20–30° | 0.014 | 0.021 |
| 30–40° | 0.053 | 0.088 |
| 40–50° | 0.191 | 0.248 |
| 50–60° | 0.254 | 0.246 |
| 60–70° | 0.105 | 0.121 |
| 70–80° | 0.084 | 0.025 |
| 80–90° | 0.104 | 0.305 |

Values are in mm/h, each a mean over the 24 times.

## The model

### 1. The system slots

`src/weather/systems.ts` defines 48 moving slots: 24 mid-latitude lows, 12 highs and 12 tropical clusters (lows and highs alternate north and south). A slot holds one system after another. Nothing is stepped forward: the state at any time follows from the time, the seed, the season and the temperature setting. Another 12 centres stay over the large land areas; they shape the [wind](wind-in-depth.md) and not the cloud.

The time used is the *drift*: seconds of normal wind, which advance `wind` seconds per weather second (`src/weather/index.ts`).

```
life       = day · (3 + 5·hash(seed, slot))          // 3 to 8 days, fixed per slot; highs 5 to 12
turns      = drift / life + hash'(seed, slot)        // offset, so slots are out of step
generation = floor(turns)                            // which system the slot holds
age        = turns − generation                      // 0 born, 1 gone
```

| | Lows | Highs | Tropical clusters |
|---|---|---|---|
| Born at latitude | 36° to 56° | 24° to 38° | 4° to 20°, either hemisphere |
| Born at longitude | 12 places round each hemisphere with a random offset, moved on 2.4 rad each generation | 6 sectors round each hemisphere, with a random offset | Moistest of 6 random places |
| Moves | east 11 m/s, poleward 1.5 m/s | east 4 m/s | west 6 m/s, poleward 0.5 m/s |
| Radius, planet radii | 0.10 to 0.23, smaller for severe lows | 0.18 to 0.30 | 0.04 to 0.09 |

The speeds are constants. Over a life of 5.5 days a low travels about 5200 km east.

### 2. Life cycle

```
envelope = smoothstep(0, 0.25, age) · (1 − smoothstep(0.65, 1, age))
rank     = hash(seed, slot, generation)³             // lows: most modest, few severe
depth    = (17 + 23·rank) · envelope · contrast      // lows, hPa; contrast is 1 at 45° in the yearly mean
         = (17 to 29 for a storm, else 3) · envelope · fed    // tropical clusters
radius   = r0 · (1 − 0.35·rank) · (0.7 + 0.4·smoothstep(0, 0.7, age))    // lows
strength = depth / (12 + 0.45·depth)                 // of the cloud; highs: envelope
twist    = (0.4 + 0.5·smoothstep(0, 0.8, age)) · smoothstep(0, 0.15, age) · (1 − smoothstep(0.7, 1, age))
phase    = 2π·seconds_alive / (2.5·day) + 2π·size    // size: the random number behind r0
```

`fed` is the share of what a warm sea gives: it rises from 0 at a sea temperature of 25.5 °C to 1 at 28 °C and falls to 0 over land. About one cluster in eight becomes a storm. A system grows over the first quarter of its life and fades over the last third. With the planet radius of 6360 km (`src/bodies/home.ts`), lows are about 290 to 1600 km in radius and clusters about 250 to 570 km. When one disappears its strength is already zero, so the next can start somewhere else with no visible jump.

![Storm systems over cloud cover](../images/map-storm-systems.webp)

**The systems** at the maps' time, over cloud cover. A circle is one radius and a thicker line is a stronger system. Yellow L is a low, blue H a high and red T a tropical cluster. Lows lie in the cloudy belts of the middle latitudes. Highs lie nearer the equator, under mostly clear sky.

The cloud effect reaches 2.6 radii. The large comma and S shapes of cloud at the lows are their arms and fronts. Not all cloud belongs to a system: much of it is the background pattern.

### 3. How a system shapes the weather map

The weather map is a cube map of 512×512 texels per face holding cloud cover, cloud type, cirrus and cloud base (`src/weather/map.wgsl`). For each texel the shader sums the influence of the systems within 2.6 radii. With `a` the distance in radii, `h` the hemisphere (+1 north, −1 south) and `θ` the angle around the centre:

```
fall   = max(exp(−0.7·a²) − 0.0088, 0)          // exactly 0 at a = 2.6
spiral = cos(2θ + h·6·sqrt(a + 0.05) − h·phase)  // two arms
```

A tropical cluster is a compact round mass of towers:

```
arms   += strength · fall · (0.6 + 0.3·spiral)
towers += strength · fall
cirrus += strength · fall · 0.35
```

A high's sinking air clears the sky out to twice its radius:

```
calm    = strength · (1 − smoothstep(0.2, 2, a))
arms   −= 0.75 · calm
cirrus −= 0.3 · calm
```

A low has stronger arms and a cold front. A low deeper than middling (`strength` above 1) spreads wider more than it thickens, and the gaps between its arms fill: `depth = max(strength, 1)`, `thick = strength − 0.75·(depth − 1)`, and `fall` uses `0.7 / depth` in place of 0.7. With `(x, y)` the east and north offset from the centre in radii:

```
trail  = −h·y                                    // distance toward the equator
off    = (x − 0.35 + 0.3·trail²) / (0.16 + 0.05·|trail|)
front  = strength · exp(−off²) · smoothstep(0.1, 0.6, trail) · (1 − smoothstep(1.4, 2.3, trail))

arms   += thick · fall · mix(0.8, 1.3·spiral/depth² + 0.2 + 4·(depth − 1), smoothstep(0.05, 0.45, a)) + 0.55·front
towers += 0.35 · front
cirrus += thick · sqrt(fall) · 0.15
```

Each system also rotates the point at which the background pattern is read, about the system's centre, by `−h·twist·fall` radians. The background cloud is wound into the storm, anticlockwise for northern lows and clockwise for southern ones.

The sum enters one number, `level`, together with the background pattern and the wanted cloudiness of the place:

```
want  = 0.27 + 0.3·tropics − 0.12·subtropics + 0.24·midlatitudes + 0.06·polar + 0.45·(moisture − 0.5)
level = background + 0.42·arms + 0.62·(want − 0.5) − 0.008
core  = smoothstep(−0.02, 0.22, level)
```

The latitude terms are bell curves: `tropics` centred on 5° N, `subtropics` on 23°, `midlatitudes` on 50° and `polar` on 85°, in both hemispheres except the first. `core` then gives cover, and away from the tropics all but its densest parts are broken into cells about 100 km across. The 0.008 offsets the cloud the systems add on average.

![Cloud cover](../images/map-cloud-cover.webp)

**Cloud cover**, from dark (0) to white (1). Only white areas, above 0.72, can rain, so the rain map is a subset of this one, and a smaller one.

![Cloud type](../images/map-cloud-type.webp)

**Cloud type**: blue is a flat sheet (0), yellow-green cumulus (0.45), red a tower (1); it fades to black where there is no cloud. Towers gather in the belt just north of the equator, with smaller spots in the middle latitudes. Away from the tropics thick cloud is mostly blue sheet. The rule is:

```
type   = 0.45 − 0.35·smoothstep(0.3, 0.8, core)·(1 − tropics) + 0.25·noise
towers = smoothstep(0.55, 0.95, core) · smoothstep(0, 0.35, noise2) · (tropics + 0.45·midlatitudes)
         + core · system_towers · smoothstep(−0.2, 0.25, noise2)
type   = mix(type, 1, clamp(1.5·towers, 0, 1))
```

The humidity, stability and temperature controls then adjust cover and type; see [weather](../reference/weather.md#the-weather-map).

### 4. What the ground climate contributes

![Day-mean temperature](../images/map-temperature.webp)

**Temperature** of the climate at the ground or sea, from −30 °C (violet) to 40 °C (red). It is the yearly mean. With the [season](../reference/weather.md#season) added, it decides what falls as snow and how fast the ground dries:

```
temperature = climate + season − 0.0065·height + temperature setting
snow share  = 1 − smoothstep(0.5, 2, temperature)     // all snow ≤ 0.5 °C, sleet, all rain ≥ 2 °C
```

![Surface moisture](../images/map-moisture.webp)

**Moisture**, from brown (0, dry) to blue (1, wet). It is fixed too. It raises or lowers the wanted cloudiness, picks birthplaces for tropical clusters, and sets how high the cloud base stands over land (125 m for each degree between temperature and dew point). The weather map reads it at 64 texels per face, far coarser than this image.

### 5. Sheets, showers and the rate

`precip_supply` in `src/precipitation/precipitation.wgsl` turns a weather map sample into the most that can fall. Cover of 0.72 or less gives nothing.

```
deep    = smoothstep(0.62, 0.95, type)
sheet   = smoothstep(0.72, 1, cover)
wide    = noise at 150 km
steady  = (0.2·smoothstep(0.72, 0.8, cover) + 2.6·sheet²) · (1 − deep) · smoothstep(0.46, 0.66, wide + 0.12·sheet)
showers = 30 · deep · smoothstep(0.72, 0.97, cover)
```

So a sheet gives at most 2.8 mm/h, and only in parts some hundred kilometres across. The thicker the sheet, the larger these parts. The thickest sheets lie around lows and in the belt at the equator, where air rises, so most of the rain falls there and the dry belts near 25° stay dry. Towers give up to 30 mm/h. `precip_local` then breaks both into areas a few kilometres wide:

```
n     = 0.65·noise(11 km) + 0.35·noise(3.7 km)
local = steady · smoothstep(0.25, 0.55, n) + showers · smoothstep(0.52, 0.85, n)^1.5
```

The thresholds are what make the two feel different. Steady rain fills most of its area evenly. Showers need high noise values, so they are separate cells with dry gaps, peaked in the middle. The noise is offset by `drift / 2400`, so showers form and dissolve in tens of minutes.

Where an average over tens of kilometres is wanted (ground history, lightning), `precip_mean` uses `0.75·steady + 0.16·showers` and skips the noise. Over the 24 sample times that average gives 0.124 mm/h after evaporation, against 0.116 mm/h for the local formula.

### 6. Evaporation and virga

The cloud base is `1200 + 4800·a` metres above the sea, `a` being the map's fourth channel. Below it rain evaporates, more the longer it falls:

```
fall  = max(base − height, 0) / 1000            // km below the base
reach = max(rate − 0.16·fall²·√rate, 0) · (1 − smoothstep(base, base + 1000, height))
```

| Fall below base | Rates that never arrive |
|---|---|
| 1.2 km (over sea) | under 0.05 mm/h |
| 3.2 km (highest base over flat land) | under 2.7 mm/h |

Rain that evaporates before landing is virga. Over dry ground the base is high, so light rain stops in the air. The second factor removes rain above the base over 1 km.

### 7. Lightning

```
flashes per minute within 10 km = 8 · smoothstep(0.85, 0.99, type) · smoothstep(2, 5, mean rate)
```

Only tall towers with heavy rain flash. See [lightning](../reference/lightning.md).

### 8. Wet ground and lying snow

The ground stores nothing. Instead the engine assumes weather is carried by the wind, so what fell on a place some hours ago is what falls now that far downwind. For each texel of a 256×256 per face cube map (about 40 km), `history` in `src/precipitation/passes.wgsl` follows the smooth 10 m wind from the place and reads today's weather map at up to 10 points:

| Points | Ages | Used for |
|---|---|---|
| 6 | 0.4 to 10.5 h, standing for 12 h | Wetness and the last day's water |
| 1 | 18 h, standing for 12 h | The last day's water |
| 3 | 36, 60, 84 h, 24 h each | Older water, for snow |

The last four are read only where the texel would be below 3 °C at 2000 m above its mean height.

```
drying = clamp(5·exp((10 − T) / 20) · (9 / gap), 1, 14)    // hours; gap = dew-point gap, °C
soaked = Σ rain·span·exp(−ago / drying)                     // the 6 recent points
wet    = (1 − exp(−soaked)) · (1 − snow share)

recent, older = max(fallen·snow share − 4·max(T, 0)·(0.5, 2.5), 0)
snow depth cm = recent + 0.7·older
```

Snow melts 4 mm of water a day for each degree above freezing, and 1 mm of water counts as 1 cm of snow. Surfaces read these two values and darken, gloss, puddle or whiten themselves; see [rain and snow](../reference/rain-and-snow.md#wet-ground-puddles-and-snow).

## Drawing the rain

### Curtains

Far rain is ray-marched in the cloud pass (`marchRain` in `src/clouds/render/march.wgsl`). The ray is clipped to the air below 1800 m, starting 300 m away and reaching 60 km further; nothing is marched with the camera above 30 km.

- 12 steps, short near the camera and long far away. It stops once less than 1 % of the light gets through.
- At each step the weather map is read upwind by `slant · (1200 m − altitude)`, so the shaft hangs from the cloud at an angle. `slant` is the wind speed divided by the fall speed: 7 m/s for rain, 1.2 m/s for snow (`src/fall/index.ts`).
- Cover is tested before any noise is computed, because noise is the expensive part.
- Where steps are shorter than 1500 m, the rate is multiplied by 600 m noise to form shafts, at full strength below 400 m.
- Extinction is `0.0001 · rate^0.6` per metre, up to four times that for snow. Light is the sun through the cloud, scattered forward, plus skylight reduced by the cloud deck.

The rate is evaluated at each point's own altitude, so the evaporation formula applies along the ray and virga shafts end in mid-air. Because the march stops at 1800 m, the part of a shaft above that is not drawn.

Rain is marched before the clouds when the camera is below 1800 m and after them when above, which keeps the two composited in the right order.

### Drops, flakes and splashes

Near the camera, `src/fall/` draws instanced quads over the lit scene. No particle state is stored.

- Each instance's position comes from a hash of its index, shifted by an offset that accumulates wind and fall speed, and wrapped in a box of 36 m or 12 m around the camera. The smaller box holds half of them so that there are enough close by.
- Fall speeds are 4.5 to 8.6 m/s for rain and 0.7 to 1.35 m/s for snow. Flakes also swirl by 0.25 m.
- The count is `24 000 · min(1, rate·(1 + 3·snow) / 30)^0.6`, so light rain still shows. The drawn rate follows the real one over 1.2 s.
- A drop is a streak as long as its movement relative to the camera in 1/60 s. It is at least about a pixel wide, with opacity lowered to match, which avoids flicker.
- A 512×512 depth map of tree crowns, seen from where the rain comes from, removes what a tree would catch. About 8 % drips through. It is redrawn every 4 frames or after 1 m.
- Splashes (at most 1500) appear above 2.5 mm/h within 15 m of the ground. They read the scene depth in the fragment shader only, so vertex work does not wait for the scene.

The particles take their rate from a probe at the camera, a few frames late, and their snow share from the air temperature there, including the daily swing. The ground history uses the day's mean, so snow does not melt and return every day.

## Performance choices

| Choice | Effect |
|---|---|
| Systems are closed-form | No state to save or catch up; the wind and the sea can ask for any time |
| Systems uploaded as eight 16-bit values each | 960 bytes for all 60 |
| Map texels skip systems beyond 2.6 radii | Most of the 60 cost one distance test |
| Map painted in bands of 512×128, at most 3 a frame for passing time, 4 after a change | Bounded GPU cost; a new sweep starts after 100 s of drift |
| Rain rate computed when read, not stored | Kilometre-wide showers without a kilometre-wide map |
| Ground history: one 256×16 band a frame, renewed after 600 s of drift | Wetness for the whole planet at small cost |

## Limits and what is faked

- There is no water budget. Rain removes nothing from a cloud, and storms do not interact. Their birth, path and death are fixed by the formulas; heat sets only their depth.
- Systems move at constant speeds by kind, not by the wind where they are, and fronts carry no cold air and no sudden change of wind.
- Tropical storms have no core or eye.
- The ground history applies today's map and wind to the past, so ground can become wet or dry without matching what you saw fall.
- Shower cells are noise laid over the map. They do not correspond to individual clouds that you see.
- Curtains far away use the camera's snow share and wind slant.
- Snow adds no depth to the terrain and does not drift; there is no runoff.
- The global mean rain is near Earth's because the rule for steady rain was tuned to it. Nothing holds it there: other weather settings give other amounts.

Reference: [rain and snow](../reference/rain-and-snow.md), [weather](../reference/weather.md). For the wider picture, see [How the weather fits together](how-the-weather-fits-together.md).
