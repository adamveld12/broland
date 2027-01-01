# Snow and mud tracks in depth

In [Backcountry](https://broland-docs.surge.sh/examples/backcountry/) the wheels sink into snow, mud and sand, and leave tracks that stay. The game only says where each wheel rolled and how hard it pressed. The engine decides how deep the track gets, remembers it, draws it, and gives it back to the wheels as ground.

To use it, see [how to leave tracks in snow and mud](../how-to/leave-tracks-in-snow-and-mud.md).

![A cargo truck in a rainforest, with two dark tracks in the mud behind it.](../images/tracks-backcountry-mud.webp)
*Mud Run in Backcountry.*

## The way of a track

```mermaid
flowchart TD
  accTitle: From a wheel to a track on screen
  wheel["<b>Wheel</b><br/>from, to, width, load"]
  press["<b>sim.press</b><br/>what is the ground here, how deep can it go?"]
  store["<b>TrackStore</b><br/>depth and material, every 10 cm"]
  weather["<b>Weather</b><br/>snowfall, heavy rain"]
  probe["<b>Probes</b><br/>ground, track"]
  window["<b>TrackWindow</b><br/>the 128 m around the camera, on the GPU"]
  shade["<b>Terrain shader</b><br/>colour, gloss, slope of the walls"]
  patch["<b>Fine mesh</b><br/>real depth within 30 m"]

  wheel --> press
  press --> store
  weather -->|fills| store
  store --> probe
  probe --> wheel
  store --> window
  window --> shade
  window --> patch
```

| Step | File |
|---|---|
| `sim.press` | `src/sim/index.ts` |
| How deep | `rutIn` in `src/sim/surface.ts` |
| Stamp, memory, refill | `src/tracks/tiles.ts` |
| Upload, choice of the fine mesh | `src/tracks/window.ts` |
| Reading it in the shader | `src/tracks/tracks.wgsl` |
| Drawing | `src/terrain/terrain.wgsl` |

## 1. How deep it can go

`press` looks at the ground in the middle of the stretch. Its kind sets the deepest track:

| Ground | Deepest |
|---|---|
| Snow | The depth of the snow, at most 25 cm |
| Sand | 12 cm |
| Grass and earth | 3 cm when dry, up to 25 cm as mud |
| Road, rock, ice, water | None |

How muddy the ground is comes from the land and the rain:

```
mud  = (1 - (1 - soil) * (1 - smoothstep(0.15, 0.8, wetness))) * thaw
deep = 0.03 + (0.25 - 0.03) * mud
```

`soil` is how soft the land is without rain: 1 in wetland, 0.6 in rainforest, 0.3 in boreal forest, 0 elsewhere. `wetness` comes from the rain. `thaw` goes from 0 at −3 °C to 1 at 1 °C, so frozen ground is firm.

The track is that depth times `load`. A wheel that carries less than its share presses less deep.

## 2. The stamp

A stretch of track is a strip with round ends. Across it the bottom is almost flat, and the walls rise smoothly to the edge:

```
w     = min(1, (half - away) / (0.9 * half))
depth = deep * w * w * (3 - 2 * w)
```

`half` is half the width, and `away` the distance from the middle line. A cell takes the new depth only if it is deeper than what is there. So driving over a track again does not dig further, and a light wheel does not lift the bottom of a deep one.

Nothing is pushed up beside the track: snow and mud are pressed down, not moved.

![Close view of a tyre track in snow, dark at the bottom.](../images/tracks-close.webp)
*Near the camera a track has real depth.*

## 3. What is kept

The planet's surface is six faces of a cube. Each is divided into cells of 10 cm, in tiles of 640 by 640 cells (64 m). A tile exists only where something was pressed. A cell has a depth in metres and one byte for the material: snow, sand, grass or earth, and how muddy it was.

A tile takes 2 MB of main memory. It is forgotten when it is 1 km from the camera or when the weather has filled it. Tracks are not saved with the world.

## 4. Snow fills it again

It would be slow to change every cell while it snows. Instead there are two counters for the whole world: `filled`, the metres of snow that have filled tracks since the start, and `settled`, the same for rain on other ground.

A cell stores its depth **plus** the counter at the time it was pressed. Its depth now is what it stores minus the counter now, and never less than 0.

| | `filled` | Cell stores | Depth now |
|---|---:|---:|---:|
| Pressed 20 cm deep | 1.00 m | 1.20 m | 20 cm |
| After some snow | 1.05 m | 1.20 m | 15 cm |
| After more | 1.20 m | 1.20 m | 0 |

One addition a frame fills every track on the planet, on the CPU and in the shader alike.

- **Snow:** a 25 cm track is full after 15 minutes of weather at 2 mm of water an hour, sooner when it snows harder.
- **Mud, sand and grass:** rain up to 2 mm an hour does nothing. At 8 mm an hour a 25 cm track is smooth after an hour; the fastest is one and a half times that.
- **A jump of the clock** fills nothing. Only weather that passes counts, also at 60× or more.

## 5. Drawing it

Each frame `TrackWindow` keeps the 1280 by 1280 cells around the camera (128 m) in GPU buffers of 8 MB, and uploads only the rows that changed. When the camera has gone 6.4 m from the middle, the window moves and is filled again. Above 80 m over the ground nothing is drawn.

**The surface.** Within the window the terrain shader reads the depth and material of each pixel:

| Material | Look |
|---|---|
| Snow | Darker, bluer and rougher |
| Sand | Smooth, slightly darker |
| Grass, dry | Flattened, yellowish |
| Earth, dry | Packed and darker |
| Mud | Dark brown and glossy; water stands in the bottom where it is wettest and deeper than about 10 cm |

It also tilts the normal by the slope of the walls. Where a pixel covers more than 10 to 40 cm of ground, this fades out, as it would only flicker.

**The depth.** The terrain's own mesh is too coarse for a tyre track. So within 30 m of the camera, the quads that hold tracks are drawn a second time, each split into 12 by 12: about 6 cm on the finest tiles. Their vertices are lowered by the depth of the track. The terrain's own mesh leaves a hole there. In the outer 5 m the depth fades to 0, so there is no step.

At most 16,384 quads are drawn this way. If there are more, the area gets smaller, never full of holes.

The shader that reads tracks is built when the first one shows. A world without tracks does not pay for it.

## 6. What the wheels feel

The depth is taken off `ground` in every probe, so a suspension that stands on `ground` sinks in without any code of its own. Tracks on a road or a bridge cannot exist, so their height never changes.

Backcountry adds two effects from `soft`, the deepest track of the ground divided by 25 cm:

- **Drag:** rolling resistance grows by up to 0.12 of the weight on the wheel.
- **Grip:** up to 35 % is lost.

Both depend on how soft the ground is, not on whether there is a track already. Driving in your own tracks is not easier.

## Limits

- Plants are not flattened. In dense growth they hide the tracks.
- Snow has no thickness of its own. The track is cut into the ground under it.
- Cells are 10 cm wide, so tyre treads and other fine patterns are lost.
- Where the window crosses an edge of the planet's six faces, the far side shows no tracks.
- On Luna, Mars and other bare worlds, dust takes 3 cm, dunes 12 cm and ice fields 25 cm. With no weather there, nothing fills them.
