# Terrain in depth

Terra's ground has no stored heightmap. Height, temperature, moisture and biome are functions of a direction from the planet's centre, evaluated on the GPU to make tiles and on the CPU for collision. Only painted values and drawn features are stored. This page follows that function from continents to the pixels on screen.

## What you see

The maps are 2048 × 1024 equirectangular images with longitude −180° at the left and north at the top. One pixel is about 20 km at the equator, so dunes, gullies and most landforms are too small to appear. Areas near the top and bottom are stretched sideways. The maps sample the CPU functions of Terra (terrain seed 1) with nothing painted or drawn (`scripts/render-maps.ts`, `docs/images/map-stats.json`).

### Elevation

![Global elevation map of Terra: hill-shaded continents on a blue sea floor.](../images/map-elevation.webp)

Blue is below sea level, darker when deeper. Green, tan, brown and white are increasingly high land. The colour scale is not linear, and the hill shading exaggerates slopes.

| Measure | Value |
| --- | --- |
| Land share of the area | 38.5 % |
| Lowest and highest sample | −5,963 m and 8,597 m |
| Mean land height | 838 m |
| Mean sea floor height | −2,541 m |

White ranges form chains inside the continents, because the mountain mask is zero at the coast.

### Biomes

![Global biome map: tundra near the poles, then boreal forest, and savanna, desert and forest nearer the equator.](../images/map-biomes.webp)

Each land pixel shows the biome with the largest share there; the ground itself blends several. Tundra covers the high latitudes, boreal forest borders it, and white alpine ground follows the mountains. Shares of land area, counting every biome's weight:

| tundra | desert | savanna | alpine | boreal | rainforest | temperate forest | steppe | shrubland | wetland |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 16.5 % | 13.5 % | 13.1 % | 12.3 % | 10.7 % | 9.8 % | 8.4 % | 6.8 % | 5.1 % | 3.9 % |

### Temperature

![Global temperature map: warm equatorial band, cold poles, cold spots on mountains; black coastlines.](../images/map-temperature.webp)

Black lines are coasts. The bands are latitude, the speckle is noise, and the cold patches inside warm bands are high ground. Temperature is the yearly mean: it has no season, hour or weather in it. The global mean is 11.6 °C and the land mean 7.7 °C.

### Moisture

![Global moisture map: blue wet areas and brown dry areas in a noisy pattern; black coastlines.](../images/map-moisture.webp)

Brown is dry and blue is wet, on a scale from 0 to 1. Noise dominates the picture. The latitude terms show as a wetter equator and drier belts near 26°. Sea pixels are sampled at height 0, where the lowland term adds its full 0.2, which makes the sea wetter than it would otherwise be. The global mean is 0.59 and the land mean 0.48.

## The model, step by step

### 1. Noise on a sphere

Every field is built from 3D gradient noise evaluated at metre coordinates on the sea-level sphere. Sampling in 3D means there is no projection seam and no pinching at the poles. There are 46 octaves, each with its own wavelength, hash seed and shift (`src/planet/terrain.ts`, `src/planet/noise.ts`):

| Group | Octaves | Wavelengths |
| --- | --- | --- |
| Domain warp | 2 × 3 | 524 km, 66 km |
| Continent | 7 | 4,194 km to 66 km |
| Mountain and hill masks | 3 | 2,097 km, 524 km, 262 km |
| Mountain ridges | 7 | 131 km to 2 km |
| Detail | 15 | 32 km to 2 m |
| Climate | 7 | 1,049 km to 256 m, each a quarter of the one before |

### 2. Continents

The point is first moved by the warp noise, which bends coastlines and ranges so they do not follow the noise lattice. All later noise except climate uses the moved point.

```
p' = p + 60,000·noise3(p, 524 km) + 8,000·noise3(p, 66 km)        [m]
c  = Σ 0.6^i · noise(p', 4,194 km / 2^i),   i = 0..6
d  = c − sea
```

`sea` is the value of `c` at the 60th percentile over 4,096 points spread evenly on the sphere (a Fibonacci spiral). So about 40 % of the sphere has `d > 0` for any seed. The base height is a different curve on each side of the coast:

```
d > 0:  base =  150·clamp(10d) + 1800·d
d ≤ 0:  base = −150·clamp(−20d) − 3800·smoothstep(0.02, 0.55, −d) + 1500·d
```

