# Sky and atmosphere

The sky module draws the air of the planet from the ground to orbit, lights every surface with the sun and sky, and turns the HDR frame into the screen image. The code is in `src/sky/`; the studio tabs that control it are `src/studio/sky.ts` and `src/studio/air.ts`.

![A blue noon sky over land, with haze towards the horizon](../images/sky-noon.webp)
*Noon with the Earth preset.*

## What it does

| Feature | What you see | Controlled by |
|---|---|---|
| Sky colour | Blue day, red sunset, twilight, the planet's own shadow in the air | Air tab, sun position |
| Aerial perspective | Distant ground and clouds fade into the colour of the air | Air tab, humidity |
| Haze | Damp air holds more haze | Weather humidity; only while clouds are on |
| Ground fog | A layer of fog in low places, gone when the wind picks up | Weather; only while clouds are on |
| Light shafts | Shadows of mountains and clouds through the air | Air tab, **Light shafts** |
| Sun, stars | Sun disc with limb darkening and halo; twinkling stars when the sky is dark, steady ones in space | Sun position |
| Milky Way, meteors | A band of light with dark clouds of dust; a streak now and then | Sun and moon, light of cities |
| Auroras | See [auroras.md](auroras.md) | Place, time of the clock |
| Moon and planets | Other bodies as lit balls with their phase, behind terrain, cloud and air | Their orbits and the clock |
| Surface lighting | Sun, skylight, ground bounce, wet and snowy surfaces, water | Shadows, weather |
| Reflections | The sky and clouds in water | Water roughness |
| Exposure, bloom, tone mapping | Brightness adapts to day, night, overcast and space | Automatic |

![A red and orange sunset](../images/sky-sunset.webp)
*The sun near the horizon: long paths through the air take out blue.*

![Stars over a dark landscape](../images/sky-night.webp)
*Night, with stars and a faint glow from the air.*

![The planet from orbit with a thin blue rim of air](../images/sky-orbit.webp)
*From orbit the same code marches the air per pixel.*

### Sky tab

Time of day and season move the sun, and the season also changes temperature, pressure and wind. The other sliders are weather settings; [weather.md](weather.md) says what they do.

| Control | Range | Step | Default | Shown as |
|---|---|---|---|---|
| Time of day | 00:00 to 23:59 local | 1 min | from the clock | clock |
| Season | day 1 to 365 | 1 day | from the clock | "Day N of 365" |
| Humidity | −1 to 1 | 0.05 | 0 | percent drier or moister |
| Temperature | −10 to +10 °C | 0.5 | 0 | °C |
| Stability | −1 to 1 | 0.05 | 0 | percent unstable or stable |
| Wind strength | 0× to 3× | 0.1 | 1× | factor |
| Weather speed | 0.25× to 2× | 0.25 | 1× | factor |
| Pause weather | on, off | | off | button |
| New weather | seed 1 to 1 000 000 | | seed 0 | button |

One drag of a weather slider, or one button press, is one undo step. Time of day and season are not recorded in the undo history.

### Air tab

The **Planet** row picks a preset. Sliders move on a square-root-like scale (value = least + (most − least) × (position/200)²), which gives fine control of small values. One gesture is one undo step.

