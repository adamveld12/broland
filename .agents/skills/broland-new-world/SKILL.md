---
name: broland-new-world
description: "Add a planet or moon to BROLAND, from its data to its ground, sky, places, checks and docs. Use when asked for a new world, a new moon, Mercury, Venus, or a change to what kind of world a body is."
---

# Add a world

Read `docs/design/solar-system.md`, then the page of the nearest world: `docs/reference/airless-worlds.md`, `mars.md` or `phobos-and-deimos.md`.

## 1. Decide first

| Kind | Model | What makes it that kind | Extra work |
|---|---|---|---|
| Bare | Luna | `airHeight: 0`, `sea: false` | A shape of its own, or it gets Luna's |
| Bare with air | Mars | `arid` set, `airHeight` above 0 | Large features, air, climate |
| Not round | Phobos, Deimos | `axes` and `moonlet` set | Little, while it has no air |
| Living | Terra | `sea: true` | Much: see section 4 |
| No ground (gas giant, rings) | none | The engine cannot do this yet: every body has a ground | New work, ask first |

`makeGlobe` in `src/globe.ts` chooses on `body.sea` alone: `makeLiving` or `makeBare`. Sea and life come together. A bare world with air but no `arid` has no weather and gets Terra's ground colour from `groundWgsl` in `src/sky/index.ts`.

Ask the user: the name; the kind; real orbit, size and mass or invented ones (with sources); which large features are real; air colour and thickness; places they want to see; anything that moves or falls from the sky (new code).

## 2. Steps, in order

1. **The body** (data). A `Body` (`src/bodies/body.ts`) in its own file, as `MARS` in `mars.ts` or `PHOBOS` in `mars-moons.ts`. Gravity follows from `mass` and `radius` (`gravityOf`). All ground must lie between `minHeight` and `maxHeight`. Done: it type-checks.
2. **The orbit** (data). Add it to `HOME.bodies` in `src/bodies/home.ts`, after its parent. A moon over its planet's equator needs the sum that `MARS_EQUATOR` does. A `day` within 1 % of its month locks one side to the parent (`lockedPeriod` in `system.ts`). Done: it is in the travel list and `?at=<Name>` starts, with some ground.
3. **The ground.** `landOf` in `src/planet/lands.ts` gives `Arid` for `arid`, `Moonlet` for `moonlet`, else `Airless`.
   - Data only: another Mars-like world (fill `AridLand`, `src/planet/arid.ts`) or small moon (`MoonletLand`, `src/planet/moonlet.ts`). Empty feature lists have not been tried.
   - Code: anything else. `Airless` hard-codes Luna's basins (`makeBasins`), rays (`makeYoung`) and `MARE_SHARE`. Write a `Land` subclass (`src/planet/bare.ts`): `own`, `start`, `tint`, `kept`, `writeOwn`, and `crowd`, `depth`, `mound`, `hold` if they differ. Its WGSL gives `land_Own`, `land_start`, `land_kept`, `land_colour`, `land_face`. Add the data field to `Body` and the case to `landOf`.
   - Done: walked, drawn and seen from afar agree (section 3).
4. **Air and weather** (data, if `arid`). `AridLand.air` (an `AirSettings`, from `PRESETS` in `src/sky/air.ts`), `.climate` (`AridClimate`, `src/weather/arid.ts`), `.ground`, `.haze`, `.colours`. `makeBare` then makes `AridWeather`, `TreeShadows` and `Rocks`. Dust storms, ice clouds or cloud decks are new code.
5. **Its ball and its light** (code only for a new look). `Balls` (`src/bodies/balls.ts`) makes the map itself. Without `arid` or `moonlet` it keeps only grey, and `balls_mean` in `balls.wgsl` uses one brightness for such a ball. Its light on others is coloured by kind in `MainLight` (`src/sky/light.ts`).
6. **Places** (data). Add a list to `BARE_PLACES` in `src/shell/places.ts`, keyed by the exact name, else there is only Start. A `Spot` has `lat`, `lon`, `facing`, `time`. `makeLiving` always shows `TERRA_PLACES`: a second living world needs code.
7. **The start** (code, maybe). `src/main.ts` sets the clock to 6 h for Terra's moons, and picks what to face: Luna from a sea world, the parent from a non-round moon. `suitable` in `globe.ts` picks the start point. Done: `?at=<Name>` starts in daylight, on dry ground, looking at something.

Travel, orbit lines, markers, `sim.bodies` and `sim.gravity` follow from the data.

## 3. What must agree twice

| Pair | Where |
|---|---|
| Ground, CPU and GPU, formula for formula | `bare.ts`/`bare.wgsl` (`ground`/`bare_ground`), and `airless`, `arid` or `moonlet` `.ts`/`.wgsl` |
| Tile data | `writeOwn` and `own.words` (a multiple of 4) against `land_Own` |
| Shape and up | `levelHeight`, `upAt` in `src/bodies/shape.ts` against `body_level`, `body_up` from `bodyWgsl` |
| Collision and drawing | `BareField` uses `Land.ground`; `BareProducer` fills tiles from `bare_ground`. Stones are mounds in the ground; `Rocks` only draws over them |
| Ball and ground | `balls-bare.wgsl` calls `bare_ground`, but light and exposure are separate |
| Air | `airHeight` (m) and `AirSettings.height` (km); `climate.pressure` and `air.density`; `ground` and `haze` against the colours |

