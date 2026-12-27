---
name: broland-shaders
description: "Rules and known traps for BROLAND's WGSL and the CPU code that repeats it. Use when writing or reviewing a .wgsl file, a value packed into a texture channel, a formula that exists on both CPU and GPU, or when something is black, missing, flickering or floating."
---

# Shaders and the code that repeats them

## NaN

A NaN in a texture that is read back into itself (the sea's waves, exposure, cloud history) never leaves, and takes the whole surface with it.

- `pow`, `sqrt` and `log` of anything that should be positive: prove it, or write it as a sum of terms that cannot be negative. `1 + tanh(a) * cos(b)` rounds to just under 0.
- `normalize` of a vector that can be zero, division by a length, and a segment whose ends are the same point.
- A time step that can be negative or zero.
- Correct the source of the value. A clamp at the end hides it from you and leaves it in the history.

## Formulas in two places

Ground height, features, wind, local air and ice exist in TypeScript and in WGSL: what is drawn must be what one walks on and what a simulator reads. Change both in the same commit, keep the same names and order, and compare them numerically over some thousand points, near edges most of all.

The pairs: `src/planet/terrain.ts` and `terrain.wgsl`, `src/planet/landforms.ts` and `landforms.wgsl`, `src/planet/biomes.ts` and `biomes.wgsl`, `src/vector/shape.ts` and `src/planet/features.wgsl`, `src/weather/local.ts` and `local.wgsl`, `src/weather/heat.ts` and `heat.wgsl`, `src/weather/pressure.ts` and `pressure.wgsl`, `src/rivers/ice.ts` and `ice.wgsl`.

## Precision

Positions from the planet's centre do not fit in `f32`. Subtract the camera or a tile's origin in double precision on the CPU, and send the difference. See `docs/explanation/planet-scale.md`.

## Packed channels and limits

- Before using a texture's free range or channel, search for every reader of it. Filtering mixes neighbours, so a sign or a flag needs a value on the other side that filters well.
- A fixed-size list (segments and areas of a tile, lights, points) drops things when it is full. Count the worst case over the planet, and log when it overflows. A missing lake in one tile looks like a cliff in the water.
- Varyings, bindings and storage buffers are near the device's limits: `src/shell/device.ts` says what is asked for.

## Levels of detail

A feature must agree between neighbouring levels, or it steps where tiles meet. Fade it out before it gets smaller than a sample. Do not pull far things towards the camera to win the depth test: they show through hills.

## Cost

WebKit (Safari, Tern) runs a fragment shader once for every sample of a 4-sample pass, whatever the shader: heavy shading that covers much of the screen stays in single-sample passes (`docs/reference/frame.md`).

The limits are 7 ms of GPU time a frame and 2.5 GB of GPU memory. A branch on a value that is the same for a whole draw is cheap, a texture read for every pixel is not. Measure as `broland-measure-performance` says.
