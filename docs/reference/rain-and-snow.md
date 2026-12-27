# Rain and snow

Where it rains, snows and flashes, how wet the ground is and how much fresh snow lies (`src/precipitation/`), and the drops, flakes and splashes around the camera (`src/fall/`). Surfaces draw the result themselves.

![Rain falling over wet ground](../images/rain-ground.webp)
*Rain at ground level.*

See also [weather](weather.md), [wind](wind.md), [lightning](lightning.md) and, for ice, [rivers and lakes](rivers-and-lakes.md).

## What it does

| Feature | What you see | Extent |
|---|---|---|
| Rain areas | Steady rain under thick sheets, showers a few kilometres wide under towers | Whole planet |
| Rain curtains | Slanting shafts under raining cloud | As far as the clouds are marched |
| Drops and flakes | Streaks and flakes, kept off by tree crowns | Around the camera |
| Splashes and rings | Spray on the ground, rings on puddles and the sea | Around the camera |
| Wet ground | Darker, richer, glossy | Whole planet |
| Puddles | Still water in level patches | Near the camera |
| Fresh snow | White cover on ground, roads, plants and ice; low plants sink in it | Whole planet |
| Lightning rate | See [lightning](lightning.md) | Around the camera |

Controls: all of it follows the [weather controls](weather.md#controls). The Air tab's **Clouds** switch stops precipitation.

### Rain or snow

The share that is snow is `1 − smoothstep(0.5, 2, temperature)`: all snow at 0.5 °C and below, sleet up to 2 °C, rain above. The panel readout says Snow above a share of 0.9, Sleet above 0.1.

| Used for | Temperature used |
|---|---|
| Falling particles, curtains, readout, simulator samples | The air at the camera, with the daily swing |
| Lying snow, wet ground, ice | The day's mean, so snow does not melt and return every day |

Both follow the [season](weather.md#season). The day's mean takes the land's swing, over sea too.

### How much falls

Only cloud with cover above 0.72 gives rain or snow.

| Kind | From | Rate |
|---|---|---|
| Steady | Thick sheets, fading out as cloud type goes from 0.62 to 0.95; only in parts some hundred kilometres across, larger under thicker sheets | Up to 2.8 mm/h |
| Showers | Towers (cloud type above 0.62) | Up to 30 mm/h |

Rain thins on its way down. With `fall` the kilometres below the cloud base, what remains is `max(rate − 0.16·fall²·√rate, 0)`. A high base (dry air, dry ground, afternoon) therefore stops light rain before it lands: from 3.2 km, anything under about 2.7 mm/h. Above the base it fades out within 1 km.

![Snow falling](../images/snow-falling.webp)
*Flakes fall slowly and are blown far.*

### Drops, flakes and splashes

| Property | Rain | Snow |
|---|---|---|
| Fall speed, m/s | 4.5 to 8.6 | 0.7 to 1.35 |
| Width, mm (before scaling) | 4 | 35 |
| Extra motion | | Swirls of 0.25 m |

- There are up to 24 000 instances: `24000·min(1, rate·(1 + 3·snow)/30)^0.6`. The drawn rate follows the real rate over 1.2 s.
- They fill boxes of 36 m and 12 m around the camera, fixed to the ground.
- They move with the mean wind plus 0.4 of the gust, and are streaked by their motion relative to the camera over 1/60 s.
- Below 100 m above ground, tree crowns shelter what is under them. About 8 % drips through. The slant of the shelter is at most 45°.
- Splashes appear above 2.5 mm/h of rain within 15 m of the ground, up to 1500.
- Nothing is drawn under water, above 50 km, or below 0.05 mm/h. Paused time freezes them.

Distant curtains (`marchRain` in `src/clouds/render/march.wgsl`) slant with the wind at 500 m or the camera's height, whichever is higher. Snow curtains are four times as dense as rain.

### Wet ground, puddles and snow

![Puddles on a wet road](../images/rain-puddles.webp)
*Water gathers on level, soaked ground.*

![Deep snow](../images/snow-deep.webp)
*Snow cover is complete on level ground from 5 cm.*

![A forest under fresh snow](../images/snow-forest.webp)
*Snow settles on crowns and hides the feet of low plants.*

| Surface | Wet | Snow | File |
|---|---|---|---|
| Shared | Darkens porous ground up to 45 %, rock and paving 20 %; bright surfaces (snow, ice) do not look wet | Full cover at 5 cm on level faces, none on steep ones | `src/sky/lighting.wgsl` (`sky_wetAlbedo`, `sky_snowCover`) |
| Terrain | Gloss and water film; puddles from wetness 0.6 to 0.8 on nearly flat ground within 60 m | Patchy when thin, smooths detail | `src/terrain/terrain.wgsl` |
| Rain rings | On puddles and the sea within 15 m | | `src/terrain/terrain.wgsl` (`rain_rings`) |
| Roads | Film, gloss, pools in dips within 60 m | Patchy cover | `src/roads/roads.wgsl` |
| Near plants | Leaves darken 20 % and gloss | Settles on top; low plants sink up to 0.4 m | `src/plants/meshes.wgsl`, `src/plants/quads.wgsl`, `src/plants/common.wgsl` |
| Far forest | Darker floor and crowns | Floor covered, crowns at most 45 % | `src/forest/light.wgsl` |
| River and lake ice | | Snow lies on the ice; wind patches are part of the ice | `src/rivers/ice.wgsl` |

Nothing under the sea, a river or a lake is wet or snowed. The terrain's permanent snow is separate: it comes from the biomes.

## How it works

`Precipitation` (`src/precipitation/index.ts`) stores nothing over time. All values are functions of place, weather time, seed and controls. The GPU functions are in `src/precipitation/precipitation.wgsl`.

### Rate

`precip_supply` takes a weather map sample:

```
deep    = smoothstep(0.62, 0.95, type)
sheet   = smoothstep(0.72, 1, cover)
steady  = (0.2·smoothstep(0.72, 0.8, cover) + 2.6·sheet²)·(1 − deep)·smoothstep(0.46, 0.66, noise at 150 km + 0.12·sheet)
showers = 30·deep·smoothstep(0.72, 0.97, cover)
```

`precip_local` breaks both up with noise at 11 km and 3.7 km, remade every 2400 s of drift. `precip_mean` averages the noise out: `0.75·steady + 0.16·showers`. `precip_reach` applies the evaporation below the base. The curtains add shafts 600 m wide where the march steps can show them.

Lightning: `8·smoothstep(0.85, 0.99, type)·smoothstep(2, 5, mean rate)` flashes a minute within 10 km.

### The ground's history

A cube map of 256×256 texels per face (about 40 km each), repainted by `history` in `src/precipitation/passes.wgsl`.

The model has no memory of past weather. It assumes that weather moves with the wind, so what fell on a place some hours ago is what falls now that far downwind. For each texel it follows the smooth 10 m wind from the place and reads today's map at 10 points from 0.4 h to 84 h ago. Where the texel cannot hold snow even 2000 m higher, only the last 12 h are read.

| Stored | Meaning |
|---|---|
| Red | Wetness: `1 − exp(−soaked)`, the last 12 h of rain, each weighted `exp(−hours/drying)` |
| Green | Water fallen in the last day, as `sqrt(mm/200)` |
| Blue | Water fallen in the 3 days before, the same |

Drying time, hours: `clamp(5·exp((10 − T)/20)·(9/gap), 1, 14)`. Warm, dry air dries the ground sooner. `gap` is the dew-point gap from climate moisture, a cover of 0.3 and the humidity setting.

### Wetness and lying snow at a point

`precip_ground` reads the history and the day's mean temperature `T` at the height:

```
wet  = red·(1 − snow share)
lying = max(fallen·snow share − 4·max(T, 0)·(0.5, 2.5), 0)     // recent, older
snow cm = lying.recent + 0.7·lying.older
```

This is a degree-day melt of 4 mm a day per °C above freezing. 1 mm of water counts as 1 cm of snow. Surfaces read it in vertex stages. The rain of the current moment is left to the next repaint.

The history is repainted one band a frame after 600 s of drift. A jump of more than 1 h, or the end of a map repaint after a change, repaints it all at once.

### The camera's values

Each frame a compute pass samples the camera, the ground under it and the lightning cells, and the result is read back a frame or more later into `Precipitation.here`.

### Ruts

`sim.press` ([simulator API](simulator-api.md#ruts)) marks snow, mud, sand and turf that tyres have rolled over. `TrackStore` (`src/tracks/tiles.ts`) keeps it in tiles of 64 m at 0.1 m, only where something was pressed: a sink and a byte of material a cell. A cell holds its sink plus the refill there had been when it was pressed (of snowfall for snow, of heavy rain for the rest), so weather fills every rut without touching a cell.

`TrackWindow` (`src/tracks/window.ts`) uploads the 128 m around the camera. The terrain shades each material in its ruts, with the slope of their walls. Within 30 m it draws the quads of its mesh that hold ruts again, split in twelve each way and lowered into them, and leaves its own mesh open there (`src/terrain/terrain.wgsl`, `src/tracks/tracks.wgsl`). [Snow and mud tracks in depth](../explanation/tracks-in-depth.md) explains each step.

## Interfaces

`Precipitation` (`src/precipitation/index.ts`):

| Member | Meaning |
|---|---|
| `here: Precipitating \| null` | At the camera; null before the first answer and above 50 km |
| `flashes(from, to)` | Flashes around the camera between two weather times |
| `temperatureAt(dir, height)` | The day's mean, °C; `Infinity` before the first frame |
| `rainyPlace(heightAt, sun)`, `stormyPlace(heightAt, sun)` | Search the planet |
| `wgsl`, `buffer`, `weatherView`, `climateView`, `historyView`, `sampler` | For GPU users |

`Precipitating`: `rate` (mm/h), `snow` (share 0 to 1), `wetness` (0 to 1, ground below), `depth` (cm of fresh snow below), `lightning` (flashes a minute within 10 km), `cover` (0 to 1), `base` (m above sea).

GPU functions (`d` unit direction in surface axes, `height` m above sea; the caller declares the bindings):

| Function | Returns |
|---|---|
| `precip_rate(d, height)` | mm/h |
| `precip_snow_share(d, height)` | Share of snow |
| `precip_ground(d, height)` | Wetness, fresh snow cm |
| `precip_at(d, height)` | Rate, snow share, wetness, cm |
| `precip_lightning(d)` | Flashes a minute within 10 km |
| `precip_temperature(d, height)` | Day's mean, °C |

`Fall` (`src/fall/index.ts`): `update(...)` once a frame after precipitation and trees, `draw(pass, depth, frameBindGroup)` in the composite pass, `curtain` (slant and snow share for the cloud renderer).

Simulator samples carry `rain` and `snow`: the camera's values at every point. See the [simulator API](simulator-api.md).

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 0.72 | cover | Least cloud that rains | `src/precipitation/precipitation.wgsl` |
| 0.5, 2 | °C | All snow, all rain | `src/weather/local.ts` |
| 30 | mm/h | Densest drops drawn; most showers | `src/fall/index.ts` |
| 256 | texels | History face | `src/precipitation/index.ts` |
| 600 | s of drift | History repaint | `src/precipitation/index.ts` |
| 200 | mm | Most stored water sum | `src/precipitation/index.ts` |
| 24 000, 1500 | instances | Most drops and splashes | `src/fall/index.ts` |
| 512, 20 | texels, m | Tree shelter map and half width | `src/fall/index.ts` |

## Cost

One history band (256×16) per frame while repainting; at most 24 000 drop and 1500 splash quads; the tree shelter map is redrawn every 4 frames or 1 m. Memory: about 1.6 MB of history and 1 MB of shelter map. Frame time has not been measured here.

## Limits

- No runoff, drainage or snowpack: nothing accumulates beyond the 4 days looked back.
- The history follows the present wind and the present map, not the weather that was there. It also differs from how the map's systems actually move.
- Fresh snow and wetness are as coarse as the history (about 40 km); puddles and patches are local noise.
- Curtains seen far off use the camera's snow share.
- Rivers and lakes have no rain rings.
- Snow has no depth in the terrain's shape and does not drift. Only low plants sink into it.
