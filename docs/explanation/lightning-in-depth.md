# Lightning in depth

How Terra decides where and when lightning flashes, and how one flash is drawn. Settings and interfaces are in the [lightning reference](../reference/lightning.md).

## What you see

![World map of the lightning rate: small pale patches, mostly in a band near the equator](../images/map-lightning.webp)

The colour is the flash rate in flashes a minute within 10 km, on a scale that is not linear. Plain ground or sea means no lightning. The map shows one moment (weather time 324 600 s) of a fresh world with weather seed 0 and default controls. It is equirectangular, with longitude -180 at the left edge and north at the top.

Most patches lie near the equator, the largest cluster close to the middle of the map. A few small ones lie at higher latitudes.

Two other maps of the same moment explain the pattern. Lightning needs towers in the cloud type map (red):

![World map of cloud type: red towers mostly inside the equatorial cloud band](../images/map-cloud-type.webp)

It also needs heavy rain:

![World map of rain rate: rain at middle latitudes as well as near the equator](../images/map-rain-rate.webp)

The rain map covers far more of the middle latitudes than the lightning map does, because most of that rain does not fall from towers. The rain map shows the rain reaching the ground, with the detail of single showers. Lightning uses a smoothed rain value, described below.

## The model

### 1. The inputs

The weather map (`src/weather/map.wgsl`) stores a cloud cover and a cloud type for every place. Type 0 is a flat sheet, 0.45 is cumulus and 1 is a tower. Towers are painted where the cloud is dense and a noise field allows it, more in the tropics than at latitudes around 50°, and inside storm systems. Unstable air and warmth raise the type.

Rain supply follows from cover and type (`precip_supply` and `precip_mean` in `src/precipitation/precipitation.wgsl`):

```
deep    = smoothstep(0.62, 0.95, type)
sheet   = smoothstep(0.72, 1.0, cover)
steady  = (0.2 * smoothstep(0.72, 0.8, cover) + 2.6 * sheet^2)
          * (1 - deep) * smoothstep(0.46, 0.66, wide_noise + 0.12 * sheet)
showers = 30 * deep * smoothstep(0.72, 0.97, cover)
mean    = 0.75 * steady + 0.16 * showers          (mm/h; zero if cover <= 0.72)
```

`mean` is the rain averaged over a few tens of kilometres, with single showers averaged out.

### 2. The flash rate

```
rate = 8 * smoothstep(0.85, 0.99, type) * smoothstep(2, 5, mean)
       (flashes a minute within a circle of 10 km radius)
```

This is `precip_lightning`. A full tower has `deep = 1`, so `mean` can reach 0.16 × 30 = 4.8 mm/h, and the rate can reach about 7.9.

There is no term for temperature, land or sea, or latitude. These act only through the cloud type and cover.

### 3. Turning a rate into flashes

The planet is divided into lightning cells, 512 across each face of the cube sphere. With a radius of 6360 km (`src/bodies/home.ts`), a cell at the centre of a face is about 25 km wide, and cells shrink towards the corners. The rate is sampled at the cell's centre and scaled from the 10 km circle to the cell's area (`Precipitation.flashes` in `src/precipitation/index.ts`):

```
u, v   = cell centre on its face, -1 to 1
area   = (R * 2 / 512)^2 / (1 + u^2 + v^2)^1.5
chance = min(1, rate / 60 * area / (pi * 10000^2))     (per cell per weather second)
```

At the centre of a face and the highest rate, `chance` is about 0.26.

### 4. Hashed timing

No random state is stored. For each cell and each whole second of weather time, an integer hash gives eight numbers from 0 to 1:

```
r(k) = hash(face * 8 + k, x, y, second, weather_seed + planet_seed)    k = 0..7
```