The first term makes a step at the shore; the second term under water drops the ground to an ocean floor.

### 3. Mountains

Ranges follow the zero line of one noise, `A`, and a second noise, `B`, switches them on and off along it:

```
mountain = smoothstep(0, 0.3, d)
         · smoothstep(0.45, 1, 1 − |2.2·A|)
         · smoothstep(−0.25, 0.25, B)
```

The height inside the mask is a ridged multifractal over seven octaves. Folding noise around zero produces sharp crests, and the weight carried from one octave to the next puts fine ridges mostly on existing ridges:

```
amplitude = 3200, weight = 1
for each octave from 131 km down to 2 km:
    r = max(1 − |2n|, 0)
    v = r² · weight
    ridges += amplitude · v
    weight = clamp(1.7·v)
    amplitude /= 2

h0 = base + mountain · ridges
```

### 4. Climate

```
temperature = 29 − 46·sin²(lat) − 0.0065·max(h, 0)
              + 5·n(262 km) + 3·(n(16 km) + n(1 km))                [°C]

moisture = clamp(0.5 + wet
                 + 0.2  · (1 − smoothstep(20, 450, h))     lowlands are wetter
                 − 0.25 · smoothstep(500, 2800, h)         high ground is drier
                 − 0.22 · exp(−((lat − 0.45) / 0.18)²)     dry belt near 26°
                 + 0.25 · exp(−(lat / 0.2)²))              wet equator

wet = Σ gain·n over the 7 climate octaves,
      gain = 0.7, 0.45, 0.36, 0.3, 0.22, 0.15, 0.1
```

`lat` is in radians and always positive, so the hemispheres follow the same rule. The climate octaves use a fixed seed (7777), so climate does not change with the planet seed (`src/planet/biomes.ts`, `biomes.wgsl`).

### 5. Biomes

Ten weights that sum to 1 are computed from temperature `t`, moisture `m`, height and slope. They are taken in order, and each biome takes its share of what the earlier ones left. All thresholds are `smoothstep` ramps, so borders are gradual.

| Order | Biome | Condition |
| --- | --- | --- |
| 1 | alpine | above 1,100–1,700 m where `t` is under 7–13 °C, or above 2,000–2,700 m, or slope 0.6–1 above 800–1,400 m |
| 2 | wetland | `m` over 0.55–0.65, below 60–140 m, `t` over −6 to −2 °C, slope under 0.08–0.2, in noise patches |
| 3 | tundra | `t` under −7 to −3 °C |
| 4 | boreal forest | `t` under 4–7 °C and `m` over 0.28–0.36; the rest of this cold share is steppe |
| 5 | desert | `m` under 0.24–0.32 |
| 6 | rainforest | `t` over 17–21 °C and `m` over 0.64–0.72 |
| 7 | savanna | the rest of the hot share |
| 8 | temperate forest | mild and `m` over 0.47–0.54 |
| 9 | shrubland | mild, not forest, `t` over 9–12 °C |
| 10 | steppe | what is left |

Within 25 km of the start point all unpainted land is temperate forest, fading to the normal rules at 45 km. This keeps the starting coast, lake and river as they are.

### 6. Roughness, landforms and gullies

The 16 detail octaves add `noise × wavelength` (× 0.6 below 64 m, × 1.2 for the 4 m and 1 m ones), scaled by how rough the place is:

```
rough = 0.006 + 0.05·hills + 0.09·mountain
h = h0 + rough·detail + max(rough, 0.08)·micro        micro: octaves of 16 m and less
```

Biomes scale the octaves of 2 km and shorter, on plains only: rainforest 0.7, savanna 0.25, desert 0.25, shrubland 0.9, steppe 0.3, temperate 1, wetland 0.05, boreal 0.35, tundra 0.12, alpine 1. Land under 25 m away from the coast is pulled up towards 25 m, except where the hill noise is high, so that continents are not covered in puddles.

Then each biome adds its own shapes, weighted by its share (`src/planet/landforms.wgsl`):

- **Hills** (steppe, shrubland, rainforest, temperate) rise from valley floors, which are the zero lines of two noise fields. The lines cross and connect, and relief is only added above them, so water routed over the ground can drain.
- **Placed features** (crescent and star dunes, granite domes, cirques, drumlins, lakes, tundra polygons and ponds) use one jittered point per lattice cell. A shader finds the nearest point by testing 8 cells.
- **Others** are analytic: transverse dunes are a periodic profile with a 34° slip face, mesas are stepped noise, and wetlands are flats at about 1.1 m cut by channels.

