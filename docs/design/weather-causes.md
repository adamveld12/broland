# Weather from causes: design

Status: built in the order of [the build plan](weather-causes-plan.md). "Today" on this page means the engine without these causes.

Today the wind belts and the strength of every storm are fixed numbers. This change gives them causes: the sun heats the planet unevenly, heat sets the pressure, and pressure drives the wind.

## What you will notice

- Calm days and gales at the same place, over days. Today the sea at the start stays at 0.2 to 0.3 m for ten days.
- Most lows are modest and a few are severe. Today every low turns at the same 7.5 m/s.
- Highs: calm centres, clear sky and a flat sea, with steady wind around their edges.
- Seasons: stronger lows in winter, belts that move with the sun, and land that draws air in during summer and sends it out in winter.
- Tropical storms over warm sea only.
- The pressure at the camera, on the readout.

## The layers

Each layer reads only the ones below it.

| Layer | Made from | Gives |
|---|---|---|
| 1. Foundations | | Sun and season, spin, land and sea, air |
| 2. Heat | Sun, land and sea | Air and sea temperature, contrast between the poles and the equator |
| 3. Pressure | Heat, spin | Belts, summer and winter pressure over land, lows, highs, tropical storms |
| 4. Wind | Slope of the pressure, spin, friction | Wind at any place, height and time |
| 5. Sky | Pressure, wind, moisture | Clouds, rain, snow, fog |
| 6. Effects | Wind over time | Waves, plants, sailing, flying |

## Decisions

| Topic | Decision |
|---|---|
| Method | Formulas of place, time and seed, as now. Not a fluid simulation |
| Why | The clock can jump, a seed gives the same weather again, and the sea and rain can ask for past wind |
| Direction | One way, from the bottom up. Real feedbacks are put inside the layer they change |
| Storms | Placed by the seed. Their strength comes from the heat where they are |
| Paint | Painted land and climate do not move the pressure, so editing a world does not change its weather |
| Saved worlds | They load. The same seed gives different weather than before |

## Heat

The climate stays the yearly mean, and biomes keep following it. Heat adds the season:

- Land swings widely and lags the sun by about 25 days. Sea swings little and lags by about 55.
- Sea temperature has its own profile by latitude, near 28 °C at the equator and 4 °C at 60°.
- The temperature shown, snow and ice follow the season too. Winters get snow where there was none.
- The contrast, in degrees for each degree of latitude, says how much energy lows have.

## Pressure

Pressure at sea level is a sum:

```
pressure = 1013 + belts(latitude, season) + sum of centres(place, time)
```

**Belts:** a trough near the equator, highs near 30°, a trough near 65° and a weak high at the poles. They move north and south with the season.

**Centres** are smooth round dips and bumps, all of one shape:

| Kind | How many | Where | Strength from |
|---|---|---|---|
| Lows | 24 | Born at 36° to 56°, move east and poleward | Seed, and the contrast of heat |
| Highs | 12 | Near 30°, move slowly east | Seed |
| Tropical clusters | 12 | Born at 4° to 20°, move west | Sea temperature. About one in eight becomes a storm |
| Land centres | 12 | Fixed on the large land and sea areas | Land warmer or colder than the sea at its latitude |

The shape is `(1 - q²)⁶`, with `q` the distance over the reach. It is exactly 0 at the edge, needs no `exp`, and its slope is a formula, so the wind needs no neighbouring samples.

## Wind

Three forces balance: the push of the pressure, the turning by the planet's spin, and friction.

```
G    = slope of the pressure / air density
f    = turning by spin at this latitude + turning rate around the centres near by
r    = friction, more over land, less with height
wind = (f * (up x G) - r * G) / (f² + r²)
```

What follows without rules of its own:

- Air circles lows and highs, and leaks into lows and out of highs near the ground.
- At the equator `f` is 0 and air flows straight down the slope, so there is no division by 0.
- Trades and westerlies come out of the belts, and move with them.
- Wind is strong between a high and a low, and calm in the middle of either.
- The turning rate around a centre keeps deep lows from giving impossible winds. Without it, a 50 hPa low would blow at over 40 m/s aloft instead of about 29.

Higher up, the westerlies grow into the jet by the contrast of heat below them. The profile near the ground, gusts, lift and shelter stay as they are.

## Sky and sea

- Deep lows have thicker cloud and more rain. Highs clear the sky.
- Waves grow only as far upwind as the storm's own wind reaches. Today they count all open water up to 1000 km, which would make 16 m seas under the new storms.
- Swell, fog, plants, sailing and flying need no change: they read the wind.

## Targets

Real values, and what the engine gives today. The new wind is measured against the last column, over the sea at 10 m without gusts.

| | Real | Today | Aim | Built |
|---|---|---|---|---|
| Trades, 10° to 20° | [About 8 m/s](https://www.mdpi.com/2072-4292/12/18/2920) | 6.6 | 6.5 to 8.5 | 7.5 |
| Westerlies, 40° to 60° | [8 to 13 m/s](https://www.mdpi.com/2072-4292/10/1/100) | 10.6 to 12.2 | 8.5 to 12 | 7.8 to 8.9 |
| Time under 3 m/s, 0° to 10° | Often: the doldrums | 1 % | 10 to 30 % | 28 % |
| Slowest 5 % at 40° to 50° | | 9.3 m/s | Under 4 | 4.1 m/s |
| Peak wind of a mature low, middle | | 18 m/s | 14 to 18 | 17 |
| Peak wind of a mature low, top 5 % | [27 to 30 m/s](https://iopscience.iop.org/article/10.1088/1748-9326/ad3b24) for explosive lows | 24 | 25 to 32 | 27 |
| Pressure in the deepest lows | [About 967 hPa](https://www.iapjournals.ac.cn/aas/cn/article/pdf/preview/10.1007/s00376-019-9106-x.pdf) | | 945 to 975 | Deepest 1 %: 941 hPa; lowest of a year: 916 |
| Tropical storms a year, over 17 m/s | [86](https://www.aoml.noaa.gov/hrd/tcfaq/E10.html?print=yes) | 0 | 50 to 120 | About 70 |
| Waves in a gale, 17 to 21 m/s | [About 5.5 m](https://weather.metoffice.gov.uk/guides/coast-and-sea/beaufort-scale) | 9 | 4.5 to 7.5 | 6.0 m |

## Left for later

- **Hurricanes.** They need a core tens of kilometres wide, an eye in the clouds and their own testing.
- Sea breezes, valley winds, and fronts with a sudden change of wind.
- Swell from tropical storms, and from more than four days back.
- Wind on rivers and lakes.
- Mars keeps its own weather.

## Risks

| Risk | Answer |
|---|---|
| Weather looks regular, with round storms in rows | Size, strength, path and life all vary by seed, and centres overlap |
| More centres cost GPU time | 60 instead of 32, but each is cheaper. Measured before the pull request |
| Clouds and wind disagree | Both read the same centres |
| CPU and GPU wind differ | Compared at thousands of points |
| Clouds need tuning again, as lows are no longer alike | Pictures before and after at fixed places |
| The start is no longer gentle | Seed 0 keeps the storms away on the first day, as now |
