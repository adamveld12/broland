# Cities

Terra has cities: a grid of streets that bends with the rivers and shores, towers in the middle, blocks around them, and miles of suburbs that thin out into fields. Windows and street lamps light up at dusk, and every city shows from orbit, as a grey patch by day and by its lights at night. Roads lead from one to the next. Harbours, river mouths and junctions draw people, and the best sites have the largest cities, with towns around them. It all follows from the planet's seed, so a city is always in the same place. [Towns](towns.md) are something else: they are drawn by hand or made by a game, up close in more detail. Where one is made over a city, no building of the city stands on its plots, yards and houses. The code is in `src/cities/`.

Choose City in the [Go to](interface.md#go-to) menu to stand in one, or City lights to see a coast full of them from orbit by night.

## What it does

- Up to four cities and towns in each river basin, 350 m to 2.4 km in radius: 178,184 on the planet, three in four of them under 700 m, villages and towns without towers. Suburbs go on around that to 1.6 to 4.2 times the radius, where nothing is in the way. The largest cities are 10 to 20 km across with them and have 25,000 buildings and more.
- As on Earth, most of a city is suburbs: low houses along a grid that opens up into farmland. Cities of a million people there cover some 17 km across; the largest here are of that size.
- A village has houses only, a town blocks as well, and towers begin in cities of about 700 m.
- Buildings stand on the ground as it is. None stands on steep ground, on a beach or thaw pond, within 6 m of a river or lake, or within 3 m of a road.
- Trees grow in the gardens behind the houses, grass there and on the lawns, nothing on the streets.
- Roads link the cities and towns, over bridges where they must and across the borders of basins. A city's main avenue is one of them, 10 m wide; villages have gravel roads.
- At night the streets glow. Cities far off are grey by day and lit at night in the shape they have, down to spots from orbit, dimmed by clouds and by the air.
- Buildings cast shadows and take them, in the [tree shadow maps](shadows-and-relief.md).
- Editing the land or drawing a road or river puts up the blocks it touches again.

There are no controls.

## How it works

### Sites (`settle.ts`, `sites.ts`)

Water decides where people settle, so `generateBasin` calls `settle` once it has made the rivers of a [basin](rivers-and-lakes.md#generation-srcvectorproceduralts), 26 to 50 km across. That is in the vector worker, takes 10 to 20 ms on top of the half second for the rivers, and the cities come to the main thread with them. `CitySites` keeps them for the terrain's tiles, which are made again there, the buildings and the plants' worker. A basin's cities do not leave it, and it does not know those of the next.

Each site has a worth, the sum of what it has:

| Site | Worth |
| --- | --- |
| River mouth | 0.6 × size, the size being √(width / 90 m), at most 1 |
| Junction of rivers | 0.42 × size |
| River bank, every 1.5 km | 0.28 × size, for rivers from 8 m |
| Shore | 0.12, and up to 0.45 more for a harbour |
| Anywhere | 0.1 |

A **harbour** is water that land shelters and that is deep near the shore: of 16 rays over the sea, 6 km long, more than 55% meet land, best from 80%, and it is 1.5 to 10 m deep within 1.2 km. A lagoon with no way out counts a third. A shore and a river within 1.5 km add up. The sum is multiplied by 0.45 to 1 for the share of the basin that can be lived on, and by 0.85 to 1.15 for luck.

From the best site down, each gets a city of 350 m + 2,050 m × worth^2.2, at most 55, 42 and 34% of the first for the next three, 1.3 times their radii and 1.2 km apart. The better the first site, the more towns there are, and the likelier it is that anyone came at all. The middle is put on the flattest ground beside the water and the streets run along it. A place will do if all of these hold; if not, a smaller city is tried and then the next site:

| Condition | Value |
| --- | --- |
| Height of the middle | 3 to 700 m |
| Yearly mean temperature | 2 to 28 °C |
| Desert, wetland, tundra and alpine together | At most half |
| Relief across the city | Under 12 m and 0.035 of its radius |
| Under 2 m above the sea | At most 5 of 14 points |
| The land about the start | Not in a basin that reaches within 45 km, where landforms stay as they were |

Painting and drawing rivers by hand move no city.

### Plan (`layout.ts`)

The plan is that of a straight city: streets run every 100 m along its two axes and are 16 m wide with their pavements. The [bend](#bend-bendts) lays it on the ground. `urbanAt` gives each block a number from 0 at the edge to `peakOf` the city in the middle, made uneven by a hash of the block and by patches of 300 and 600 m, and reaching farthest along the two axes. That peak is 0.25 for the smallest village and 1 from a radius of 1 km.

| `urbanAt` | Buildings |
| --- | --- |
| Over 0.66 | 2 × 2 towers, those over 45 m on a broader base; 8% of blocks are open squares |
| 0.28 to 0.66 | 3 × 2 blocks of 2 to 13 storeys, higher towards the middle |
| 0 to 0.28 | 4 × 2 houses, one lot in eight empty, one in four at the edge |
| Below 0, the suburbs | Houses, three lots in four taken near the city and fewer and fewer farther out, and now and then a hub of blocks |

### Suburbs (`suburbs.ts`)

`City.reach` says for 16 directions how many radii the suburbs go: 1.6 for a village to 4.2 from a radius of 1.8 km. They end short of the border of the basin, since no basin knows the cities of the next, and share the land between two towns of the same basin by their sizes. `sprawlAt` is 1 in the middle of the city, 0 where the suburbs begin and -0.35 at that reach. Noise of 1.2 and 3 km moves it, so that country reaches in and some suburbs lie apart.

From there on out `streetAt` leaves out more of the side streets, and each main street, every fourth, goes on alone until it ends somewhere of its own. The last of them are unpaved lanes with hardly a lamp. In the outer half more and more blocks are fields, up to three in four, and trees and shrubs spread from the gardens over lots where nobody lives. Ground steeper than about 1 in 4 is left as it is.

### Bend (`bend.ts`)

Streets run along the water and the slopes they come by. `pave` works that out for each city once the rivers and lakes have their final banks:

1. **Direction.** Each control point, 260 m or more apart and at most 48 × 48 of them, takes the direction of the banks and shores near it, measured over 450 m so that small meanders do not count, and of the slope where it is over 4%. A quarter turn is the same direction, so a grid has only one. Points on open ground follow their neighbours and wander a little.
2. **Shift.** The grid that runs in those directions as nearly as one can without tearing is found by least squares. It is kept as the difference between ground and plan at each point, in steps of 25 cm, and read as a cubic B-spline, so streets have no kinks.
3. **Limits.** Streets turn at most 63° from the city's axes. If blocks would be squeezed below 0.7 or stretched beyond 1.45 of their size, the whole bend is made weaker until they are not.

`planAt` maps the ground to the plan and `groundAt` back. The tile producer, the plants and the buildings all ask the same map: ground is painted by the plan under it, and a building stands turned along its own street, scaled with it (`footprintOf`), so none reaches into a street or its neighbour. Far cities are drawn with straight streets, since a street is less than a pixel wide there. How far the suburbs reach is measured along the bent streets, so the outline moves by a few hundred metres when the ground takes over.

### On the ground (`ground.wgsl`)

The tile producer mixes streets, pavements, yards, gardens and fields into each tile's albedo, with edges as wide as a texel. Coarse tiles get the average, and those of 9 to 30 m a texel and more also the roofs, so a city is a grey patch once its buildings are no longer drawn. The rules for blocks, streets, taken lots and the bend, in `plan.wgsl` and `ground.wgsl`, are those of `layout.ts` and `bend.ts`; change both together.

A street is paint: the ground is not levelled, and `sim` does not report it as `"road"`, but for the avenues that [roads](#roads-roadsts) run along. Paving has a roughness of 0.945 to 1 in the alpha of the albedo tiles, which natural ground never exceeds 0.92 of. By that mark the terrain shader leaves out the grain of natural ground, and from its value reads the light of the street lamps (`city_lamps`): one every 33 m, lighting some 7 m around it, bright on every fourth street and in the core, dim and uneven on side streets. Coarse tiles hold the mean. `shade_lamps` gives them a warm white, 0.3 under a lamp, a third of that close by, and up to 20 times more with distance, for the eye rather than by the book.

### Roads (`roads.ts`)

`layRoads` finds the roads of a basin once its cities stand:

1. **Crossings.** Both basins at a border look at 48 places along it, 150 m to either side, and take the flattest, so they find the same one without knowing of each other. 85% of the borders with fit ground are crossed. The road meets the border square to it and at the height of the ground there, which is what makes the two halves join.
2. **Routes.** Dijkstra's algorithm runs over the 128 × 128 samples that the rivers were made from. A gradient of 4.5% doubles the cost of a metre; a bridge costs 12 times its length and 400 m more. Roads already laid cost nothing, so later ones branch off them. In a larger city they lead along the avenues, main streets that follow the bend out through the suburbs until water or a slope of 8% ends them; other ways through a city cost more. A route that costs more than 250 km of flat road is not built.
3. **Curves.** The routes become splines of the [road network](roads.md), which solves their heights, junctions and bridges as if they were drawn by hand.

Between cities the profile is Two-lane, to villages under 450 m Gravel road, and along the avenue of a larger city Two-lane with lanes of 5 m, street lamps and no guardrails. No road comes within 105 km of the start, where the land stays as it was.

Painting the ground or drawing a river solves the generated roads that it touches again. They cannot be picked or removed in the editor.

A basin with roads takes 1.1 to 1.4 s in the worker, where it took 0.5 s with rivers alone. Above 8 km, where a road is too narrow to see, basins come without them, and are made again on the way down.

### Buildings (`index.ts`, `cities.wgsl`)

The plan of a city in reach is made from the middle outwards, 1 ms a frame. Houses are put up within 5 km of the camera, where they are 2 or 3 pixels large, blocks within 16 and towers within 25, the nearest first, 2 ms a frame. Each building asks for the ground at its middle and corners, starts at the highest of them and has a foot down to the lowest. Over the last quarter of its distance it sinks into the ground, where the painted roofs take over, and past 1.1 times that it is taken down.

All are instances of 42 vertices in the 4-sample pass, as their edges would be jagged in the ground's. So that the ground behind them is still not shaded, `mask` first draws blocks and towers into the depth of the ground's pass as plain boxes that stay two pixels inside the walls. Every frame `choose` lists the blocks that the camera can see, and for each shadow map that is drawn again those that can throw a shadow into it, without the houses in the widest one. With a city behind the camera there is nothing to draw.

Windows are drawn by the fragment shader, each pixel taking their mean over one and a half times its width, so rows of them turn into an even shade before they beat with the pixels. A house of a few pixels takes the mean colour of its walls and roof. A share of them is lit when the light on level ground falls under 3% of the sun's, so also in an eclipse.

### From afar (`census.ts`, `afar.ts`, `afar.wgsl`)

`CitySites` knows only the basins near the camera, and to find all cities takes five hours of a processor core. So they are in a file of 7 bytes a city, and up to 32 more for the ground around it, `census.bin`, that `scripts/survey-cities.ts` makes and the build puts beside the scripts. It holds place, height, radius, the direction of the streets and, where not all ground around a city can be built on, which of 8 × 8 cells are dry and not steep, or of 16 × 16 for cities from 700 m. How far the suburbs reach follows from the rest. It is read at the start. It fits one seed: for another body, or if it does not load, far cities do not show, with a warning in the console.

Each city is a quad on the ground, by the same plan, colours and lamps as the ground, as finely as a pixel shows them, and a round spot at least 3 pixels wide once it is under 10 pixels. By day it covers the ground in the mean colour of streets, roofs and yards, in the light the ground has there; from 105 to 210 km that turns to a paler grey, or it would be lost among bare ground. From 450 km up the largest are 10 to 20 pixels wide, and most towns are a faint speck. By night it adds the light of the lamps. The farther off, the fewer cities are lit, or the many that share a pixel would make a sheet of light of all land: from 9,000 km those with a radius above some 1,000 to 2,300 m, the limit varying over two or three thousand kilometres, so that some regions are bright and others nearly dark. A city's quad goes over 2.5 s once its basin is loaded and the tiles near the camera show it, and stays beyond 75 to 105 km, where tiles are too coarse. Cities go in groups of 256 neighbours; those beyond the horizon are not drawn.

After a change to anything `settle` goes by, also the rivers and the height of the ground, run the script again, or cities will show from afar where none is:

```sh
bun scripts/survey-cities.ts
```

After a change to how far suburbs reach, `bun scripts/survey-cities.ts ground` is enough, and takes three minutes.

| Limit | Value |
| --- | --- |
| Buildings at once | 65,536, 4 MB of GPU memory. Past the limit the farthest are left out, with a warning in the console |
| Drawn to | Houses 5 km, blocks 16 km, towers 25 km |

### Light in the air (`glow.ts`, `glow.wgsl`)

At night a city lights the haze over it, which shows as an amber dome from the country around, and the undersides of clouds; from above, clouds over it glow. The stars fade in it.

`CityGlow` draws the cities of the census near the camera as soft spots into a map of 1024 × 1024, a plane that touches the planet below the camera. Near the ground it reaches 160 km to each side, and twice that and so on up to 5,120 km from higher up. It is made again after the camera has moved a fifth of that. Its coarser levels stand for the same light higher up, where it has spread: a point `h` metres up reads the level whose texels are 0.8 `h` wide, with a longer tail mixed in.

- **Haze:** `sky_aerialHalf` marches 18 steps below 14 km and adds what the air throws to the camera, by its own gas and haze and by 0.05 per km of city dust that thins out over 1 km. Lamps shine mostly near 590 nm, so their light scatters with one coefficient between red and green; colour by colour it would turn green.
- **Clouds:** the cloud march gives each sample the light from below by the same law as sunlight from above, with the lit face at the base.

The middle of a large city sends up 0.8 in the engine's light, about 30 times what the ground there throws back of a full moon's. On the Earth it is one or two lumens a square metre against 0.05. In the air it is shown 7 times stronger than single scattering gives: about 1.6 for light scattered again, the rest because the stars beside it are drawn brighter too.

## Asking for buildings

`sim.cityBuildings(at, radius)` returns the buildings, as drawn, whose walls come within `radius` metres of `at` along the ground:

```ts
interface Building { point: Vec3; along: Vec3; width: number; depth: number; height: number }
```

`point` is the middle of the ground floor. `width` lies along the unit vector `along`, `depth` across it. `height` is to the top of the roof. As with trees, the engine stops nobody: walk, fly and drive through them unless your game tests for them.

## Limits

- The camera and the player pass through buildings, and `sim.collision` does not know them.
- A town made over a city does not take away the city's streets.
- Streets other than the avenues follow the ground's bumps and stop at rivers.
- Streets bend within one grid. No city has two grids that meet at an angle, ring roads or cul-de-sacs.
- Roads can have short steep stretches, up to 16% and at a few spots more, and cross many dips on viaducts.
- No traffic, and no lamps along the roads between cities.
- Cities far off do not leave out lakes and rivers, only the sea.
- Snow and rain do not show on roofs and walls.
- The light that clouds send back does not light the ground under them, and rain, fog and water do not show the glow.
- Without `census.bin` cities do not light the air.
- Basins know nothing of each other, so two large cities can lie either side of a border.