How it was compared: read a fine tile's height texture back with `copyTextureToBuffer` in a temporary test hook and compare each texel with `heightAt`. Luna: 5 mm on average, 5 cm at most; Mars: 5 mm and 9 cm. Small moons were not compared. Then stand: the eye is 1.8 m above the drawn ground. Compare ball and ground in pictures at several distances.

## 4. Tuned for Terra

A new air, sea or gravity may need these changed. Gravity in the sea's waves already follows `body_GRAVITY`.

| What | Where |
|---|---|
| Cloud heights 1,200 to 9,000 m | `CLOUDS` in `src/contracts.ts`; `CLOUD_BASE`, `CLOUD_TOP` in `src/clouds/render/common.wgsl`; `cloud_FLOOR`, `cloud_CIRRUS`, `cloud_CEILING` in `src/clouds/field/density.wgsl` |
| Climate and biomes | `climateAt` in `src/planet/biomes.ts` and `biomes.wgsl` |
| Sea pressure and gas without `arid` | `101_325 * density` and `GAS` in `src/sim/index.ts` |
| Scattering at density 1 | `GAS`, `DUST`, `OZONE`, `EARTH` in `src/sky/air.ts` |
| Ground colour of a world with air | `groundWgsl` in `src/sky/index.ts` |
| Any air at all: red shadow in eclipses, its size | `umbra`, `shadowRadius` in `src/bodies/eclipse.ts`; `COPPER`, `BLUE` in `balls.ts` |
| Exposure | `OVERCAST`, `USED` for clouds; `LOW_SUN`, `GLARE` only with `arid`; `DARK_GROUND` only with `moonlet` (`src/sky/index.ts`) |
| Jets at 8 to 30 km | `JET` in `src/weather/arid.ts` |
| Jump speed, longest jump | `JUMP_SPEED`, `LONGEST_LEAP` in `src/nav/index.ts` |
| "In space" from 50 km | `SPACE` in `src/globe.ts` |
| Finest tiles | `FINEST_TILE`, `FINEST_ON_MOONLET` in `src/terrain/index.ts` |

## 5. Traps

- Ground below 0 drawn or felt as water: something assumed a sea; key on `body.sea`.
- Loading never ends on a small world: its finest tile level was too fine and tiles ran out; check the levels.
- Stones and fine roughness gone close by: ground state not carried between a tile's vertices; keep all of it.
- Noise and craters larger than the body: `Land.skipped` leaves them out; do the same with new features.
- Phobos's sphere of influence is inside it: `takeoverRadius` uses at least 10 radii.
- Walker thrown off a small moon: low gravity; `LONGEST_LEAP` limits the jump.
- Sunlit edge all white from over the night: exposure followed the ground below; `sunOnView` uses the ground in view. Check any new exposure term against it.
- Yellow-green sunset: a glow passing from blue to red goes through green; see `Air.pack`.
- A place is dark: season or hour at clock 0. Give the `Spot` a `time`; the clock stays set, so give its neighbours one too.
- Luna starts in an eclipse at clock 0: check what a new moon's start time shows.
- Camera starts in space: an old saved world in the browser; use a new port or clear storage.
- Long stall on arrival: pipelines compiled at first use; `makeAside` rehearses them, so new ones must be reached by the making or by `rehearse`.
- Memory stays after leaving: create through the globe's `device` (`Owned`), and free what it cannot see in `destroy`.

## 6. Check

Build and look with the `broland-test-in-browser` skill. `openAt` loads the bare address: then `tab.goto` the same address with `?at=<Name>`.

- Standing, 100 m, a few km, orbit, and as a ball from its parent or moon; each entry of **Go to**.
- Day, night ground, the sunlit edge from over the night side, facing a low sun, and an eclipse.
- Travel there and back by the list and by key, then stand on both. Watch for a path through a moon, and the `[crossing]` log.
- GPU time and memory with the `broland-measure-performance` skill: at most 7 ms and 2.5 GB, and less memory than Terra. Read memory in the debug view (`G`) while two worlds exist too.
- After three round trips memory is what it was. No GPU errors. Terra looks as before and the games start.

## 7. Docs

- A page `docs/reference/<name>.md` in the style of `mars.md`, with pictures in `docs/images/`.
- **List it in `docs/README.md`** (the Land row of Reference), or `mise exec -- bun run docs` fails.
- Add the world to `docs/reference/interface.md` (places), `navigation.md` (start), `docs/how-to/run-and-build.md` (`?at=`), and the opening of `docs/README.md`.
