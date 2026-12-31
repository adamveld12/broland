# Auroras

Curtains of green light with red tops hang over the polar regions at night, in an oval around each magnetic pole. They show from the ground and from orbit. The code is in `src/aurora/`.

Choose Aurora or Aurora from orbit in the [Go to](interface.md#go-to) menu to see one. There are no controls.

## What it does

- The two ovals are where they are on the Earth: about 66 degrees from the magnetic equator on the night side and 74 on the day side. The magnetic axis comes out at 80° N, 150° E. The planet turns below them, so a place at 66 to 70 degrees passes under one around midnight.
- Up to four curtains stand side by side, some 40 km apart, folded and curled. Rays along the field lines move through them, and a dim veil lies around; after midnight it breaks into patches.
- On most nights an aurora is weak. About every two and a half hours a storm brightens it within minutes, folds it and widens the oval, and dies down over an hour. When and how strong follows from the clock and the planet's seed, so the same time always has the same storm.
- Clouds, mountains and the air hide it, daylight outshines it, and the ground under a strong one is lit green.
- Only a world with a sea and air has them: Mars and the moons have no such field.

## How it works

After Lawlor and Genetti 2011, *Interactive Volume Rendering Aurora on the GPU*: where a curtain stands depends only on the foot of its field line, and its light and colour only on the height.

**Place.** A point between 85 and 400 km is followed down the field line of a dipole to 110 km. There `away` is its distance from the middle line of the oval, and `turn` its place around it, from midnight. Three sizes of noise, with cells of 450, 100 and 25 km, are added to `away`; curtains stand where the sum is a multiple of 42 km. The paper keeps a map of feet in place of this.

**Steps.** The distance to the next curtain sets the length of a step, between 2 and 45 km, at most 64 a ray. Within a step the sum is taken to change evenly, and the light across a curtain, exp(−|d| / 1.1 km), is integrated exactly. So a curtain is never missed, however thin.

**Colour.** `spectrum.ts` adds up five lines and bands by height and turns them into linear sRGB with the CIE 1931 observer:

| Source | Wavelength | Where |
|---|---|---|
| Atomic oxygen | 557.7 nm, green | from its lower edge up, thinning out over 36 km |
| Atomic oxygen | 630.0 nm, red | above 200 km: it takes 110 s to shed, and lower down collisions come first |
| Ionised nitrogen | 427.8 and 470.9 nm, violet and blue | where the electrons stop |
| Nitrogen | about 655 nm, deep red | a hem below the green, only in strong ones |

The harder the electrons, the lower the edge: 120 km in weak auroras, 96 km in the brightest. What a pure line has outside of sRGB is cut off.

**Brightness.** The engine's moonlight is some 5,000 times too strong beside sunlight for the eye's sake. Auroras keep about their place beside it: seen from the side, a bright curtain is a few times as bright as a moonlit land. Dim ones look grey, as they do to the eye, because of the [night sight](sky-and-atmosphere.md#moonlight-and-eclipses) of the tone mapping.

**Images.** The pass runs at a third of the scene's size each way, only while an oval may be in view, into two images: what is in front of the planet as seen from space, and the rest. `sky_composite` lays the first over everything and the second behind clouds and air. The four pixels of each square of two by two begin at different places in their first step, and the composite takes their mean, or the steps would show as ripples.

## Where it departs from the real ones

- Folds are noise that drifts at 0.4 to 3 km/s, not the motion of plasma. Real curls and surges are not simulated.
- Storms come more often than in a quiet year.
- The red line follows the green at once; the real one lags by a minute or two and is smoother.
- The oval is a circle, and its middle does not depend on the sun's activity.

## Limits

- Water does not mirror auroras.
- The light on the ground is the same all around the camera and does not flicker with the curtains.

## Constants that matter

| Value | Meaning | File |
|---|---|---|
| `POLE` | where the magnetic axis comes out | `src/aurora/index.ts` |
| `BRIGHTNESS` 0.7 | radiance of a curtain that sheds one unit over its height | `src/aurora/index.ts` |
| `STORM_EVERY` 9000 s | time between storms | `src/aurora/index.ts` |
| `FINENESS` 3 | scene pixels to a pixel of the pass | `src/aurora/index.ts` |
| `STEPS` 64 | most steps a ray takes | `src/aurora/aurora.wgsl` |