On mountains and alpine ground, gullies are then cut. Six octaves from 2 km to 64 m draw stripes running down the current slope. Each octave adds its own slope to the total, and the next follows that new slope, which makes the channels branch. This needs the slope of the noise, which `noise_slope` returns analytically along with the value. It imitates erosion without simulating any water.

Finally heights above 6,000 m are compressed with `6000 + 3000·tanh((h − 6000)/3000)` and clamped to −8,000 to 9,000 m.

### 7. Painting

Painted values change the inputs of the same function:

```
h = h · (1 − calm) + off          calm flattens the natural ground, off raises or lowers it
temperature, moisture             pulled to the painted biome's values, then offset
biome weights                     replaced by the painted share; high ground stays alpine
```

The CPU samples the paint for every vertex of a tile, for the tile's level and its parent's, and uploads it as 11 words per level (`paint-grid.ts`, `paint.wgsl`). The GPU therefore reads the same numbers the CPU uses. Between vertices, height and calm are interpolated with a Catmull-Rom cubic, because linear interpolation would step the slopes. Painted climate is prevented from sinking dry land into the sea. See [Painting](../reference/painting.md).

### 8. Features

Rivers, lakes, islands and roads are vector shapes blended into the height after the terrain function, following Bruneton and Neyret (2008): `z = b·ze + (1 − b)·z`, where `ze` is the feature's height and `b` is 1 on the feature and falls to 0 at its edge. On the GPU the changed vertices are then filtered with a 3 × 3 Gaussian (`src/planet/features.wgsl`).

## GPU and CPU techniques

### Quadtree on a cube

The sphere is split into six cube faces, and each face is a quadtree of tiles `(face, level, x, y)` with 64 × 64 quads each.

| Level | Tile edge at a face centre | Vertex spacing |
| --- | --- | --- |
| 0 | 12,720 km | 199 km |
| 10 | 12.4 km | 194 m |
| 18 | 49 m | 0.76 m |
| 19 | 24 m | 0.38 m |

Each frame the CPU walks the tree from the six roots (`src/terrain/index.ts`, `quadtree.ts`). A tile is dropped if it is beyond the horizon or outside the view, and split if the camera is closer than `split` tile sizes, with `split` between 1.6 and 2. On a living world near the ground, level 19 shows out to 100 m and level 18 out to 500 m: their parents split within those distances, and each coarser level far enough beyond to keep neighbours one level apart. Tiles live in 1024 texture-array layers (512 without level 19) with least-recently-used replacement. At most 6 tiles are produced per frame, coarsest and then nearest first. A missing child is drawn meanwhile as a stand-in: its area of the parent's mesh. When demand nears the slots, `split` is lowered slowly, and after it those reaches.

![Mountains, valleys and lakes seen from 2 km up.](../images/terrain-tiles.webp)

*Many levels of tiles make up this view.*

Culling needs each tile's height range. A compute shader (`bounds.wgsl`) finds it, and the result is read back a few frames later. Until then the parent's range, padded, is used.

### Producing a tile

The producer records one compute pass with these dispatches (`src/planet/producer.ts`, `terrain.wgsl`):

| Entry point | Grid | Result |
| --- | --- | --- |
| `heights` | 73 × 73 | per vertex: height at the tile's spacing and at the parent's |
| `smoothing` | 73 × 73 | 3 × 3 filter near features; skipped without them |
| `mesh` | 69 × 69 | `height` texture: own and parent mesh height |
| `spreading` | 263 × 70 | slow terms interpolated along one axis |
| `detail` | 263 × 263 | the terrain function at 4 samples per quad |
| `shade` | 261 × 261 | `albedo`, `normal` and `cover` textures |

The detail grid has about 13 times as many points as the vertex grid, so it does not recompute everything. Any term with a wavelength of at least 8 vertex spacings is taken from the vertices and interpolated with a cubic, first along one axis and then the other. This applies to tiles whose spacing is 256 m or less.