| Setting (`AirSettings`) | Label | Unit | Range | Earth default |
|---|---|---|---|---|
| `density` | Gas density | × Earth | 0 to 20 | 1 |
| `colour` | Colour it scatters | linear RGB, 0 to 1 | | 0.175, 0.410, 1 |
| `falloff` | Thins out over | km (e-folding) | 0.5 to 50 | 8 |
| `dust` | Dust amount | × Earth | 0 to 100 | 1 |
| `dustColour` | Dust colour | linear RGB | | 1, 1, 1 |
| `dustAbsorption` | Absorption | share | 0 to 1 | 0.1 |
| `dustFalloff` | Dust thins out over | km (e-folding) | 0.5 to 50 | 1.2 |
| `glow` | Glow around the sun | Mie asymmetry g | 0 to 0.95 | 0.8 |
| `glowTint` | Glow colour | g offset: red g−tint, green g−0.25 tint, blue g+tint | −0.3 to 0.3 | 0 |
| `absorb` | Absorbing layer strength | × Earth ozone | 0 to 20 | 1 |
| `absorbColour` | Colour it absorbs | linear RGB | | 0.346, 1, 0.045 |
| `absorbAltitude` | Altitude | km | 0 to 100 | 25 |
| `absorbThickness` | Thickness | km (full width) | 1 to 100 | 30 |
| `height` | Height | km, top of atmosphere | 20 to 200 | 100 |
| `ground` | Light from the ground | albedo | 0 to 1 | 0.3 |
| `clouds` | Clouds | on, off | | on |
| `shafts` | Light shafts | on, off | | on |

Presets change only these values from the Earth's:

| Preset | Changes |
|---|---|
| Earth | none |
| Mars-like | density 0.05, falloff 11, dust 8, dust colour 0.98/0.85/0.62, absorption 0.02, dust falloff 11, glow 0.72, tint 0.12, no absorbing layer, height 120, ground 0.2, no clouds |
| Dense | density 1.5, dust 40, dust colour 1/0.82/0.46, absorption 0.02, dust falloff 12, glow 0.7, no absorbing layer, height 150, no clouds |
| No air | density 0, dust 0, no absorbing layer, no clouds |

With `clouds` off there are no clouds, no cloud shadows, no humidity haze and no fog.

## How it works

### Model

The atmosphere model and the tables follow Hillaire 2020, *A Scalable and Production Ready Sky and Atmosphere Rendering Technique*. Extinction coefficients of the Earth are that paper's (table 1). Three media fill a spherical shell from the foot of the air, sea level or without a sea the lowest ground, to `height` above it (`sky_medium` in `src/sky/march.wgsl`):

| Medium | Density over altitude | Earth coefficients per km (R, G, B) | Phase function |
|---|---|---|---|
| Gas | exp(−h / `falloff`) | scattering 0.0058, 0.0136, 0.0331 | Rayleigh |
| Dust | exp(−h / `dustFalloff`) | extinction 0.00444, 10 % of it absorbed | Cornette-Shanks, one g per colour |
| Absorbing layer | tent around `absorbAltitude` | absorption 0.00065, 0.00188, 0.000085 | none |

Sunlight above the air is (10.97, 9.77, 9.43) in linear sRGB (`sky_SUN_E`) at 1 AU from the sun and falls with the square of the distance; the main light carries that factor. Distances in the atmosphere shaders are in km.

Where this code departs from the paper:

| Paper | Here |
|---|---|
| Sky-view table 200 × 100 over all azimuths | 192 × 108 over half the azimuths, measured from the sun (the sky is symmetric), rows split at the horizon |
| Aerial perspective in a 32³ camera-frustum volume | A half-resolution per-pixel march with an edge-aware upsample |
| Single Mie asymmetry g | One g per colour channel, for blue sunsets as on Mars |
| Volumetric shadows with cascaded shadow maps and reprojection | A half-resolution pass that computes the missing light from the terrain and cloud shadow maps, then subtracts it |
| Transmittance in 40 steps | 64 steps |

The paper is not the source for the irradiance table, the sea-level sky table, the sky map or the exposure.

### Lookup tables

Made by compute passes (`src/sky/luts.wgsl`) at start-up and again when the air settings change or the haze factor changes by more than 3 %. All are `rgba16float`.

