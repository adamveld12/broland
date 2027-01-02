# BROLAND documentation

BROLAND is a planet engine for the browser, in TypeScript and WebGPU. It draws a planet from the plants at your feet to orbit, with weather, seas, rivers and roads, and its moon and Mars, which you can fly to and walk on. An editor changes the planet. Simulators read the world and take the camera through `window.broland.sim`.

![The planet from orbit](images/planet-orbit.webp)

**[Open the engine](https://broland-docs.surge.sh/engine/)** in a browser with WebGPU: a current Chrome, Edge or Safari. Or play a game built on it: **[Sailing](https://broland-docs.surge.sh/examples/sailing/)**, **[Bush Whacker](https://bushwhacker.vdhsn.com)**, alone or with others, or **[Backcountry](https://broland-docs.surge.sh/examples/backcountry/)**. The **[flight lab](https://broland-docs.surge.sh/examples/flight-lab/)** shows the bush plane game's aircraft and their numbers.

To build on it, import it into [a page of your own](how-to/use-it-in-your-page.md):

```html
<script type="module">
  import broland from "https://broland-docs.surge.sh/engine/VERSION/broland.js";
</script>
```

## Tutorials: learn by building

- [Drive a car](tutorials/drive-a-car.md)
- [Fly an airplane](tutorials/fly-an-airplane.md)
- [Sail a boat](tutorials/sail-a-boat.md): a game beside the engine, which draws its own boat
- [Build a bush plane game](tutorials/bush-planes.md): six aircraft with cockpits, airfields in a saved world, and an editor that pauses the flight
- [Build an offroad game](tutorials/offroad-game.md): suspension on probes, trees that stop you and ruts left behind

## Gallery: how it was built, and what to look at

- [Build log](gallery/build-log.md): hundreds of pictures from the first evening to today, newest first
- [Solar eclipse](gallery/solar-eclipse.md), with Luna's shadow on Terra
- [Lunar eclipse](gallery/lunar-eclipse.md)
- [Martian sunset](gallery/martian-sunset.md)
- [Luna from Terra](gallery/moon-from-terra.md)
- [Terra from Luna](gallery/terra-from-luna.md)

## How-to guides: get one thing done

**Simulators**
- [Use the engine in your own page](how-to/use-it-in-your-page.md): one import, nothing to install
- [Look up the weather](how-to/look-up-weather.md)
- [Sample the ground](how-to/sample-the-ground.md): road, dirt, grass, sand, rock, snow, ice, water
- [Leave tracks in snow and mud](how-to/leave-tracks-in-snow-and-mud.md)
- [Float a boat](how-to/float-a-boat.md)
- [Fly between worlds](how-to/fly-between-worlds.md)
- [Make waves](how-to/make-waves.md)

**Making a world**
- [Draw roads and rivers](how-to/draw-roads-and-rivers.md)
- [Make a town](how-to/make-a-town.md)
- [Paint the land](how-to/paint-the-land.md)
- [Save and share a world](how-to/save-and-share-a-world.md)

**Multiplayer**
- [Run the Bushwhacker relay](how-to/run-the-bushwhacker-relay.md): the server behind the game's lobby

**Working on the engine**
- [Run and build](how-to/run-and-build.md)
- [Measure performance](how-to/measure-performance.md)

## Reference: how each system works

| Group | Pages |
|---|---|
| Simulators | [Simulator API](reference/simulator-api.md) |
| Multiplayer | [Bushwhacker relay API](reference/bushwhacker-api.md) |
| Sky | [Sky and atmosphere](reference/sky-and-atmosphere.md), [auroras](reference/auroras.md), [clouds](reference/clouds.md), [shadows and relief](reference/shadows-and-relief.md) |
| Weather | [Weather](reference/weather.md), [rain and snow](reference/rain-and-snow.md), [lightning](reference/lightning.md), [wind](reference/wind.md) |
| Water | [Ocean](reference/ocean.md), [rivers, lakes and ice](reference/rivers-and-lakes.md) |
| Land | [Planet: landforms and biomes](reference/planet.md), [terrain](reference/terrain.md), [airless worlds](reference/airless-worlds.md), [Mars](reference/mars.md), [Phobos and Deimos](reference/phobos-and-deimos.md), [forest](reference/forest.md), [plants](reference/plants.md), [cities](reference/cities.md) |
| Editing | [Editor](reference/editor.md), [roads and guardrails](reference/roads.md), [towns](reference/towns.md), [painting](reference/painting.md), [world files](reference/world-files.md) |
| Page | [Interface](reference/interface.md), [navigation](reference/navigation.md), [design system](reference/design-system.md), [frame](reference/frame.md), [rendering pipeline](reference/rendering-pipeline.md), [test page](reference/test-page.md) |

## Explanation: why it is built this way

- [Architecture](explanation/architecture.md)
- [Planet scale](explanation/planet-scale.md)
- [How the weather fits together](explanation/how-the-weather-fits-together.md)
- [Water levels](explanation/water-levels.md)
- [Rain and storms in depth](explanation/rain-and-storms-in-depth.md)
- [Lightning in depth](explanation/lightning-in-depth.md)
- [Wind in depth](explanation/wind-in-depth.md)
- [Terrain in depth](explanation/terrain-in-depth.md)
- [Snow and mud tracks in depth](explanation/tracks-in-depth.md)
- [Bushwhacker: flying together](explanation/bushwhacker.md)

## Design: what was planned, and why

- [Bushwhacker](design/bushwhacker.md)
- [Solar system](design/solar-system.md)
- [Solar system: build plan](design/build-plan.md)
- [Crossing preload: timing](design/crossing-preload-timing.md)
- [Weather from causes](design/weather-causes.md): heat, pressure and wind
- [Weather from causes: build plan](design/weather-causes-plan.md)
- [Towns: growth](design/towns-growth.md): villages that follow the land, and what all towns share
- [Towns: cells](design/towns-cells.md): compact old towns
- [Towns: street field](design/towns-street-field.md): planned towns and cities

Procedures for coding agents are in `.agents/skills/`.