`shade` takes normals from the detail heights, recomputes climate and biome weights per texel using the real slope, mixes each biome's ground colour, and then adds beaches, rock on steep faces, scree, and snow. Snow depends on temperature, slope, which way a face points and the gully it lies in. So a tile can carry shading detail four times finer than its mesh.

### Level-of-detail filtering and morphing

An octave shorter than about two samples would alias, so each one is faded by the sample spacing `s`:

```
weight = clamp((wavelength / (2·s) − 1) / 0.3)     0 below 2s, 1 from 2.6s
```

Landforms use the same weight. Every vertex computes two heights, one filtered for its own spacing and one for its parent's, and both are stored. The vertex shader blends between them by distance:

```
morph  = clamp((distance − start) / (end − start))
start  = (split + √2 + 0.03) · tile size
end    = split · parent tile size          (= 2·split · tile size)
height = mix(own height, parent mesh height, morph)
```

A vertex that the parent does not have moves onto the parent's triangle edge. At `morph = 1` the two meshes are the same, so splitting and merging do not pop. The √2 in `start` keeps an edge shared with a coarser neighbour from starting to morph early. A tile that arrives late fades in over 15 frames from the parent's shape. Colour, normal and cover textures are blended with the parent's by the same factor. A skirt (5 % of the tile size, at most 5 km) hides any remaining cracks.

### Precision at 6,360 km

Near 6,360,000 m, adjacent `f32` values are 0.5 m apart. The engine never puts a planet-centred position in an `f32`.

- **Noise.** For each of the 46 octaves the CPU computes, in 64-bit, the integer lattice cell and fraction of the tile centre. The shader adds only `local / wavelength`, where `local` is metres from the centre.
- **Directions.** The difference between a vertex's direction and the centre's is computed without subtracting two nearly equal numbers. With `C` the tile centre on the cube, `l = |C|` and `D` the offset on the face:

  ```
  q     = (2·C·D + D·D) / l²
  s     = √(1 + q)
  delta = (D − C·q / (1 + s)) / (l·s)
  ```

- **Drawing.** Tile corners and the camera are stored as whole metres (`i32`) plus a fraction (`f32`). Subtracting the integers first is exact. Vertices are built from the four camera-relative corners, and the small bulge of the sphere above the flat quad is computed from corner differences (the spherical deformation used by Proland).

[Working at planet scale](planet-scale.md) covers this in more detail.

### Detail added at draw time

Below the texel size, the fragment shader adds its own noise (`src/terrain/terrain.wgsl`):

- Value noise at about 1 m, 25 cm and 5 cm, computed per pixel and faded out between 30 and 60 m. The lattice is tilted off the axes and anchored to the ground.
- Beyond that, the 1 m and 25 cm octaves come from a 256 × 256 mipmapped grain texture (64 noise cells per side) sampled with 16× anisotropic filtering, so it averages out with distance instead of shimmering.
- Within 80 m: sand ripples, rock strata, cracked mud and leaf litter, chosen by values the tile stored in its `cover` texture.

The tile textures have no mipmaps. The shader instead takes up to 4 taps along the long axis of each pixel.

### Two implementations of one function

The terrain exists in WGSL (`terrain.wgsl`, `biomes.wgsl`, `landforms.wgsl`) and in TypeScript (`terrain.ts`, `biomes.ts`, `landforms.ts`). The hash is integer arithmetic and matches bit for bit; the rest matches formula by formula. The CPU copy answers height queries at once, without reading back from the GPU. The cost is that every change to the ground has to be made twice.

## Limits and what is faked

- There are no plate tectonics. Continents are a threshold on noise, and ranges are a masked zero line.
- There is no erosion or water flow in the height function. Gullies, valley floors and troughs are noise shaped to look eroded.
- The climate is latitude, height and noise. It has no seasons, ocean currents, winds or rain shadows, and it does not react to the simulated weather.
- Biomes are thresholds on those values, not an ecology.
- Height is a function of direction, so there are no caves or overhangs.
- The start area is special-cased.
- The mesh is flat between vertices, while the CPU surface is smooth. The CPU always evaluates full detail and does not apply the feature smoothing filter, so the two can differ slightly.
- Sub-texel pebbles, ripples and strata are shading only. They do not change collision.

## See also

- [Planet](../reference/planet.md): functions, constants and the full landform table.
- [Terrain](../reference/terrain.md): tile selection, textures and drawing.
