# Mars

Mars is a world of bare ground under thin, dusty air: no sea, clouds, rain or plants. Its large features lie roughly where the real ones do, and the generator makes their shapes from `body.seed`. The data is in `src/bodies/mars.ts`, the ground in `src/planet/arid.ts` and `arid.wgsl`, the boulders in `src/rocks/`, and the wind and temperature in `src/weather/arid.ts`.

![A wide canyon with ragged walls and side canyons, seen from high above under a thin rim of air.](../images/mars-canyon.webp)
*Valles Marineris from 160 km up.*

To start there, add `?at=Mars` to the engine's address. To get there from Terra, choose Mars in the [travel list](interface.md#travel): the flight takes about 25 seconds and goes round the sun if that is in the way. The [Go to](interface.md#go-to) menu then has places on Mars. Its moons are [Phobos and Deimos](phobos-and-deimos.md).

## What it does

| Feature | Size | Where |
| --- | --- | --- |
| Valles Marineris | about 4,000 km long, floor near −4.7 km, rim near 2.4 km | Just south of the equator, with side canyons and landslides. It ends in broken ground that runs out to the north |
| Olympus Mons | 21 km high, 620 km wide, with a cliff of up to 8 km round its foot | 18.7° N, 226° E, with a caldera at the top |
| Five more shield volcanoes | 190 to 620 km radius | Ascraeus, Pavonis and Arsia on Tharsis, Alba north of it, Elysium in the east |
| Lowlands and highlands | about 6 km apart in height | Smooth plains in the north, craters in the south |
| Basins | 480 to 1,150 km radius | Hellas, Argyre and Isidis |
| Ice caps | 540 km radius in the north; 215 km of ice on a wider dome in the south | White, with dust at the edges and in the spiral troughs. Chasma Boreale cuts into the northern one, with walls up to 2 km high |
| Dunes | up to 42 m high, with smaller ones and ripples on them | A belt round the northern cap, and six fields |
| Boulders | up to 12 % of a cell of 1 to 35 m | In fields on open ground. None on ice or sand |

![A white cap cut by dark spiral troughs and a wide brown valley.](../images/mars-cap.webp)
*The northern cap from 200 km up.*

## How it works

**Ground.** `Arid` and [the Moon's ground](airless-worlds.md) are both a `Land` (`src/planet/bare.ts`), which has the noise, craters and stones that they share. `Arid` adds the large features from `body.arid`. The two sides are written twice: the GPU's height is within 5 mm of the CPU's on average and 9 cm at most.

**Boulders.** Each stone is a low mound in the ground itself, so walkers and simulators feel it. `Rocks` draws a boulder over it, one of 12 shapes, out to 26 cells of its size. They throw shadows but do not stop a walker.

**Air.** The `mars` preset with other amounts of gas and dust. As there is no sea, the air starts at the lowest ground, 9.8 km below height 0. Sunlight falls off with the distance to the sun, and the exposure makes up for most of that. Dust throws blue light further forward than red, so the sky around a setting sun is blue and turns grey, then brown, away from it. The exposure falls by up to 3.5 e-folds when the camera faces it, so the ground is then dark.

![A small sun in a pale blue glow over dark stony ground, with a brown sky around it.](../images/mars-sunset.webp)
*Sunset, with the exposure set by the sky around the sun.*

**Wind and temperature** are functions of the place, height, clock and sun, with nothing stored. The day swings by 36 K either way near the ground. By day the air climbs slopes, by night it runs down them.

## For simulators

| Reading | On Mars |
| --- | --- |
| `sim.gravity` | 3.7 m/s² |
| `pressure`, `airDensity` | 610 Pa and about 0.015 kg/m³ at height 0 |
| `temperature`, `wind` | Those above |
| `surface.kind` | `"dirt"`, `"sand"` on dunes, `"snow"` on the caps, `"rock"` where it is steep |
| `water`, `rain` | None |

See the [simulator API](simulator-api.md).

## Change it

Everything that is Mars's own is in `MARS.arid`: heights, places, sizes, colours, air and climate. A canyon is a list of points with half its width and the height of its floor. What you change there shows in the ground, its ball and the simulators.

## Cost

Measured at 1920 × 1080: 1.3 to 3 ms of GPU time on the ground, about 0.5 ms from orbit, and 550 MiB of GPU memory. Between Terra and Mars, while both are loaded, it was 1,861 MiB.

## Limits

- No dust storms, dust devils, ice clouds or frost.
- The world editor and saved worlds are for Terra only.
- The southern cap is in the dark when the clock starts, in northern spring. The menu's **South cap** sets the clock to its midsummer, at 42,523,225 s, and the two places on the northern cap set it back to 0.
- The haze is the same everywhere, so a canyon's far wall is often hidden.
