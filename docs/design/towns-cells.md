# Towns: cells

A plan for compact old towns made of cells. Status: built. [Towns](../reference/towns.md#old-town) says how it works now.

This is the second of three town layouts. It needs the [shared parts](towns-growth.md#shared-parts) that come with the first, [growth](towns-growth.md): the outline, panel, worker, roads, buildings and saving. The third is [the street field](towns-street-field.md).

## What was asked for

Towns made with the vector tools: a closed outline, drawn like a lake, that the engine fills with a random town. Settings change the look, feel, shape and height of the buildings. There are three layouts to choose from in the panel. This one brings the old European look: tight rows and steep roofs. The full list of decisions is in [growth](towns-growth.md#what-was-asked-for).

## Why cells are one of them

- **They look like old towns.** Streets of uneven width meet three at a time, and blocks are irregular but closed. A grid with noise does not give this, and growth gives scattered houses instead of closed streets.
- **They are simple to build.** Cells never cross and leave no gaps, so there are no loose ends or slivers to mend.
- **They are easy to steer.** Size of cell, market and gates each change one thing you can see.

What speaks against them: the pattern does not know the land, and planned modern towns cannot be made with it. They also have the most street for their size, so they meet [the limit on streets](#size) first.

It fits second: it needs only the shared parts and a second set of buildings, and brings shapes that the third uses again.

## Research

### The generator by Watabou

The best known example is the [Medieval Fantasy City Generator](https://watabou.itch.io/medieval-fantasy-city-generator). Its author says that the method "is rather arbitrary, the goal is to produce a nice looking map, not an accurate model of a city". The [source of an older version](https://github.com/watabou/TownGeneratorOS) shows how it works:

1. Points on a spiral, eight for each cell the town will have, further apart towards the outside.
2. A Voronoi diagram, relaxed three times around the middle.
3. The cells nearest the middle are the town: 6 for a small town, 10 for a large one, 15 to 24 for a city, 40 for a metropolis. The first may be the market square.
4. Corners closer than 8 units are merged.
5. Walls with gates around them, if wanted.
6. Main streets from each gate to the square, along the edges of cells, then smoothed.
7. Each cell gets a use, such as market, crafts or slum, by a score.
8. Each cell is shrunk by half its street and cut in two across its longest edge, again and again, until the pieces are as small as buildings. Alleys are left between the larger ones.
9. Towards the outskirts buildings are dropped.

What is taken from it and what is not:

| Watabou | Here |
|---|---|
| Cells become the blocks | The same |
| Main streets along edges from gate to square | The same |
| Merging close corners | The same, at 8 m |
| If a street fails, the whole town is made again, without a limit | Never. A cell that fails is left out |
| No terrain, and no water in the published source | Cells that cannot be built on are left out |
| Blocks cut across their longest edge | Houses in rows along each street, see [rows](#4-rows) |
| Walls, towers, citadel | Not in this version |

**Licence.** That source is GPL-3 and this repository is Apache-2.0. Nothing may be copied or translated from it. The plan above uses the ideas, and the code is to be written from this page.

### How wide old plots were

Old towns look tight because street front was scarce and plots were narrow. Measured plots:

| Where | Width of a plot |
|---|---|
| Edinburgh, by part of the main street | 6.5 to 7.7 m |
| Elgin, by part of the main street | 7.5 to 12.5 m |
| Kilkenny, set by a charter of 1207 | 6.1 m |
| Irish towns, 67 plots measured | 8.1 to 8.2 m on average, with front buildings 8.0 m deep and generally three storeys |
| Sandwich, later Middle Ages | 3 to 8 m |

In one Scottish study the widths gather around one unit, 7.7 m, and three quarters and five quarters of it. So plots here are not of random width. They are 0.75, 1 or 1.25 times one unit, which the panel sets.

Those plots were 125 to 160 m long. Cells are not that deep, so only the built head of a plot is made, with a yard behind it.

Elgin's main street is 6 to 15 m wide and opens to 42 m at the market. That gives the sizes of the main street and the square.

### Plots within a block

Vanegas and others 2012, [Procedural Generation of Parcels in Urban Modeling](https://www.cs.purdue.edu/cgvlab/papers/aliaga/eg2012.pdf), describe two ways to cut a block: strips along the streets, or halves of the box around it. Strips give every plot a street front, which is what rows of houses need. Two rules come from them: at a corner the plot belongs to the more important street, and too small or triangular plots are joined to a neighbour.

Their strips need the straight skeleton of the block, which is hard to write robustly. Cells are convex, so a strip here is only the block cut by one line for each side. No library is needed, and the engine keeps having none.

### Set aside

| Idea | Why not |
|---|---|
| A Delaunay library | For 150 cells, cutting each cell by its neighbours' middle lines is quick enough and about 40 lines |
| Exact outline as the edge of the town | It would cut cells into shapes that are not convex. The town's edge follows its cells |
| Different uses for districts | Nothing in the picture would show them yet, apart from the square and the church |

## What the engine has today

What matters to all layouts is in [growth](towns-growth.md#what-the-engine-has-today). For cells in particular:

| Part | What it means here |
|---|---|
| Three or more roads at a node make a junction with corners of 6 m | Cells give mostly three, the case that junctions handle best |
| Arms less than 25° apart become a fork | Corners that sharp have to be avoided, by relaxing cells and merging corners |
| A road runs level from a junction to where the paved corners end | Short edges on a slope get steep, another reason to merge close corners |
| Terrain tiles hold 1,792 segments of curves | It bounds the size of the town |

## The layout

### 1. Cells

1. Points on a grid fixed to the town's origin, every other row shifted by half, each shaken by the disorder. A longer outline adds points and leaves the others where they were.
2. Make the Voronoi cells and relax them once, or twice at disorder 0.5 and below.
3. Move corners that are near a road onto it.
4. Merge corners closer than 8 m, draw in sharp ones, and leave out cells that stay sharp.

### 2. Which cells are town

A cell belongs to the town if its middle and most of its corners are inside the outline, it is dry along the whole of every side, no building or plot of another town is in the way of a street along its sides, and it is no steeper than allowed. With fields asked for, a ring inside the outline is left for them. The largest connected part gets the square.

### 3. Streets

| Street | Where | Profile |
|---|---|---|
| Main | From the square to each gate, the shortest way along sides, and on to the road or the outline | Cobbled street |
| Lane | Every other side between cells | Cobbled lane |

Gates are where roads enter the outline. Without any, there are two to four, far apart. A side that a road runs along gets no street, and a lane gives way where it would leave a node too sharply.

### 4. Rows

Plots are not cut as such. Each cell is shrunk by half its street and a narrow verge, and cut in two where a road runs through it. A row is built along each side: the square first, then main streets, then the longer sides, so that they take the corners. Houses are about 0.75, 1 or 1.25 times the house width, and the church has its own place on the square. Some places stay empty, more at the edge.

Behind the rows are back buildings and gardens. Strips of **yard**, trodden earth and short grass, cover the inside of each block. Fields fill the land round the town.

### Settings

| Row | Range | Start |
|---|---|---|
| Block size | 50 to 120 m | 70 |
| Disorder | 0 to 1 | 0.5 |
| Square | on, off | on |
| Gates | 0 to 6, 0 from the roads | 0 |
| House width | 4 to 14 m | 7.7 |
| Filled in the middle, at the edge | 0 to 1 | 0.95, 0.5 |
| Gardens | 0 to 1 | 0.6 |
| Fields | 0 to 1 | 0.6 |
| Borders | None, Fences, Hedges, Both | Hedges |
| Steepest ground | 5 to 30% | 15 |

Trees kept starts at 0.1. The presets are Timber, Plaster and Stone.

## Size

[The limit on streets](towns-growth.md#the-limit-on-streets) decides, and cells have the most street for their size. So their streets are built in pieces of up to 30 m, and lanes are left out of distant tiles. An outline may be up to 1.3 km across. The panel shows how full the fullest tile is, and makes nothing if the town does not fit.

## Old European buildings

| Kind | Footprint | Storeys | Roof |
|---|---|---|---|
| Row house | about house width × 5–12 m | from the buildings' rows, 2 to 4 in Timber | ridge along the street, some with the gable to it |
| Back building | 4–6 × 5–9 m | 1 to 2 | 35–45° |
| Inn at the square | 12–16 × 10–14 m | 3 to 4 | hipped |
| Church | 12–16 × 28–38 m, with a tower | 1 high one | 45–55° |

- Neighbours differ in height, floor height, colour and roof.
- In the shader: timber frames, plaster in a palette, dormers and shop fronts.
- On a slope each house of a row has its floor near the ground at its door.

## Cases to handle

The cases in [growth](towns-growth.md#cases-to-handle) hold here too. In addition:

| Case | What happens |
|---|---|
| The outline holds fewer than three cells | No town. The panel says so |
| A river cuts the town | Cells in the water are left out. Main streets reach only the part with the square |
| A road drawn by hand runs through it | It cuts the cells it crosses, and the houses front it |
| No way along sides from a gate to the square | That gate is left out |

## Not in it

- Town walls, towers, gates and castles. They fit cells well and could follow, but need meshes that follow the land.
- Bridges with houses, canals and harbours.
- Everything that [growth](towns-growth.md#not-in-it) leaves out.

## Parts

| Part | Files |
|---|---|
| The layout | `src/towns/layouts/cells/index.ts` (settings, presets), `make.ts` |
| Shapes, street network, plots, fields and borders, shared with the other layouts | `src/towns/land/` |
| Old European buildings | `src/towns/buildings.ts`, `buildings.wgsl` |
| Cobbles | `src/roads/profile.ts`, `roads.wgsl`, `src/planet/features.wgsl` |
| The game's calls | `src/towns/api.ts` |

## Sources

- Watabou, [Medieval Fantasy City Generator](https://watabou.itch.io/medieval-fantasy-city-generator) and the [source of an older version](https://github.com/watabou/TownGeneratorOS), GPL-3
- Vanegas, Kelly, Weber, Halatsch, Aliaga, Müller 2012, [Procedural Generation of Parcels in Urban Modeling](https://www.cs.purdue.edu/cgvlab/papers/aliaga/eg2012.pdf), Computer Graphics Forum 31
- Plots of [Edinburgh and Elgin](https://journals.socantscot.org/index.php/psas/article/download/9756/9723/9707), and [their widths and lengths in a Scottish burgh](http://journals.socantscot.org/index.php/psas/article/download/9686/9653), Proceedings of the Society of Antiquaries of Scotland
- [Block Inversion in the Irish Town](https://discovery.ucl.ac.uk/id/eprint/10095866/1/Block%20Inversion%20in%20the%20Irish%20Town%20%20Final%20thesis%20with%20corrections.pdf), a thesis, for Kilkenny and the Irish plots
- [Sandwich: The Complete Medieval Town in England](https://library.oapen.org/bitstream/handle/20.500.12657/45816/external_content.pdf?sequence=1)

The works on plots were read in extracts, for these numbers only.
