# Rivers and lakes

Rivers and lakes are splines that are generated per region or drawn by hand, given water levels, cut into the ground, and drawn as animated surfaces that can freeze. The network is in `src/vector/`, the drawing and ice in `src/rivers/`, the bed cutting also in `src/planet/features.wgsl`.

Why levels are solved this way: [water levels](../explanation/water-levels.md).

![A river winding through a valley](../images/river-course.webp)
*A generated river and its carved channel.*

## Where each property is decided

| Property | Decided in |
|---|---|
| Course | Generated: `src/vector/procedural.ts` `generateBasin`. Hand-made: the editor, stored through `src/vector/index.ts` |
| Width | Generated: `generateBasin` (from drained area). Hand-made: the editor's width |
| Bank width | Generated: `basinFootprint`, widened by `Network.slope`. Hand-made: the editor's bank width |
| Depth | `src/vector/network.ts` `channelDepth` (rivers); `src/vector/shape.ts` and `src/rivers/flow.ts` `lakeDepth` (lakes) |
| Water level | `src/vector/network.ts` `Network.solving` (rivers), `Network.areaLevel` and `generateBasin` (lakes); again on painted ground in `src/vector/relevel.ts` |
| Volume flow | `Network.solving` |
| Speed | Mean: `src/rivers/mesh.ts` `riverMesh`. Local velocity: `src/rivers/flow.ts` `Flow.velocity` |
| Foam | `src/rivers/mesh.ts` (amount), `src/rivers/rivers.wgsl` (pattern) |
| Ice | `src/rivers/ice.ts` (walking, simulators), `src/rivers/ice.wgsl` (picture) |

## What it does

![A river splitting into two arms](../images/river-fork.webp)
*A fork: the arms share one level until they separate.*

![Rapids with white water](../images/river-rapids.webp)
*White water where a fast river falls steeply.*

![The shore of a lake](../images/lake-shore.webp)
*A lake with its bed visible in the shallows.*

![A frozen lake](../images/lake-ice.webp)
*Lake ice with cracks and wind-swept snow.*

![A partly frozen river](../images/river-ice.webp)
*A river freezes from its shallows; fast water stays open.*

