# Flight lab

A test bench for the six aircraft of the [bush planes](../../games/bushwhacker/client/README.md) kit: its flight model in a synthetic world, its models with their moving parts, and every switch and reading beside them. It does not use the engine.

```sh
mise exec -- bun run example flight-lab dist-examples/flight-lab
bunx serve dist-examples/flight-lab
```

## What it shows

- Kestrel, Osprey, Lynx, Veyra S2, Torren T4 and Torren T4 Polar. The first three are one airframe on wheels, floats or skis.
- Flat ground, snow or waves, with wind and gusts you set. Start in the air or on the surface.
- Stick, rudder, throttle, trim, flaps and brake; gear, skis, spoilers, autothrottle, engines, cargo ramp, cabin door, lights and fuel.
- Flight, motion and engine readings, a compass, the height over the last 30 seconds, the sample points with their clearance, and each model's size and triangle count.
- Views from outside (drag to orbit, scroll to zoom) and from the pilot's seat, where the switches can be clicked. Shift-click steps flaps and trim back.
- The model, its sample points and its specification to download.

**Run check** moves every visible part without touching the flight.

The backslash key opens the video settings, which here hold the UI scale only, and the backquote key the debug HUD.

## Files

| File | What it is |
|---|---|
| `main.ts` | The page, the scenario, the views and the readings |
| `demo.ts` | The synthetic world, in the shape of `window.broland.sim` |
| `../shared/draw.ts` | A small WebGL 2 renderer for the kit's GLB files |
| `files.json` | What is copied from the kit: flight model, models, points and specifications |

The flight model (`bush-planes.js`), the moving parts (`airframe.mjs`) and the gauges (`instruments.mjs`) are the kit's own files.

## Left out

The kit's own dashboard has these and this page does not:

- **Connect Broland**, which samples a running engine instead of the synthetic world. Fly there in the [bush planes](../../games/bushwhacker/client/README.md) example.
- Sliders that move single parts, and the `BushCockpit` and `BushAirframe` hooks that feed the gauges and parts from a script.
- Landing and taxi lights only glow; they light nothing around them.
