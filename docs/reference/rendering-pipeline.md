# Rendering pipeline

How one frame is drawn, what draws each distance, and what the terrain shader does for a pixel. The exact order of work, the targets and the post-processing stages are in [The frame](frame.md).

## One frame

![Flow of one frame: compute and shadow maps, a one-sample pass for the ground, a 4-sample pass for thin things, ambient occlusion, clouds, composite, post-processing, canvas.](../images/pipeline-frame.svg)

This is a body with air, such as Terra.

- The ground and sea are one mesh and shader, drawn first. It lights each pixel.
- Plants are drawn after it in the 4-sample pass, so ground that they cover has already been shaded. The pass is skipped when nothing thin is in view ([why two passes](frame.md#order-of-a-frame)).
- While a game has added something to the scene, rivers and lakes move to the end of the 4-sample pass.
- A world of bare ground has no clouds, plants or rain. Its first pass draws terrain, and boulders on [Mars](mars.md).

## What draws each distance

![Distance bands on a logarithmic scale for trees, shrubs, grass, the forest shaded on the ground and the close-up detail of the ground.](../images/pipeline-distances.svg)

- A tree of 14 m is a full mesh to 30 m and a lighter mesh to 100 m; the two switch distances scale by 0.8 to 1.6 with height. Levels cross-fade over ±10 % of the switching distance.
- Single trees are drawn to the tree range, 800 m to 4.7 km, which shrinks in dense forest. They leave one by one from 75 % of it.
- On the ground, the space between trees turns into the forest's average by 80 % of the range, and crowns appear from 73 % to 100 %.

See [Plants](plants.md#levels-of-detail) and [Forest](forest.md#light-lightwgsl-forestwgsl).

## Inside the terrain shader

![Steps of the terrain fragment shader: read the tile, add detail, weather and ruts, find the light, shade the ground, add the far forest, and for water shade the sea over the bed.](../images/pipeline-terrain-shader.svg)

The code is `src/terrain/terrain.wgsl`; see [Terrain](terrain.md).

- **Tile reads.** Colour, normal and cover come from the tile, its coarser parent, or both while one turns into the other. A pixel seen at a slant averages up to 4 taps. With one more read of the cover towards the sun, that is 4 to 26 texture reads.
- **Far forest.** Past 80 % of the tree range, where crowns cover at least 1/8 of the ground here or towards the sun, the plain ground is not lit and the tree shadow map is not read.
- **Water.** Where the water is deep, the bed is not shaded at all.

## Cost of a pixel

| Shader | Texture reads per pixel, without lighting | Lighting |
|---|---|---|
| Ground | 4 to 26 from the tile, plus grain | per pixel |
| Large tree quad | 9 to 12 | per vertex |
| Tiny tree quad | 3 | once per tree, in the vertex shader |
| Near plant mesh | 1 | per vertex |

A tree large on screen searches its baked views along the view ray and the sun ray. A tree a few pixels tall reads one view towards the eye and one towards the sun ([tree drawing](plants.md#levels-of-detail)).

The GPU timer gives one total for the frame; passes are not timed separately ([The frame](frame.md#limits)).