| Feature | What you see | Controls |
|---|---|---|
| Generated network | Rivers from hills to the sea or to a hollow, with junctions, lakes and islands | Planet seed and biome |
| Hand-made rivers, lakes, islands | Same behaviour as generated ones | [Editor](editor.md): river defaults 30 m wide, 20 m banks; lakes and islands 30 m banks; island height 2 m unless set. See [draw roads and rivers](../how-to/draw-roads-and-rivers.md) |
| Carved beds | Parabolic river channels, lake basins down to 6 m, gentle banks | Width, level, terrain |
| Moving water | Ripples and waves that follow the current around bends and islands | Flow; stops with the planet's clock |
| Still water | The [ocean's](ocean.md) wind waves, which move a lake's surface near the camera: short and steep, with a few whitecaps in strong wind. Things that float ride them | The wind at the camera |
| White water | Foam on fast, steep reaches | Slope and speed |
| Reflections | Sky, clouds and sun | Time of day, weather |
| Ice | Freezing from shallows; thick ice can be walked on | Air temperature, depth, flow |
| Distant water | Thin lines and tints out to the horizon | Camera altitude |

There is no river slider. The **Temperature** setting of the weather moves the freezing line.

## Generation (`src/vector/procedural.ts`)

Each cube face is divided into 256 × 256 **basins**, about 50 km across. A basin's water never leaves it, so a basin depends only on the planet seed and its address. A worker (`src/vector/worker.ts`) generates one at a time and hands it over without a copy (`src/vector/post.ts`).

1. Sample the unpainted terrain on a jittered 128 × 128 grid. A basin that is all sea is empty.
2. **Priority flood** from the sea, or from the lowest point of a landlocked basin, giving each sample a downhill neighbour.
3. Hollows deeper than the local `sink` depth and of at least 30 samples become **sinks** where rivers end; routing is repeated, up to four passes.
4. Accumulate drained area. A **river** starts where it reaches 3·10⁶ m² × `source`, with ground at least 40 m high upstream. It then continues downstream to the sea or its end.
5. **Lakes** form at sinks and in some hollows deeper than `depth`, with probability `lakes`. The level is the spill height, at most 25 m above the bottom; at a sink, 2 to 8 m above it.
6. **Lake outlines** are contours of the grid, smoothed, roughened with bays and 250 m and 90 m noise, and held at least 20 m inside the basin. The surface is at most 1 m above the lower quartile of the shore, and at least 0 m. The bank is 30 to 300 m, wider where the land around is higher.
7. **Rivers** are chains of samples between sources, junctions, lakes and the sea, bent randomly between samples and made into Bezier splines. Width = min(220, 2 + 3√A) m, A the drained area in km² at the middle of the chain.
8. Half of the reaches at least 35 m wide with enough points get an **island**.
9. Levels and flows are solved, and footprints widened.
10. [Cities](cities.md#sites-settlets-sitests) are placed along the water, and [roads](cities.md#roads-roadsts) laid between them.

Rules by biome (mixed by biome weight at each sample):

| Biome | `source` | `lakes` | `depth` m | `cells` (smallest lake, samples) | `sink` m |
|---|---|---|---|---|---|
| Rainforest | 0.6 | 0.3 | 10 | 8 | 110 |
| Savanna | 2.5 | 0.02 | 8 | 10 | 70 |
| Desert | 80 | 0.01 | 10 | 8 | 50 |
| Shrubland | 3 | 0.05 | 8 | 8 | 38 |
| Steppe | 4 | 0.02 | 8 | 8 | 60 |
| Temperate forest | 1 | 0.35 | 5 | 5 | 70 |
| Wetland | 0.8 | 0.95 | 0.5 | 3 | 40 |
| Boreal forest | 1 | 0.85 | 1.5 | 3 | 48 |
| Tundra | 1.3 | 0.5 | 2 | 3 | 48 |
| Alpine | 0.35 | 0.35 | 6 | 5 | 70 |

Basins near the start place use an earlier rule set based on moisture, the base terrain, and 80 m for the hill height.

**Loading** (`src/vector/index.ts`): basins within three times the camera altitude, clamped to 60 to 150 km, are loaded; none above 100 km. Above 8 km altitude only rivers at least 12 m wide are kept, above 30 km at least 40 m; lakes must be eight times wider than that. Distant basins are unloaded unless edited.

## The spline network

After Bruneton and Neyret 2008, "Real-time rendering and editing of vector-based terrains": a graph of nodes, Bezier curves (rivers run from `from` to `to`) and closed areas (lakes and islands).

`Network.building` refines each curve by de Casteljau subdivision (within 0.4 m, steps of 10 to 32 m) and samples the ground under it:

- A river is 0.8 m below the ground.
- Where the land 10 m beyond a bank is lower, the water is at most 1.5 m above it.
- The profile is averaged over 120 m each side, shrinking to nothing at the ends.

Levels, lengths and flows are computed on whole curves, as in the paper, never on clipped pieces.

Where it departs from the paper: the network lives on a sphere; features are kept in one bucket per basin and clipped per terrain tile, not stored in a quadtree of clipped copies; beds are computed per height sample from a list of segments, not rasterised into footprint textures; and lakes, junctions and buried reaches follow the rules below.

## Levels and flow

`Network.solving` recomputes the changed curves and everything their change reaches.

- A river **never rises** downstream. Its natural level is the running minimum of the smoothed ground, at least 0 m.
- A **lake is level**. It is lowered to a river that arrives below it, and to the land where a river leaves it. A river arriving above cuts down to the lake before the shore.
- At a **junction**, the widest arriving and widest leaving river form the main river (flow, then id, break ties). A tributary is down at the main river's surface where it enters its channel. A distributary follows that surface until it has left the channel. An arm that returns within 400 m stays down.
- Extra cuts are taken upstream at a slope of 0.02 (`APPROACH_SLOPE`).
- **Flow:** a source gets 0.6 m/s × 2/3 × width × depth. At a junction flow is conserved and split in proportion to width × depth (Yu et al. 2009, section 4.1).

Depth of a river in mid-channel is min(6, 0.2 + 0.25√width) m.

`Network.slope` then widens the footprint where the river is in a cut: three metres of bank per metre of cut, at most 120 m each side.

**Hand-made and painted ground** (`src/vector/relevel.ts`): a lake's level is the lower quartile of its shore minus 0.5 m, and comes down with shore that paint lowers. An island stands at the level of the river or lake around it, or of the sea. When the ground is painted, the affected basin group is solved again from its unpainted state, about 1 ms per frame, starting 150 ms after the last paint. A river more than 40 m deeper than the land allows (from raised ground) is **buried**: it is neither carved nor drawn there. A lake drawn down that far is buried too.

## The bed (`src/vector/shape.ts`, `src/planet/features.wgsl`)

The terrain height is z = b·ze + (1 − b)·zo, with ze the enforced height, zo the raw one and b the blend, combined by maximum (Bruneton and Neyret, section 5.2). The two files hold the same formulas, one for the CPU and one for tiles.

| Feature | Enforced height | Blend |
|---|---|---|
| River, inside the channel | level − depth·(1 − q²), q the distance from the centre over the half width | 1 |
| River, outside | rises to at most 0.5 m above the level | fades to 0 at the footprint edge; 0 where the river reaches sea level |
| Lake, inside | level − 6·t(2 − t), t = distance from shore / 40 m | 1 |
| Lake, outside | level + min(0.5, 0.3·s), s the distance | fades to 0 across the bank |
| Island | above water rises to its height over 10 m per metre of height; below falls 0.3 m per metre | replaces the ground where higher |

The bed is never above the channel or lake floor. Channels are padded by a sample diagonal (√2 × spacing), and on the finest tiles modified heights pass a 3 × 3 filter. A river with a half width under the sample spacing only tints the ground; under an eighth of the spacing in full width it is left out.

## The surface (`src/rivers/index.ts`, `mesh.ts`, `lakes.ts`)

One mesh per river curve or lake, built on the CPU for water near the camera. A lake within 600 m is drawn as a grid in its place, whose vertices the waves move.

- **Rivers:** a strip along the spline with seven columns across (three from far off). The outer columns reach under the banks. The ends are rounded. The inner side of a sharp bend is narrowed so the strip does not fold.
- **Lakes, far:** the outline is triangulated by ear clipping, pushed up to 3 m under the bank, and subdivided towards the shore and river mouths. Vertex depths are averaged over 10 m.
- **Lakes, near** (`lakes.ts`, after Strugar 2009, "Continuous distance-dependent level of detail"): a quadtree of 32 × 32 grids in the plane that touches the lake at its middle. The finest vertices are 0.25 m apart, up to some 30 m from the camera, and the spacing doubles with the distance, as the sea's grows; odd vertices move onto the coarser grid before the next level takes over, so there are no cracks. A map of each such lake, 512 texels a side and drawn once (`lakemap.wgsl`), holds the distance inside the shore, islands' shores included, and the depth of the rivers that run in. The water reaches 0.5 m past the outline. At most 16 lakes at once, the nearest, are drawn so; one map is drawn a frame.
- **Overlaps:** each mesh samples the water around it. Depth is the deepest of the overlapping waters, and a surface over lower water comes down to it. A depth prepass draws one surface per pixel, the deeper winning. Inside the outline of a lake drawn with waves, only the lake is drawn; elsewhere, up to 2.5 m of lake depth both a river and the lake are, and past 4 m only the lake.
- Meshes are rebuilt when a neighbour changes or the camera comes much closer, at most 2 ms per frame, nearest and largest first, up to 1024.

The mesh vertex shader keeps a river at least 1.4 pixels wide and reduces its alpha to match. The fragment fades out at the edges of the water and where the river reaches sea level, where the [ocean](ocean.md) takes over.

## Flow and waves

After Yu, Neyret, Bruneton and Holzschuch 2009, "Scalable real-time animation of rivers".

**Velocity** (`src/rivers/flow.ts`, paper sections 4 and 7). A stream function ψ is constant on each bank; the difference between the banks is the volume flow. Inside, ψ is the weighted mean of nearby bank values, with weight d^−1.2 · f(1 − d/s), f(t) = 6t⁵ − 15t⁴ + 10t³, and s twice the channel width. Islands take the ψ of their centre. Velocity is the curl of ψ divided by depth, as the paper suggests in its discussion, limited to 5 m/s. Lakes do not move. The field covers 3 km around the camera.

Departures: bounding spheres instead of a segment quadtree; a field around the camera instead of one per terrain quad.

**Particles** (`src/rivers/particles.ts`, paper section 5.1). Points with a minimum spacing on screen, max(8 px, screen height / 24), carry wave sprites and move with the water. Boundary sampling (Dunbar and Humphreys 2006) fills holes. Sprites fade in and out over 0.6 s. There are at most 4096, only when the camera is under 1500 m above the ground.

Departures: a new particle's position comes from intersecting its view ray with the water, not from reading back a position buffer; a particle gives way only when another is within 0.75 of the spacing.

**Sprites** (`sprites.ts`, `bin.wgsl`, `rivers.wgsl`, paper section 5.2). A compute pass lists up to 12 sprites per screen cell, oldest first. The shader blends their **slopes** and divides by the root of the summed squared weights, so that overlapping does not flatten the waves. The paper blends heights with a normalised mean.

**Wave textures** (`waves.ts`, `waves.wgsl`): two 128 × 128 layers of 32 waves each (after Tessendorf 2004).

| Layer | Tile | Mean square slope | Behaviour |
|---|---|---|---|
| Flow ripples | 5 m | 0.007 | Carried by the current |
| Wind waves | 11 m | 0.008 | Travel; repeat every 64 s |

The wind waves of the sprites' texture point as for a wind from the west; they do not follow the weather's wind.

**Still water.** Where water moves slower than 0.6 m/s or no sprite reaches, it has the waves of the [ocean's](ocean.md) simulation (fully below 0.1 m/s): grids 2 to 4, so nothing longer than about 43 m and no swell. They are shaded by the sea's own code (`ocean_water`), with whitecaps in water from 0.3 to 2 m deep and up and no shore wash.

On a lake they also move the surface, height and sideways chop, and so do the wakes and splashes of [hulls](../how-to/make-waves.md) (`ocean_lake`, `ocean_wakeRise`). The waves fall to nothing at the shore (tanh(2πd/4 m), d the depth of the lake's bed by the distance from the shore), and fade out between 390 and 600 m from the camera. Where ice forms, the surface stays flat at the lake's level. A river is level, whatever its speed. A lake's level may lie anywhere above the sea: the waves are simulated by the camera's height over the water.

The camera's sea over a lake has a fetch of 2 km:

| Wind | Significant height | Period | Length |
|---|---|---|---|
| Calm to 4 m/s | 10 cm | 1.25 s | 2.4 m |
| 8 m/s | 19 cm | 1.6 s | 3.9 m |
| 15 m/s | 34 cm | 1.9 s | 5.9 m |
| 20 m/s | 60 cm | 2.6 s | 10 m |

## Rapids and foam

The mean speed of a curve is flow / (0.67 × depth × width). At each point, the amount of foam is

smoothstep(0.012, 0.08, slope) × smoothstep(0.6, 2.5, speed)

faded to zero within one to four half widths of the curve's ends, and in lakes. The shader shows it only on the steeper parts of the waves. There is no spray and no waterfall geometry: a fall is a steep surface.

## Reflections and colour (`rivers.wgsl`)

Rivers and lakes use the sea's `shade_water` (`src/sky/lighting.wgsl`): Fresnel reflection of the sky and clouds, sun glitter and shadowed light. Land and trees are not reflected. Waves too small to draw widen the reflection. The bed shows through, attenuated by 0.75 per metre along the refracted path. The water's own colour is that of much deeper water, so that shallow inland water does not look like a sunlit lagoon. Raindrop rings are not drawn on these surfaces.

## Ice

**Rule** (`src/rivers/ice.ts`, the same in `ice.wgsl`):

- frost = −T − 5·speed − 20·foam, in degrees; T is the day's mean air temperature (°C) at the water's height, speed in m/s.
- excess = frost − 0.5 − 3.5·(0.55·min(1, depth / 4 m) + 0.45·patch), patch from noise 220 m and 55 m across, 0 to 1.
- Ice cover = smoothstep(0, 0.4, excess).
- Ice **carries a walker** where excess > 1.5.

So still shallow water starts to freeze below −0.5 °C, the latest spot is covered at −4.4 °C, and each m/s of current needs 5 °C more.

**Look** (`ice_surface`): clear dark ice with the bed showing where thin, turning grey-white where thick; frozen-in patches, cracks near the camera, a ragged edge at open water, and lying snow partly swept bare by the wind. Fine detail fades to its mean with distance.

**Walking:** ice that carries is ground for the walking camera (`src/nav/index.ts`, via `Rivers.iceAt`). Thinner ice does not hold.

**Simulators:** `Sample.ice` is the share under ice, 0 to 1. See the [simulator API](simulator-api.md) for `Sample.surface`. `Rivers.iceAt` knows only the water that is currently selected for drawing around the camera.

## Distant rivers

- Meshes: a river narrower than 0.0004 × altitude, or further than 2500 times its width, gets none. Above 100 km altitude no water is drawn.
- Terrain tiles (`src/planet/terrain.wgsl` `features_surface`): water too thin to carve is a tint; on tiles with 4 to 24 m spacing and beyond, the bed itself turns water-coloured, so a river shows even where its surface does not.
- Trees and snow are left off water.
- Frozen water seen from far (pixels over 0.5 to 2 m) is a plain ice colour (`src/terrain/terrain.wgsl` `FAR_ICE`), from −3.5 to −5.5 °C.

## Interfaces

`VectorFeatures` (`src/vector/types.ts`): `curvesNear`, `areasNear`, `curvesAt`, `node`, `addNode`, `moveNode`, `addCurve`, `updateCurve`, `addArea`, `updateArea`, `remove`, `onChange`, `version`. Positions are unit directions; lengths are metres.

| Resolved field | Unit and meaning |
|---|---|
| `ResolvedCurve.u` | m along the curve, per point |
| `ResolvedCurve.z` | Water level, m above sea level, per point |
| `ResolvedCurve.depth` | m in mid-channel |
| `ResolvedCurve.flow` | m³/s |
| `ResolvedCurve.buried` | Points under the land |
| `ResolvedArea.z` | Lake level, or the water level around an island, m |

`Vectors` adds `waterAt(dir)` (inland water level or −Infinity), `shape`, `snapshot` for workers (`src/vector/snapshot.ts`), `edits` and `restore`.

`Rivers` (`src/rivers/index.ts`): `update(view, width, height, dt, encoder)`, `draw(pass)`, `iceAt(dir)`, `settled`, `gpuBytes`.

**Saved** (`src/vector/section.ts`, section `features`): only hand-changed features, with their solved levels, flows and lake shores, so they load unchanged. See [world files](world-files.md).

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 256 | per face side | Basins | `src/vector/procedural.ts` `BASINS` |
| 3·10⁶ | m² | Drained area that starts a river | `procedural.ts` `SOURCE_AREA` |
| 25 | m | Deepest generated lake level above its bottom | `procedural.ts` `LAKE_MAX_DEPTH` |
| 1.5 | m | Water above the land beside it | `src/vector/network.ts` `BANK_DROP` |
| 0.02 | | Extra slope of a cut approach | `network.ts` `APPROACH_SLOPE` |
| 0.6 | m/s | Speed at a source | `network.ts` `SOURCE_SPEED` |
| 40 | m | Deepest open cut before burying | `network.ts` `MAX_CUT` |
| 6, 40 | m | Lake depth and shelf width | `src/vector/shape.ts` |
| 1.2 | | Bank exponent of the flow | `src/rivers/flow.ts` `POWER` |
| 0.6 | s | Sprite fade | `src/rivers/particles.ts` `FADE` |
| 5, 20 | degrees | Frost held off per m/s, and by white water | `src/rivers/ice.ts` |
| 0.75 | 1/m | Light lost in inland water | `src/rivers/rivers.wgsl` `EXTINCTION` |

A terrain tile holds at most 2048 segments and 128 areas (`src/vector/shape.ts`).

## Cost

Frame cost has not been measured here. The maps of the near lakes take 16 MB. CPU work is budgeted per frame: 2 ms for meshes, 1 ms for flow boundary values, 1 ms for re-levelling.

## Limits

- No river crosses a basin border, so none is longer than a basin allows.
- Flow is steady. No floods, seasons, seepage or evaporation.
- Rivers are flat: their waves are normals only.
- Lakes further than 600 m from the camera are flat, and so is what floats on them. A seventeenth lake within 600 m is drawn flat too, although what floats on it rides its waves.
- One wind sea for all water in view, the camera's: no calm strip under the upwind shore.
- Speed is one section mean per curve for foam and ice; only the drawn motion varies across the channel.
- Simulators see rivers as level and still; lakes have their waves, none under ice.
- No terrain reflections, no refraction distortion of the bed.
- Distant terrain may be too coarse to carve a channel.
