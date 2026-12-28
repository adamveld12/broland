# Lightning

Lightning flashes light the cloud, ground and water, and ground strikes draw a bolt. Simulators can ask when the thunder of each flash arrives. The display is in `src/lightning/`; which flashes happen is decided by `flashes` in `src/precipitation/index.ts`.

![A lightning strike far off at night, with the cloud above it lit](../images/lightning-bolt.webp)
*A ground strike at night in rain, seen from a distance.*

![Lightning glowing inside clouds, seen from high above](../images/lightning-orbit.webp)
*From high up, flashes show as glows in the storm clouds.*

## What it does

| Feature | What you see |
|---|---|
| Flashes in storms | Light inside tall clouds with heavy rain |
| Ground strikes | About one flash in three draws a bolt with branches |
| Flicker | 2 or 3 pulses within 0.6 s |
| Lit surroundings | Ground, plants, water and falling rain brighten |
| Fast time | When weather time runs 30 times real time or more, flashes are single pulses at 0.3 strength |
| Thunder timing | A list of flashes with distance and delay; no sound is played |

There are no settings. The weather decides where storms are (see [weather.md](weather.md)). To find one, choose **Thunderstorm** in the places menu: it puts the camera 15 km from the tower that flashes most.

**Warning: flashing light.** In a thunderstorm the picture can flash many times a second, which can cause seizures in people with photosensitive epilepsy. If the system asks for reduced motion, only one flash shows at a time, with at most three light peaks in any second.

## How it works

### Which flashes there are

The rate at a place is `precip_lightning` in `src/precipitation/precipitation.wgsl`, in flashes per minute within 10 km:

8 × smoothstep(0.85, 0.99, cloud kind) × smoothstep(2, 5, rain in mm/h)

So only tall towers with heavy rain flash. The planet is divided into cells, 512 across each cube face. For each weather second and cell, a hash of the cell, the second, the weather seed and the planet seed decides whether a flash happens. The same moment therefore gives the same flashes.

| Camera altitude | Cells considered |
|---|---|
| up to 50 km | 7 × 7 around the camera, about 75 km each way |
| 50 to 4000 km | the 24 cells that flashed most last time, plus others spread over what is in view |
| above 4000 km | none |

| Property | Value |
|---|---|
| Altitude in the cloud | 2500 to 7000 m |
| Strength | 0.3 to 1, mostly weak |
| Ground strike | probability 1/3 |
| Motion | moves with the cloud pattern (`windAngle`) |

### Which one is shown

`Lightning.update` takes the flashes that fell due since the last frame. After a jump of the clock, only the last 30 s count. It keeps those within 45 km of the camera, or 10 times the altitude if that is farther, and starts them, the nearest first. Up to four run at once. One that finds no room is left out: in a large storm that is rare.

The first pulse has full strength, later ones 0.4 to 1. Each pulse decays with a time constant of 0.05 s. The flash ends 0.15 s after its last pulse. Timing runs in real time. With a fast weather clock, or if the system asks for reduced motion, one flash runs at a time, and one that would make more than three light peaks in a second is left out.

### Light

The flashes are written to the sky uniforms as positions and brightnesses (0 to 1), and their light adds up. The colour is (0.75, 0.82, 1.0).

