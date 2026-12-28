# Towns: street field

A plan for planned towns and cities, whose streets follow a field of directions. Status: planned, nothing is built.

This is the third of three town layouts. It needs the [shared parts](towns-growth.md#shared-parts) that come with the first, [growth](towns-growth.md), and the shapes that come with the second, [cells](towns-cells.md). It is the only one that makes cities of 2 km or more, and so also raises the engine's limits on roads.

## What was asked for

Towns made with the vector tools: a closed outline, drawn like a lake, that the engine fills with a random town. Settings change the look, feel, shape and height of the buildings. There are three layouts to choose from in the panel. This one brings large cities and the modern look: flat roofs, blocks of middle height and towers. The full list of decisions is in [growth](towns-growth.md#what-was-asked-for).

## Why the street field is one of them

- **Its settings are what you see.** From grid to rings to winding is one slider each, and streets can follow the outline, a shore or the slope.
- **It covers the most.** A suburb, a grid city and an old centre with rings come from the same code. It was first proposed as the only layout, for that reason.
- **It has an order of streets.** Main streets come first and side streets fill in. A city needs that to be read from the air, and the engine needs it to leave out side streets in the distance.

What speaks against it: it is the most code, small or sharp blocks have to be cleaned up, and a village made with it looks planned.

It fits last: it builds on the other two, and a city needs limits raised that small towns do not meet.

## Research

### Streets from a tensor field

The method follows Chen, Esch, Wonka, Müller and Zhang 2008, [Interactive Procedural Street Modeling](https://web.engr.oregonstate.edu/~zhange/images/street_sig08.pdf). They saw that most street patterns have two main directions at right angles, and that a tensor field gives just that at each point. A tensor holds an angle θ and a strength R:

```text
T = R · | cos 2θ   sin 2θ |
        | sin 2θ  −cos 2θ |
```

The doubled angle makes a direction and its opposite the same, so fields can be added without cancelling a street against itself. Each pattern is a field of its own, and they are added with a weight that falls with distance.

| Field | Gives |
|---|---|
| Grid | One direction everywhere |
| Radial | Rings and spokes around a point |
| Boundary | Streets along a line, as a shore, river or the outline |
| Height | Streets along the contours and straight up the slope, stronger where it is steep |
| Noise | Turns the directions a little, for winding streets |

Streets are lines traced through the field, along the first direction and the second in turn. A new line starts a set distance from the last. It ends at the outline, where the field is zero, where it closes on itself, or too close to another street; in that last case it goes on a little to meet it, which avoids dead ends. Main streets are traced first, with a wide distance. Each area between them is then filled with side streets, which may have a field of their own.

What the paper reports, and what it means here:

| Paper | Here |
|---|---|
| Tracing the two directions separately leaves streets that touch nothing | They are traced in turn, as the paper does |
| The user paints and places fields | A few sliders, and one optional centre that can be dragged. Painting fields is left out |
| Five minutes for the layout of a city by hand, then 30 to 60 for details | A first result has to be good without that work |
| A grid of 512 × 512 | 256 × 256 is 8 m a cell for a 2 km city |
| One scale only, as its limitation | Main and side streets have distances of their own |

### What an existing program learned

[MapGenerator](https://github.com/ProbableTrain/MapGenerator) does this in TypeScript. Its [notes](https://github.com/ProbableTrain/MapGenerator/blob/master/docs/algorithmoverview.md) name what went wrong:

| Its problem | Here |
|---|---|
| Streets are thinned to fewer points before crossings are found, which breaks T-junctions; it hides this by making streets a little longer | Crossings are recorded while tracing, and a street is thinned only between them |
| Blocks are found by always turning right, which fails at dead ends | Dead ends are cut back first, then blocks are found |
| Blocks are shrunk and halved across the longest edge, "still an area of development" | Plots after Vanegas, see below |
| All in one thread, so the page freezes | In the worker that all layouts use |

**Licence.** It is LGPL-3 and this repository is Apache-2.0. Nothing may be copied from it. The code is to be written from the paper and this page.

### Plots

Vanegas and others 2012, [Procedural Generation of Parcels in Urban Modeling](https://www.cs.purdue.edu/cgvlab/papers/aliaga/eg2012.pdf), cut blocks in two ways, and compare both with real cities:

| Way | Good for | Needs |
|---|---|---|
| Strips along the streets, from the straight skeleton of the block | Rows of houses, every plot on a street | A straight skeleton; they use the CGAL library |
| Halves: cut across the box around the block, again and again | Regular blocks, offices, towers | Only cutting by a line |

They found halves to be more robust, and stable when a block is changed: only plots near the change move. The random numbers for both halves are drawn before either is cut, which keeps the rest as it was. All plots of their examples took under 3 seconds, and one block 1 to 10 ms.

Halves are used here, with their rule that turns the cut where a plot would lose its street. For blocks of low houses, a strip along each side as in [cells](towns-cells.md#4-plots) is enough where the block is convex.

### Buildings

Floors and bays are worked out in the shader, as for [growth](towns-growth.md#buildings). For glass fronts, [interior mapping](https://www.proun-game.com/Oogst3D/CODING/InteriorMapping/InteriorMapping.pdf) by van Dongen 2008 can show rooms behind windows without geometry, by following the view into a grid of rooms. It is left for later, as it matters only from close by.

### Set aside

| Idea | Why not |
|---|---|
| Growing streets as a plant grows, after Parish and Müller 2001 | The usual choice for years, but hard to steer: a change gives another city. Chen names this as the reason for the field |
| Cutting the outline into smaller and smaller parts, after [Yang and others 2013](https://archive.ymsc.tsinghua.edu.cn/pacm_download/42/456-urbanPattern_siga13.pdf) | Better residential blocks, at the cost of solving for a smoother field and a store of templates |
| Learned from real maps | Needs data and a model in the browser |
| A straight skeleton | Hard to write robustly, and halves are enough |

## What the engine has today

What matters to all layouts is in [growth](towns-growth.md#what-the-engine-has-today). A city also meets these:

| Part | Limit | A 2 km city |
|---|---|---|
| Segments of curves in a terrain tile (`src/vector/shape.ts`) | 1,792, the rest is left out without a word | up to 6,210 |
| Road meshes around the camera (`src/roads/index.ts`) | 1,024, the nearest | 945 for streets and junctions, before guardrails |
| Draw calls for roads | one for each mesh in view | several hundred |
| Joining roads (`src/roads/join.ts`) | 64 changes a call | at the gates, and at every street that meets a road drawn by hand: some 25 along one that crosses the city. It is called until nothing is left to join |

The city measured is round, 2 km across, with blocks of 120 × 80 m on level ground: 61.4 km of streets, in 616 sections with 329 junctions.

### Segments by size of tile

Measured with the engine's own `Network` and `pack`, for the tile at the city's middle:

| Tile | All streets, as today | All, in steps of up to 30 m | Main streets, as today | Main streets, in steps of up to 30 m |
|---|---|---|---|---|
| 194 m | 670 | 258 | 280 | 76 |
| 388 m | **2,294** | 868 | 680 | 212 |
| 776 m | **6,210** | **2,980** | **2,060** | 762 |
| 1,553 m | **5,522** | **3,696** | 1,536 | 768 |
| 3,105 m | **1,841** | **1,848** | 512 | 384 |

Bold is over the limit. Main streets are 360 × 400 m apart, which is every third and every fifth. Neither change is enough alone. Together they fit: all streets up to tiles of 388 m, and main streets alone from 776 m, with at most 868 segments. Streets that bend have more points, so a real city will count higher.

## The layout

### 1. The field

On a grid over the outline: height, slope and water, then the sum of the fields above. The outline, shores and roads drawn by hand are boundaries. The height field gets stronger with slope, so that a flat town is a clean grid and a hilly one bends.

### 2. Main streets

Traced from the gates first, then from the middle, at the chosen distance. Gates are where roads drawn by hand enter. They become curves with few points and a wide profile. They cross water, with a bridge, only where the way across is short.

### 3. Side streets

Each area between main streets is filled at the size of a block. A line that comes too close to another is ended on it. Some sections are removed at random, which joins blocks and breaks up long straight streets.

### 4. Clean-up

In this order, until nothing changes:

1. Merge crossings closer than 15 m.
2. Cut back dead ends shorter than half a block.
3. Join blocks that are too small, thin or sharp to a neighbour, by removing the side street between them.
4. Move crossings whose arms are less than 25° apart, or they become forks.

### 5. Blocks and plots

Each closed face of the street graph is a block, shrunk by its streets and a pavement. Some become parks. The rest are cut into plots by halves. A plot keeps the seed of its place in that cutting, so that its building stays when a block nearby changes.

### 6. Buildings

Height follows the distance to the middle, with a random part: towers at the centre, then blocks of middle height, then low houses. A plot that is too narrow for its height gets a lower building.

### Settings

| Row | Range | Town | City |
|---|---|---|---|
| Pattern | from grid to rings | 0.2 | 0.3 |
| Winding | 0 to 1 | 0.3 | 0.05 |
| Follow slope | 0 to 1 | 0.6 | 0.4 |
| Follow outline and shore | 0 to 1 | 0.4 | 0.5 |
| Direction of the grid | 0 to 90° | from the nearest road | from the nearest road |
| Main streets apart | 150 to 600 m | 250 | 400 |
| Block length, width | 40 to 250 m | 100, 60 | 120, 80 |
| Plot width | 8 to 60 m | 16 | 30 |
| Setback | 0 to 15 m | 5 | 1 |
| Storeys at the edge, at the centre | 1 to 60 | 1, 4 | 3, 30 |
| Parks | 0 to 0.3 | 0.08 | 0.06 |
| Filled | 0 to 1 | 0.8 | 0.95 |

These are first guesses, to be tuned by looking.

## Raising the limits

This is one commit before the layout, so that it can be measured with roads alone.

### Distant tiles

1. **Longer steps.** A road is built in steps of at most 10 m, though a city street is straight. Streets of a town get up to 30 m; a bend still gets as many points as it needs. The height of a street then follows the ground less closely, which has to be looked at on slopes.
2. **Side streets only up close.** Curves of a town say whether they are main or side streets. Tiles of 776 m and more pack main streets only.
3. **Colour in their place.** There the city's outline is packed as one area that gives the ground a mix of paving, roofs and green, by how dense the city is. Today's areas for lakes and islands have the room for this.

A side street that is not packed does not cut the ground either. Where it runs in a cutting the land would jump between two levels of detail, so side streets are kept close to the ground, and a plot that would need more is left empty.

Raising the 1,792 itself is the last resort. The buffer is 102 KB for each tile made, uploads are kept small for Safari, and each sample of a tile goes through every segment.

### Road meshes

Streets and junctions of a town are built as today, then joined into one mesh for each square of 128 m, once they are at rest. The city's 945 meshes become about 250, and fewer draws. A street that is edited gets its own mesh again until the edit rests.

### Memory and time

| Part | Guess for a 2 km city |
|---|---|
| Buildings | 3,000 to 6,000, under 300 KB |
| Road meshes | to be measured; each vertex is 52 bytes |
| Making the layout | seconds, in the worker |
| Adding the streets | about a second of work on the main thread if done at once, so it is spread over frames |

The last one comes from 104 streets taking 165 ms ([measured](towns-growth.md#measured-for-this-plan)) and is why streets are to be built with the generator that long rivers already use (`Network.building`).

## Modern buildings

| Kind | Footprint | Storeys | Roof |
|---|---|---|---|
| Tower | 20–40 m a side, on a wider base | 12 to 60 | flat, with plant rooms |
| Block of flats or offices | plot, less setback | 4 to 12 | flat, with a parapet |
| Row of shops | plot width × 12–20 m | 2 to 4 | flat |
| House | 8–14 × 8–14 m | 1 to 2 | low, from the rural set |

New in the shader: glass fronts with a grid of frames, bands of windows, balconies, and a ground floor of its own. New in the mesh: a stepped shape, as up to three boxes.

A tower of 200 m casts a long shadow. The shadow maps reach 3 km around the camera and take what lies within 4 km of it along the light, so such a shadow fits.

## Cases to handle

The cases in [growth](towns-growth.md#cases-to-handle) hold here too. In addition:

| Case | What happens |
|---|---|
| The field is zero, as at the middle of rings | A square or roundabout block. Streets end at its edge |
| A lake or river inside | Streets follow the shore. Blocks that are cut by water lose that part |
| Roads drawn by hand cross the city | They are main streets, and split blocks. The streets that meet them cut them, and they are [mended](towns-growth.md#roads-that-a-town-cuts) when the city is made again |
| The outline is much larger than 2 km | It is made if the count of segments fits, else refused with a message |
| Outline too small for two main streets | Side streets only |
| A steep part | Streets there are fewer, and plots stay empty |

## Not in it

- Painting the field, and more than one centre.
- Motorways, overpasses, roundabouts, tunnels, traffic lights and crossings. The engine's roads have none of these.
- Rooms behind windows, and lights at night.
- Traffic and people.
- Everything that [growth](towns-growth.md#not-in-it) leaves out.

## Work

One pull request, `feat/towns-street-field`, after cells are merged.

| Commit | Files | Lines |
|---|---|---|
| `perf(roads): room for a city's streets` | `src/vector/network.ts`, `shape.ts`, `src/planet/features.wgsl`, `src/roads/index.ts` | 450 |
| `feat(towns): lay out streets along a field` | `src/towns/field.ts`, `trace.ts` | 450 |
| `feat(towns): blocks and plots` | `src/towns/blocks.ts`, `polygon.ts` | 500 |
| `feat(towns): modern buildings` | `src/towns/buildings.ts`, `buildings.wgsl` | 300 |
| `docs(towns): cities` | `docs/reference/`, `docs/how-to/` | 100 |

About 1,800 lines and 1.5 to 2.5 million tokens. The first commit has the most risk: if it cannot be made to fit, the layout still lands, with the size of the other two.

## Checks

| What | How |
|---|---|
| Every commit | `bun run check` |
| Roads as they were | The bush plane game's airfields and one hand-drawn mountain road, before and after the first commit |
| The limit | The table of segments above, again, all under 1,792 |
| Distance | A flight away from the city, from street level to 10 km: no street appears or vanishes at once, and the ground does not jump |
| Shapes | 10 seeds in a script: no crossing without a node, no plot without a street, no block left open |
| Looks | One place before and after: a street, a park, the skyline from 3 km |
| Land | A shore, a river through the city, and a hillside |
| The other layouts | The same towns as before, for the same seeds |
| Cost | GPU time and memory in Chrome and Safari, over the centre: 7 ms a frame, 2.5 GB. The longest frame while the city is made |

## Sources

- Chen, Esch, Wonka, Müller, Zhang 2008, [Interactive Procedural Street Modeling](https://web.engr.oregonstate.edu/~zhange/images/street_sig08.pdf), ACM Transactions on Graphics 27
- Vanegas, Kelly, Weber, Halatsch, Aliaga, Müller 2012, [Procedural Generation of Parcels in Urban Modeling](https://www.cs.purdue.edu/cgvlab/papers/aliaga/eg2012.pdf), Computer Graphics Forum 31
- [MapGenerator](https://github.com/ProbableTrain/MapGenerator) and its notes, LGPL-3
- Parish and Müller 2001, [Procedural Modeling of Cities](https://cgl.ethz.ch/Downloads/Publications/Papers/2001/p_Par01.pdf). Known here from the papers above
- Yang and others 2013, [Urban Pattern: Layout Design by Hierarchical Domain Splitting](https://archive.ymsc.tsinghua.edu.cn/pacm_download/42/456-urbanPattern_siga13.pdf). Read in part
- van Dongen 2008, [Interior Mapping](https://www.proun-game.com/Oogst3D/CODING/InteriorMapping/InteriorMapping.pdf). Read in part