| Number | Decides |
|---|---|
| r0 | a flash happens if r0 < chance |
| r1 | time: second + r1 |
| r2, r3 | place inside the cell |
| r4 | height: 2500 + 4500 * r4 metres above sea level |
| r5 | strength: 0.3 + 0.7 * r5^2, so most flashes are weak |
| r6 | strikes the ground or sea if r6 < 1/3 |
| r7 | 32-bit seed for the flicker and bolt shape |

A cell therefore flashes at most once a second. Given the same cells and rates, any time range lists the same flashes, however often and in whatever steps it is asked. Cells are fixed in wind coordinates, and each flash is turned by the drift of the winds (15 m/s divided by the radius, `windAngle`), so lightning travels with the cloud.

### 5. Choosing what to show

`Lightning.update` (`src/lightning/index.ts`) collects the flashes that fell due since the last frame, at most the last 30 weather seconds after a clock jump.

- Flashes farther than the larger of 45 km and 10 times the altitude are dropped.
- Up to four flashes run at once, the nearest first. One that finds no room is dropped.
- A flash has 2 or 3 pulses. When the clock runs more than 30 times real time, it has one pulse at 0.3 strength.
- With a fast clock, or if the system asks for reduced motion, only one flash runs at a time, and one that would make more than three light peaks in one second is left out.

Which flashes exist depends on weather time. Flicker runs in real time.

```
envelope   = sum over started pulses of share * exp(-(age - start) / 0.05 s)
brightness = min(1, envelope) * strength * dim
```

The first pulse has share 1, later ones 0.4 to 1. The flash ends 0.15 s after its last pulse starts.

## Bolt geometry

![A distant ground strike at night in rain, with a lit layer of cloud above it](../images/lightning-bolt.webp)

Only ground strikes get a bolt. It is built once, on the CPU, when the flash starts, from a small seeded generator (mulberry32).

1. The foot is straight below the flash, on the ground or sea.
2. The top is 1600 m above sea level, or 200 m above the ground if that is higher, moved up to 350 m east or west and north or south.
3. The main channel is made by midpoint displacement: the line from top to foot is halved 5 times. Each new midpoint moves at random by up to 0.22 of the segment's length horizontally, and 0.4 of that vertically.
4. Five branches start in the upper 70 % of the main channel. Each has a length `L` of 0.25 to 0.6 of its start's height, runs `0.7 L` sideways in a random direction and `0.7 L` down, and is halved 3 times.

```
segments = 2^5 + 5 * 2^3 = 72
```

The main channel has a radius of 6 m. Branches have 2 m and a quarter of the light.

`src/lightning/bolt.wgsl` draws all 72 segments in one instanced draw. Each segment is a quad facing the camera, with a core at least 0.6 pixels in half width and a faint glow around it. The result is added to the HDR image before bloom, tested against scene depth and dimmed by nearer cloud. The core brightness is:

```
light = 40 * brightness * exp(-distance / 45000 - min(distance, 5000) * rain_here / 50000)
```

`distance` is in metres and `rain_here` is the rain at the camera in mm/h.

## Light on clouds and ground

![A flash seen from high above as a soft glow inside a cloud](../images/lightning-orbit.webp)

Each running flash is a point light, placed at the flash's height (2500 to 7000 m), with colour (0.75, 0.82, 1.0). The sky uniforms hold the positions and brightnesses of four, and every lit shader adds them up in one step. `b` is the brightness and distances are in metres.

| Receiver | Formula | Source |
|---|---|---|
| Surfaces | `E = 2.5 b / (1 + d^2 / 1.6e7)`; direct term `albedo / pi * 0.6 E * max(dot(n, to_flash), 0)` | `sky_flashLight`, `shade_surface` path in `src/sky/lighting.wgsl` |
| The drawn scene, from a ground strike's bolt | `6 b / (1 + d^2 / 1.6e7) * max(dot(n, to_bolt), 0)`, times the shadows of trees and hills; its `b` in the other rows for surfaces and water is then 0.4 of the flash's | `src/lightning/strike.wgsl` |
| Surfaces and falling rain, all round | `E * (0.3 + 0.3 * max(dot(to_flash, up), 0))` added to diffuse light | `sky_lightShaded` |
| Water | `0.06 E` added to the reflection | `src/sky/lighting.wgsl` |
| Cloud samples | `1.6 b / (1 + r^2 / 2e6) * exp(-r * (1/5000 + 0.05 * extinction))` | `flashGlow` in `src/clouds/render/march.wgsl` |

