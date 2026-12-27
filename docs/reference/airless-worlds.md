# Airless worlds: the Moon's ground

A body whose `airHeight` is 0 has no air, sea, weather, rivers, roads or plants, and its ground is craters and dust. This page is about Luna, Terra's moon; [Phobos and Deimos](phobos-and-deimos.md), which are not round, have their own. What it shares with [Mars](mars.md) is in `src/planet/bare.ts`, `bare.wgsl` and `bare-producer.ts`, its own basins, maria and rays in `airless.ts` and `airless.wgsl`; `makeBare` in `src/globe.ts` puts such a world together.

![A round crater among many smaller ones on grey ground under a black sky.](../images/moon-crater.webp)
*From 1 km up.*

To start there, add `?at=Luna` to the engine's address. The clock then starts at 6 hours, because at 0 the Moon is in the middle of an eclipse. To get there from Terra, see [Travel](interface.md#travel).

## What it does

| Feature | Size | Where |
| --- | --- | --- |
| Basins | 12, of 190 to 950 km radius | Nine face Terra, three are on the far side |
| Maria: dark, level plains | 16 % of the sphere | In the nine near basins, up to one level of flooding |
| Young craters with bright rays | 8, of 7 to 43 km radius | More of them on the near side. The largest has rays up to 1,700 km long |
| Craters | about 25 cm to 250 km across, in 20 sizes | Everywhere. Lava has buried the older ones in the maria |
| Rolling ground | 24 octaves, from 1,600 km down | Rougher in the highlands than in the maria |
| Stones | up to 12 % of a cell of 1 to 35 m | Among the smallest craters |

Craters under about 11 km across are bowls. Above 19 km they have terraced walls, a level floor and a central peak; between the two sizes they blend. Older craters are shallower.

![Low sun over small craters and stones, with long black shadows.](../images/moon-ground.webp)
*From 2 m up, with the sun low.*

## How it works

Noise starts at 1,600 km and craters at cells of 560 km. A small world leaves out the largest of both, so that the first noise is two to four radii long (`Land.skipped`).

`Land.ground(dir, spacing)` gives the height and colour in a direction, as a tile with samples `spacing` metres apart shows them; 0 gives all of it. `bare_ground` in `bare.wgsl` is the same formula on the GPU, so what is walked on is what is drawn: the finest tiles differ from it by 5 mm on average and 5 cm at most.

Everything follows from `body.seed`, and heights stay within `body.minHeight` and `body.maxHeight`.

| Name | Does |
| --- | --- |
| `BareField(land, paint?)` | The ground for the walker, the camera and simulators, with painted height. It has no water, roads or sand |
| `BareProducer(device, land, paint)` | Fills [terrain](terrain.md) tiles: height, colour, normal and cover. It also fills the maps for [long shadows](shadows-and-relief.md) |

Dust is the case without a sea in the terrain's shader: the same gravel detail as on Terra, but fainter.

## For simulators

`sim.gravity` gives the Moon's pull, about a sixth of Terra's. There is no wind and no water. See [Fly between worlds](../how-to/fly-between-worlds.md) and the [simulator API](simulator-api.md).

## Limits

- The world editor and saved worlds are for Terra only.
- At 2 m the ground is soft, because a texel is 5 cm.
- The maria are set by their share of the whole sphere, so the near side looks mostly dark.