The light of a flash in a cloud is scattered, and casts no shadows. A ground strike within 12 km also lights the land from the middle of its bolt, and trees and hills cast [shadows](shadows-and-relief.md#lightning-strikes) in that light. In return the pass leaves only 0.4 of the light that its flash in the cloud gives the ground. One strike at a time does this, until it is over.

The bolt's light is a full-screen pass over the drawn scene, before the clouds, and only while such a strike is lit. It takes a surface's slope from the depth. It does not know the surface's colour, so it brightens what is there by the bolt's light over the light already on it. All that it reads is its own: code or data for it in the shaders of the surfaces made every frame slower, with no strike too.

| Lit | How | File |
|---|---|---|
| Surfaces | 0.6 × flash irradiance from its direction; irradiance is 2.5 × brightness / (1 + d² / 16 km²) | `src/sky/lighting.wgsl` |
| The drawn scene, from a strike's bolt | 6 × brightness / (1 + d² / 16 km²), times the shadows | `src/lightning/strike.wgsl` |
| Surfaces and rain particles | extra diffuse light from all round, more from above | `src/sky/lighting.wgsl` |
| Water | a small added reflection | `src/sky/lighting.wgsl` |
| Clouds | a point source in the cloud, 1.6 × brightness / (1 + r² / 2 km²), dimmed by exp(−r (1/5000 + 0.05 × extinction)) with r in metres | `flashGlow` in `src/clouds/render/march.wgsl` |

While a flash is lit, and for six frames after, the cloud history gives way to new samples (0.85 to 0.9 per frame), so that the light does not linger. See [clouds.md](clouds.md#rendering).

### Bolt

For a ground strike a channel is built from the flash's seed:

- It starts at 1600 m above sea level, or at least 200 m above high ground, up to 350 m to each side of the flash's vertical, and ends on the ground or sea below.
- The main channel is halved 5 times, each midpoint moved by up to 0.22 of the segment length (less vertically).
- 5 branches leave the main channel, angle down and are halved 3 times.
- The total is 72 segments: main 6 m radius, branches 2 m with a quarter of the light.

`src/lightning/bolt.wgsl` draws each segment as a screen-aligned quad, added to the HDR image after the composite and before bloom. It is tested against scene depth and dimmed by nearer cloud. Its core radiance is 40 × brightness, reduced by distance haze (45 km scale) and by the rain at the camera over the first 5 km. The bolt is drawn only while clouds are on.

## Interfaces

`src/lightning/index.ts`:

| Name | Meaning |
|---|---|
| `Lightning.update(view, weatherTime, light)` | Once a frame. Writes the lit flashes into `light`: all x, y and z in metres from the camera, then all brightnesses |
| `Lightning.shine(frame)` | Lights the drawn scene with that strike |
| `Lightning.draw(encoder, frameBindGroup, color, depth, clouds)` | Draws the bolts |
| `Lightning.strike` | Where that strike shines from, metres from the planet's centre, or null |
| `Lightning.lit` | A flash lights the scene this frame |
| `Lightning.heard(from, to, at)` | Flashes between two weather times, as heard at `at` |

`heard` returns `Thunder` records:

| Field | Unit | Meaning |
|---|---|---|
| `time` | weather seconds | When it flashed |
| `position` | m, surface axes from the planet's centre | Where |
| `strength` | 0 to 1 | |
| `ground` | boolean | Strikes the ground or sea |
| `seed` | 32 bits | Shape and flicker |
| `distance` | m | From `at` |
| `delay` | s | `distance` / 343 m/s |

In the running app this is `window.broland.lightning`; see [simulator-api.md](simulator-api.md). `heard` lists all flashes in the considered cells, including those the picture leaves out.

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 343 | m/s | Speed of sound | `src/lightning/index.ts` |
| 4 | flashes | Most at once | `src/lightning/index.ts` |
| 3 | per second | Most light peaks with a fast clock or reduced motion | `src/lightning/index.ts` |
| 30 | × real time | Weather speed from which flashes are single and dim | `src/lightning/index.ts` |
| 0.05 | s | Pulse decay | `src/lightning/index.ts` |
| 45 000 | m | Farthest flash shown from below the clouds | `src/lightning/index.ts` |
| 1600 | m | Where a bolt starts | `src/lightning/index.ts` |

## Cost

A bolt is one draw of 72 instanced quads, only while a ground strike is lit. The light of four flashes in place of one costs about half a millisecond of GPU time, also when none is lit. That was measured on a busy machine and is rough.

## Limits

- The bolt starts at a fixed altitude, whatever the height of the cloud base.
- Only the nearest trees and hills cast shadows from a strike, and only one strike at a time. A game's own vehicles are lit, but cast none.
- No thunder audio.