The cloud formula uses the extinction of the sample being lit, not the cloud between the flash and the sample. That avoids a second ray march toward the flash and still makes dense cloud glow over a shorter distance than thin cloud.

The cloud renderer normally averages many frames, which would leave a flash visible after it ends. While a flash is lit and for six frames after, new samples replace at least 85 to 90 % of the history (`src/clouds/render/resolve.wgsl`).

## Thunder

No sound is played. `Lightning.heard(from, to, at)` returns the flashes between two weather times with their distance to `at` and the delay:

```
delay = distance / 343 m/s
```

A simulator can use it to play its own audio. It lists all flashes in the cells currently considered, including those the picture skips.

## Performance

| Work | Where | How it is kept small |
|---|---|---|
| Flash rates | GPU compute probe | The same pass that reads rain and wetness at the camera. Results are read back asynchronously, a few frames late |
| Cells below 50 km altitude | CPU | 7 × 7 around the camera, about 75 km each way at a face centre |
| Cells from 50 to 4000 km | CPU | Up to 49: the 24 that flashed most last time, the rest spread over what is in view, so storms are found within a second or two |
| Above 4000 km | none | No cells |
| Timing | CPU | Integer hash per cell and second; no list of storms |
| Bolt | CPU once, then GPU | 72 segments, one draw, only while a ground strike is lit |

The GPU cost has not been measured. The **Thunderstorm** entry in the places menu does a separate search: 60 000 points over the planet, then every 2 km around the best one.

## How often Terra flashes, compared with Earth

Averaged over 24 moments of a year, the rate integrates to **400 flashes a second** over the whole planet, 141 of them over land (`docs/images/map-stats.json`). Earth has about **45 a second**. Terra flashes about 9 times as often.

The stats explain how this comes about. Only 0.30 % of the planet has any flashing at a given moment, about 1.5 million km². Over that area the average rate is about 5 flashes a minute within 10 km, close to the maximum of 8.

- **The rate is that of a vigorous storm, applied to every point of an area.** A few flashes a minute is reasonable for one thunderstorm. The formula gives that to every 10 km circle of a tower region, and in the map these regions can be hundreds of kilometres across. Real regions of that size hold separate storms with calm gaps between them.
- **The gaps between showers are ignored.** The rate reads `mean`, the smoothed rain, not the local rain with its showers a few kilometres wide. Places between showers flash as much as places inside them.
- **The thresholds saturate.** Cloud of type 0.99 or higher with cover near 1 gets practically the full rate. There is no stage of a storm with a weak rate other than the edges of the two `smoothstep` ramps.
- **Land and sea are treated alike.** On Earth most lightning is over land. Here 35 % is over land, close to the 38.5 % of the surface that is land.

With the same weather, a peak of about 0.9 instead of 8 would give Earth's global total. The engine has not been changed. Storms on screen are as busy as this rate says, except in reduced motion.

## What is faked

- There is no charge or electric field. The rate is a function of cloud type and smoothed rain.
- The bolt starts at a fixed 1600 m, whatever the height of the cloud base, and is not connected to the point that lights the cloud, which is higher.
- Only a ground strike casts shadows, one at a time, as if all its light came from the middle of the bolt.
- Flashes within cloud have no channel, only the glow.
- The flash list uses the rates read for the current weather, also for times a little in the past.
- A normal and a fast clock can give the same strike different bolt shapes, because the flicker and the shape use one generator and a fast flash draws fewer numbers for its flicker.
- Thunder is a delay value only.

## Reference

[Lightning](../reference/lightning.md): behaviour, interfaces and constants.