| Table | Size | Indexed by | Steps | Used by |
|---|---|---|---|---|
| Transmittance | 256 × 64 | altitude, zenith cosine (Bruneton and Neyret mapping) | 64 | every march and lighting |
| Multiple scattering | 32 × 32 | sun cosine, altitude | 64 directions × 20 | every march |
| Sky irradiance | 64 × 16 | sun cosine, altitude | 64 hemisphere directions × 20 | surface lighting, clouds |
| Sky at sea level | 32 × 32 × 32 | azimuth from sun, view zenith, sun zenith | 32 | water reflections, wet surfaces |
| Brightness curve | 64 values | sun cosine | | exposure; read back to the CPU |

In the multiple-scattering table the second-order light is multiplied by 1 / (1 − f), where f is the transfer factor, capped at 0.97.

The sky-view table (192 × 108, 32 steps) is drawn every frame by `sky_viewTable` while the camera is below 0.7 × `height`.

The water's sky map is a 512 × 512 stereographic map with mips (`src/sky/skymap.wgsl`), after Bruneton, Neyret and Holzschuch 2010, *Real-time Realistic Ocean Lighting using Seamless Transitions from Geometry to BRDF*. A 96 × 64 clear sky is marched first and then spread over the map with clouds added. It is rebuilt below 10 km altitude when the sun has turned more than 0.003 rad, the camera has moved 100 m, a second has passed, or the tables were remade.

### Passes per frame

| Order | Pass | Resolution | Source |
|---|---|---|---|
| 1 | Tables, if the air changed | table sizes | `src/sky/luts.wgsl` |
| 2 | Sky map and light meter, if out of date | 512² | `src/sky/skymap.wgsl` |
| 3 | Sky-view table | 192 × 108 | `src/sky/atmosphere.wgsl` |
| 4 | Scene, then [clouds](clouds.md) | | `src/globe.ts` |
| 5 | Aerial perspective, 12 steps | half | `sky_aerialHalf` |
| 6 | Air in front of clouds, 4 steps | half | `sky_cloudHaze` |
| 7 | Light shafts, then a blur | half | `src/sky/shafts.wgsl` |
| 8 | Composite: sky, auroras, Milky Way, aerial perspective, clouds, sun, stars, fog; then rain and snow drawn on top | full | `sky_composite` |
| 9 | [Lightning](lightning.md) bolt | full | `src/lightning/bolt.wgsl` |
| 10 | Bloom, up to 5 levels | half and down | `src/post/bloom.wgsl` |
| 11 | Tone mapping | scene | `src/post/tonemap.wgsl` |

