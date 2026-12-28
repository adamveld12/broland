# Towns: cells

A plan for compact old towns made of cells. Status: planned, nothing is built.

This is the second of three town layouts. It needs the [shared parts](towns-growth.md#shared-parts) that come with the first, [growth](towns-growth.md): the outline, panel, worker, roads, buildings and saving. The third is [the street field](towns-street-field.md).

## What was asked for

Towns made with the vector tools: a closed outline, drawn like a lake, that the engine fills with a random town. Settings change the look, feel, shape and height of the buildings. There are three layouts to choose from in the panel. This one brings the old European look: tight rows and steep roofs. The full list of decisions is in [growth](towns-growth.md#what-was-asked-for).

## Why cells are one of them

- **They look like old towns.** Streets of uneven width meet three at a time, and blocks are irregular but closed. A grid with noise does not give this, and growth gives scattered houses instead of closed streets.
- **They need the least code**, about 500 lines for the layout. Cells never cross and leave no gaps, so there are no loose ends or slivers to mend.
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
| Blocks cut across their longest edge | Plots in rows along each street, see [plots](#4-plots) |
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

1. Lay points inside the outline: one near the middle, the rest around it with the chosen spacing and some disorder. Each point comes from the seed and its cell on a grid fixed to the town's origin, so a longer outline adds points and leaves the others where they were.
2. Add points outside the outline too, so that cells at the edge are closed.
3. Make the Voronoi cells and relax them, once or twice. Less relaxing gives a wilder town.
4. Merge corners closer than 8 m.

### 2. Which cells are town

A cell belongs to the town if its point and most of its corners are inside the outline, none of it is in water, and its ground falls by less than the steepest allowed. What is left may be in several parts, as on both sides of a river. The largest part gets the square.

### 3. Streets

| Street | Where | Profile |
|---|---|---|
| Main | From each gate to the square, the shortest way along edges | Two lanes, no lines painted |
| Lane | Every other edge between cells | Narrow, gravel |
| Alley | Gaps between buildings inside a block | None: not a road |

Gates are where roads drawn by hand enter the outline. Without any, there are two to four on the outer edge, as far apart as they can be. The edge that leads out is a road end that you can draw on from.

Paving stones do not exist as a road surface. Until they do, main streets are asphalt without paint.

### 4. Plots

1. Shrink the cell by half the street on each side.
2. Along each side, cut plots of 0.75, 1 or 1.25 units wide, square to the street. The depth is that of the front building and its yard, at most half the block.
3. At a corner the plot goes to the main street, or else to the longer one.
4. Join what is too small or has three sides to its neighbour.
5. What is left in the middle is yard.

### 5. Buildings on them

Each plot gets a front building as wide as the plot, so that neighbours touch and form a row. Along a bend their boxes overlap a little inside the shared wall, which cannot be seen. Some plots stay empty, few in the middle and more at the edge. The church stands at the square on a plot of its own.

### Settings

| Row | Range | Start |
|---|---|---|
| Cell size | 50 to 120 m | 70 |
| Disorder | 0 to 1 | 0.5 |
| Square | on, off | on |
| Gates | 1 to 6, or from roads | from roads |
| Plot width | 4 to 14 m | 7.7 |
| Filled in the middle, at the edge | 0 to 1 | 0.95, 0.5 |
| Steepest ground | 5 to 30% | 15 |
| Trees kept | 0 to 1 | 0.1 |

## Size

[The limit on streets](towns-growth.md#the-limit-on-streets) decides. Measured with the engine's own code for a round town on empty, level land, with square blocks in the place of cells:

| Cell size | Largest town | Its streets |
|---|---|---|
| 60 m | 520 m across | 6.2 km |
| 80 m | 700 m | 8.3 km |
| 100 m | 620 m | 4.4 km |
| 120 m | 740 m | 5.3 km |

The odd order is real: a street is halved until its pieces are at most 10 m, so 80 m gives 8 pieces and 100 m gives 16. Real cells have edges of all lengths, so their limit is likely to be less than for the best of these. As with growth, the panel counts segments, shows how full the fullest tile is, and makes nothing if the town does not fit.

If 500 m turns out to be too small for an old town, the longer steps for town streets planned for [the street field](towns-street-field.md#distant-tiles) can move into this pull request.

## Old European buildings

| Kind | Footprint | Storeys | Roof |
|---|---|---|---|
| Row house | plot width × 8–12 m | 2 to 4 | 45–55°, ridge along the street, some with the gable to it |
| Back building | 4–6 × 5–10 m | 1 to 2 | 35–45° |
| Inn or hall at the square | 2 plots × 12–16 m | 3 to 4 | 50°, hipped |
| Church | 12–18 × 30–45 m, with a tower | 1 high one | 55° |

- Neighbours differ in height by up to a storey, in colour and in the height of their windows.
- New in the shader: timber frames, plaster in a palette, dormers as part of the roof, and shop fronts at the square.
- The walls between two houses are drawn like any other. They only show where one house is higher.

## Cases to handle

The cases in [growth](towns-growth.md#cases-to-handle) hold here too. In addition:

| Case | What happens |
|---|---|
| The outline holds fewer than three cells | No town. The panel says so |
| A river cuts the town | The edges on its banks are streets. A main street crosses only if the two parts need it |
| A road drawn by hand runs through it | It cuts the cells it crosses. Each part is a block if it is large enough |
| No way along edges from a gate to the square | That gate is left out |
| A very narrow outline | One row of cells, with one main street |

## Not in it

- Town walls, towers, gates and castles. They fit cells well and could follow, but need meshes that follow the land.
- Paving stones, bridges with houses, canals and harbours.
- Everything that [growth](towns-growth.md#not-in-it) leaves out.

## Work

One pull request, `feat/towns-cells`, after growth is merged.

| Commit | Files | Lines |
|---|---|---|
| `feat(towns): lay out an old town in cells` | `src/towns/cells.ts`, `polygon.ts` | 420 |
| `feat(towns): old European buildings` | `src/towns/buildings.ts`, `buildings.wgsl` | 250 |
| `feat(towns): choose cells in the panel` | `src/towns/layout.ts`, `tab.ts` | 40 |
| `docs(towns): cells` | `docs/reference/`, `docs/how-to/` | 40 |

About 750 lines and 0.6 to 1 million tokens.

`polygon.ts` holds cutting by a line, shrinking and area for convex shapes. The street field uses it again.

## Checks

| What | How |
|---|---|
| Every commit | `bun run check` |
| Looks | One place before and after: from the square, and from 500 m up |
| Shapes | 10 seeds in a script: no crossing streets, no plot outside its block, no corner sharper than 25° |
| The limit | The fullest town allowed at cells of 50 m, seen from where one tile of about 400 m covers it. No street may be missing |
| Land | An outline across a river, on a slope, and with a road through it |
| Growth | The same villages as before, for the same seeds |
| Cost | GPU time and memory in Chrome and Safari, with the town filling the view |

## Sources

- Watabou, [Medieval Fantasy City Generator](https://watabou.itch.io/medieval-fantasy-city-generator) and the [source of an older version](https://github.com/watabou/TownGeneratorOS), GPL-3
- Vanegas, Kelly, Weber, Halatsch, Aliaga, Müller 2012, [Procedural Generation of Parcels in Urban Modeling](https://www.cs.purdue.edu/cgvlab/papers/aliaga/eg2012.pdf), Computer Graphics Forum 31
- Plots of [Edinburgh and Elgin](https://journals.socantscot.org/index.php/psas/article/download/9756/9723/9707), and [their widths and lengths in a Scottish burgh](http://journals.socantscot.org/index.php/psas/article/download/9686/9653), Proceedings of the Society of Antiquaries of Scotland
- [Block Inversion in the Irish Town](https://discovery.ucl.ac.uk/id/eprint/10095866/1/Block%20Inversion%20in%20the%20Irish%20Town%20%20Final%20thesis%20with%20corrections.pdf), a thesis, for Kilkenny and the Irish plots
- [Sandwich: The Complete Medieval Town in England](https://library.oapen.org/bitstream/handle/20.500.12657/45816/external_content.pdf?sequence=1)

The works on plots were read in extracts, for these numbers only.