Passes 1 to 3 are recorded by `Sky.prepare`, 5 to 9 by `Sky.composite`, 10 and 11 by the [post-processing pipeline](frame.md#post-processing). [frame.md](frame.md) has the whole frame.

**Sky pixels.** Below 0.4 × `height` the sky comes from the sky-view table. Above 0.7 × `height` each pixel is marched in 24 steps. In between the two are blended.

**Surface pixels.** The half-resolution aerial result is upsampled with weights that reject neighbours at another depth. A pixel with no matching neighbour is marched at full resolution.

**Sun and stars.** The sun's angular radius follows from its distance (0.00465 rad at 1 AU). Thick cloud hides the disc. Stars are procedural, one candidate per cell of a 160 × 160 grid on each cube face, more of them towards the Milky Way, and turn with the planet's rotation. They fade as the sky brightens.

**Twinkling.** A star's light goes up and down by sums of sines at 1.7 to 9 Hz, each star at its own. How much follows the optical depth of the air on the way to it: 13 % at the zenith of the Earth's air, and up to 80 % near the horizon, where red and blue also go apart. In space and without air stars are steady, and so are planets, whose discs are too wide for it.

**Milky Way.** `galaxy.wgsl` marches once, a face of a cube map a frame, through a model of the galaxy as seen from the sun, 8.2 kpc from its middle: a disc of stars with four arms and star clouds, a bulge with a bar, a thinner disc of dust, and four sheets of dust clouds within 1.2 kpc, which make the great rift. The map has 384 texels a side (6.8 MB) and lies as the real one does to the Earth's ecliptic, so it stands highest in the nights of the season when the sun is opposite. Structures come from noise, not from a chart. It is drawn some 50 times brighter against a moonlit land than it is, as an eye used to the dark sees it, and fades out in moonlight, twilight and over cities. Where the exposure is that of sunlit ground, as in space near a planet or moon, it shows only against a black sky, without colour and at 0.7 of that radiance.

**Meteors.** `src/meteors/` lights one every 12 s on average somewhere within 450 km, about twice the best hour of the Geminids and 30 times an ordinary night. They run in real time from about 115 km down to 85 km at 18 to 66 km/s, white at the head and green behind it. For each one, two and a half times as many are a magnitude fainter. From orbit they are below the camera. Each is a quad in the composite pass, so without one in the sky there is no cost.

With reduced motion asked for by the system, stars do not twinkle, there are no meteors and auroras keep still.

**Night glow.** A small night glow (airglow and starlight) scales with the thickness of the air.

**Other bodies.** `src/bodies/balls.ts` draws every body but the one the camera is at as a ball at its true place, size and orientation: a square on screen around each, in the composite pass, farthest first (`balls.wgsl`). The sun and stars are hidden behind it, the air dims it and clouds cover it. Below about two pixels of radius it is drawn as a spot with the disc's light; a planet too far for that shows as a star of its own colour, larger than the others. Each has a cube map of 384 texels a side (4.7 MB), made once at load: for a world of bare ground from the functions of its land (9.4 MB for Mars, whose map has colour); one without air is lit by Lommel-Seeliger with relief and faint light from the planet on its night side; for a world with air from the planet's height and colour functions, with a layer of cloud that is not the current weather. By night it is shown dimmer than the open exposure would make it, so that its markings stay.

### Light shafts

`sky_shafts` marches the part of each view ray below 10 km altitude, up to 300 km, in 32 steps. It adds up the single-scattered sunlight that [terrain](shadows-and-relief.md) and [clouds](clouds.md) keep from each step. The composite takes that amount off the sky and the haze, whose tables know no shadows (Hillaire 2020, section 7). Steps are denser below 3 km. A 4 × 4 Bayer pattern shifts the step positions, and a depth-aware 16-texel blur averages them. The pass runs only when the setting is on, there is gas or dust, the camera is below 200 km and the cosine of the sun from the vertical is above −0.2.

### Haze and fog

While clouds are on, the dust is multiplied by a haze factor `min(5, 0.8 × (1.001 − humidity)^−0.7)`, where `humidity` is the relative humidity around the camera. The factor returns to 1 between 3 and 20 km altitude.

Fog is an exponential layer on the low ground near the camera (`sky_fogged`):

| Quantity | Value |
|---|---|
| Extinction at the foot | 0.012 × fog² per metre, fog 0 to 1 |
| Height in which it thins out | 40 m + 0.7 × (ground − lowest ground) |
| Fades away | camera 2000 to 6000 m above the fog's foot |
| Wind | `src/globe.ts` removes it between 3 and 8 m/s |
| Sunlight on it | 1 − 0.8 × cloud cover |

Haze and fog ease towards new values with a 3 s time constant and jump when the camera moves more than 10 km in one frame. Fog is applied in the composite only: reflections do not contain it.

### Surface lighting

`Sky.lightingWgsl` is the WGSL that other modules prepend to shade their surfaces. It comes from `src/sky/common.wgsl`, `src/sky/cloudsky.wgsl` and `src/sky/lighting.wgsl`, plus the shadow, relief and precipitation lookups.

| Function | Gives |
|---|---|
| `shade_surface(albedo, roughness, normal, offset)` | Outgoing radiance of a surface |
| `shade_occluded(…, open, lift)` | Same, with only the share `open` of the sky visible |
| `shade_filmed(…, open, lift, film)` | Same, under a water film that mirrors the sky (`film` 0 to 1) |
| `shade_lit(light, …, open, film)` | `shade_filmed` in a light already looked up at the point |
| `shade_water(normal, vertical, wind, variance, foam, depth, offset)` | Water; see [ocean.md](ocean.md) |
| `sky_lightAt(offset)`, `sky_lightLifted(offset, lift)` | The light at a point: sun, sky and cloud terms, shadows |
| `sky_flashLight(offset, normal, around, facing)` | Light of the [lightning](lightning.md) flashes: a share from all sides, and more on a face turned to them |
| `sky_weather(offset)` | Ground wetness 0 to 1 and fresh snow in cm; vertex stages only |
| `sky_wetAlbedo`, `sky_snowCover`, `sky_foliage` | Wet and snowy materials |
| `sky_standOpenness(density, depth)` | Share of sky seen inside a stand of trees |

`offset` is in metres from the camera in surface axes.

A surface gets:

- Direct sun: Lambert diffuse plus GGX specular with F0 = 0.02. α = max(roughness², 0.012).
- Sky light from above, weighted 0.65 + 0.35 × (normal · up).
- Light bounced off sunlit ground from below, with ground albedo (0.22, 0.22, 0.14).
- Night glow and lightning.

Cloud thins the sunlight and scatters part of it back as diffuse light. At least 0.17 of the light on a cloud deck is assumed to reach the ground (`sky_deck`). Snow covers flat ground: none below a normal cosine of 0.55, whole from 0.85, thin at 1 cm of fresh snow and complete at 5 cm.

Water uses the BRDF of Bruneton, Neyret and Holzschuch 2010: Gaussian wave slopes, sun glitter with Smith shadowing, mean Fresnel, and sky radiance from the sky map by anisotropic filtering. Away from the sun angle and altitude of the map (3 to 10 km) it changes to the sea-level sky table.

### Moonlight and eclipses

There is one main light, which casts the shadows (`src/sky/light.ts`): the sun, and at night the brightest other body in the sky. Every surface, cloud, shadow map and the air take their light's direction and strength from it.

| Sun's angle below everything in view | Main light |
|---|---|
| less than 8° | the sun, whole |
| 8° to 12.6° | the sun, fading to nothing |
| 12.6° to 17° | a moon, fading in |
| more than 17° | the moon, whole |

The full Moon lights the ground 1/80 as strongly as the sun. The real share is 1/400,000, which the night's exposure would show as nothing. Phases follow the square root of the Moon's real curve of brightness (Allen), so a half moon gives about 0.3 of full and a new moon nothing. The colour is a slightly warm grey; Mars gives its moons an ochre light, held to a tenth of the sun's. A moonlit sky is shown at 0.4 (red) to 1 (blue) of what that light would make it. A full moon high up outshines a quarter of the airglow and starlight; without a moon the night is as bright as before.

Auroras and the light of cities in the air keep their colour too: the alpha of the composite's image says what share of a pixel's light they are. Once the sun's light is gone, tone mapping takes up to three quarters of the colour from whatever is dim after exposure and leaves it bluish grey, as an eye sees at night (`post_nightSight`). Lamps, glows and a sunlit moon keep their colour; warm light keeps it when dimmer than the rest.

A solar eclipse is the share of the sun's disc that another body covers, from the overlap of two discs (`src/bodies/eclipse.ts` and `eclipse.wgsl`), worked out at each lit point, so the shadow is a soft spot that crosses the globe. The sky and air keep at least 0.02 of their light. When the planet hides the sun from a moon, the moonlight falls and turns copper.

As the camera's own view of the sun is all but covered, the composite draws the corona, a thin pink rim, one bead of sun just before and after totality, and a band of orange twilight round the horizon (`sky_corona`). The moon's ball is shaded per point (`balls_sunlight`): as to an adapted eye, its shaded part is shown far brighter than the land it lights, copper and darker towards the middle of the shadow.

A world without air needs only the `none` air preset and a `MainLight` of its own: the light then has no skylight, and at night the planet it circles lights it.

### Exposure

`Sky.adapt` computes exposure from the camera and sun positions. The only image-related input is a meter of the cloud above.

| Situation | Exposure |
|---|---|
| Night on the ground | 10 |
| Total solar eclipse | 7.4 times the day's |
| Day on the ground | 1.1 |
| Day above 10 km | 0.7 |
| Day side from space (300 km and up) | 0.65 |
| Night side from space | up to 4 |
| Over the night of a world without a sea, with sunlit ground in view | as by day there |
| Looking at a nearby sun | down to 0.0007 |

Further from the sun than 1 AU it rises by 0.75 of what the light has lost (in log terms), in space by all of it. Under Mars's air it also rises while the sun is low, and falls when the camera faces a setting sun, so that the glow around it keeps its colour.

On the ground two corrections apply. If the air makes the ground darker than the Earth's air would, exposure rises by 0.75 of the difference (in log terms). The meter averages the cloud transmission at 16 points within 1 km; below 0.4 the exposure rises by (0.4 / transmission)^0.75. The exposure eases with a rate of 2.5 per second.

### Bloom and tone mapping

Bloom is a down and up chain of up to 5 levels. It is mixed into the linear image at 4 % by default. Tone mapping is Stephen Hill's fit of ACES, then sRGB encoding and a triangular dither of one 8-bit step.

## Interfaces

`src/sky/air.ts`:

| Name | Meaning |
|---|---|
| `Air.settings` | Current `AirSettings` |
| `Air.set(change)` | Changes some settings. It does not check ranges |
| `Air.version` | Counts changes |
| `Air.section` | World-file section `air`. Loading rejects a missing or out-of-range value; a file without `shafts` gets `true` |
| `PRESETS` | `earth`, `mars`, `dense`, `none` |

`src/sky/index.ts`:

| Name | Meaning |
|---|---|
| `Sky.prepare(encoder, frameBindGroup, view, ground)` | Before the scene is drawn |
| `Sky.composite(targets, scene, clouds?, overlay?, glow?)` | After the scene and clouds; returns the finished linear image |
| `Sky.exposure` | What that image is multiplied by before tone mapping |
| `Sky.lightingWgsl`, `lightingLayout`, `lightingBindGroup` | What surface shaders need |
| `Sky.flashes` | Sixteen floats for up to four flashes: x, y and z in metres from the camera, then brightness 0 to 1 |
| `GroundAir` | `humidity` 0 to 1, `fog` 0 to 1, `height` and `low` in metres above sea level, `cover` 0 to 1 |

World files are covered in [world-files.md](world-files.md).

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| `sky_RG` | km | Radius of the air's foot: 6360 on Terra | `src/sky/common.wgsl` |
| 10.97, 9.77, 9.43 | linear sRGB | Sunlight above the air | `src/sky/common.wgsl` |
| 0.17 | share | Least light through a cloud deck | `src/sky/common.wgsl` |
| 0.4, 0.7 | × `height` | Sky-view table gives way to marching | `src/sky/atmosphere.wgsl` |
| 0.03 | relative | Haze change that remakes the tables | `src/sky/index.ts` |
| 10 000 | m | Above this the sky map is not rebuilt | `src/sky/index.ts` |
| 200 000 | m | Above this there are no shafts | `src/sky/index.ts` |
| 5 | levels | Bloom | `src/post/bloom.ts` |

## Cost

Not measured. The HUD's GPU time covers the whole frame; see [measure-performance.md](../how-to/measure-performance.md).

## Limits

- One sun. Another body casts no light or shadow, and its ball does not show painting or edits.
- The air is the same everywhere. Only haze and fog follow the place, and both are taken from the camera's surroundings for the whole view.
- Trees cast no shafts.
- Water does not mirror stars, the Milky Way or auroras.
