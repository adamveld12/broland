# Flight model and verification

## Scope

The dynamics below are shared across six aircraft. The piston propulsion, 0.72 kg/L fuel density and power-based consumption figures apply to Kestrel, Osprey and Lynx. See VEYRA.md for the separate turbofan law, 0.8 kg/L fuel density, tricycle gear, spoilers and test conditions. See TORREN.md for the turboprop, ski and wheel model. Jet temperature comes from the center sample for speed of sound, with a standard lapse-rate fallback.

## Shared bush configuration

Kestrel, Osprey and Lynx use one 111.855 kW powerplant and the same 16.583 m² wing. Each kit changes mass, drag, inertia and contact stations. Replacing the old floatplane engine increases the time needed to lift off water. The flat-water regression now allows 26.25 seconds of power for the Osprey. This is a test window only. See TANDEM.md for geometry references and the gear change API.

## Dynamics

The integrator advances three translational and three rotational degrees of freedom. Position and velocity are local east, north and up. Forces, moments and angular rates are accumulated in forward, right and down body axes. Translation uses force divided by current mass plus gravity. Angular acceleration uses diagonal inertia and the gyroscopic cross product. The orientation triad rotates by the integrated body rate. Heading, pitch and bank are extracted for display and the next step.

The Broland adapter calls one persistent probe per aircraft, maintains index order, and holds integration until all samples are ready. It uses real step.dt capped at 100 ms, divided into steps no longer than 5 ms. It does not integrate weatherDt. Pause holds motion, wheel spin, strobe phase and fuel use. A jump rebuilds the local frame and probe and respawns at the configured start with remaining fuel. An explicit restart reloads the selected start fuel. Sample objects belong to the current callback.

## Environmental inputs

| Broland source | Use |
| --- | --- |
| frame.point and frame.local | Transform probe positions, world directions, wind, surface velocity and normals |
| center wind and airDensity | Air-relative translation, dynamic pressure, engine derating |
| left and right wing wind and density | Independent section incidence, dynamic pressure and rolling moment |
| tail wind and density | Tail incidence, sideslip and control moments |
| ground | Terrain fit, independent gear penetration, ski angle targets and seabed strikes |
| water.height, normal and rise | Wave contact plane, movement within a frame, normal loading and damping |
| water.velocity | Float speed and lateral slip relative to water |
| ready and water presence | Warmup, dry land and incompatible landing surfaces |

The engine already supplies density. Humidity, temperature and pressure are not applied a second time. Rain and cloud do not set friction. Broland does not report snowpack. Lynx uses dry terrain with assumed sliding friction. The offline environment only approximates these signals.

## Aerodynamics and propulsion

At each wing station the section velocity is the aircraft velocity minus local wind plus angular rate crossed with station offset. Dynamic pressure uses half density times squared section speed. Lift grows with angle of attack, flap extension and differential aileron deflection. Past the configured stall angle it blends toward a separated-flow approximation. Drag includes zero-lift, induced, flap and post-stall terms. Each wing contributes half the reference area. Pitch and yaw use reduced tail coefficients, slipstream authority and rate damping. Roll trim adds up to ±3° of differential aileron before the wing lift calculation. Rudder trim adds up to ±6° before the yaw moment calculation. Combined pilot and trim commands saturate at ±22° and ±30° respectively. These estimated limits apply to all six models. Pitch trim retains its separate pitching moment. Stick travel is rate-limited. Flaps require about 4.2 seconds for full travel.

Model-specific values in physics include tankL, maxKW, inertia in kg·m², cl0, slope per radian, stallDeg, efficiency and trimRad. The top-level mass is the full-fuel mass. Engine shaft power varies with throttle, density and RPM response. Propulsive force is bounded by static thrust and decreases with forward airspeed. RPM moves toward an idle-to-full target with first-order lag. Propeller angle integrates RPM. The engine is simplified and does not model mixture, magnetos, carburetor icing or propeller governor dynamics.

Piston fuel flow in L/h is 2 + 0.356 times delivered shaft power in kW while running. Each litre burned reduces mass by 0.72 kg. Tank position is treated as the center of mass and inertia stays fixed. An empty tank or ignition off removes power and fuel flow. RPM spins down. The aircraft can glide. Restoring fuel with ignition on restarts the simplified engine.

## Contact models

- Kestrel supports the aircraft at the two tires and tailwheel. Normal forces come from spring compression and contact velocity. Rolling resistance, braking, lateral slip and steering act at each station. Axle angles integrate signed rolling speed divided by tire radius. Airborne wheels coast down and braking accelerates spin-down.
- Osprey uses eight float stations. Displacement increases with immersion. A speed-dependent factor approximates planing. Wave-normal support, drag and slip produce forces and moments. It has no wheel brakes.
- Lynx uses two contacts on each main ski and one on the tail ski. Each main ski tracks the sampled fore-aft slope relative to fuselage pitch, blending toward a tip-up airborne rest angle. The single tail contact follows pitch near the ground. Pressure, damping, sliding friction and lateral slip act at the rotated contact points. Brake is an approximate drag command.

A wingtip or prop strike, incompatible surface, float bottom contact or contact normal speed below −6.5 m/s stops the aircraft. This is an illustrative impact threshold. There is no damage, wake, surf, building collision or deformable snow model. Aircraft remain in one local frame with a spherical height correction. Follow the aircraft with the host camera, stay within the sampled region and reset for distant travel. These approximations are intended for normal bush flying. Spins, inverted flight, deep stalls and rough-water impacts are not calibrated.

## Regression checks

Run these commands from the extracted folder using Node.js.

```sh
node mesh-budget.mjs
node test-jet.cjs
node test-transport.cjs
node test-cargo.mjs
node test-tandem.mjs
node test.cjs
node test-flight.cjs
node test-trim.mjs
node test-airframe.mjs
node verify.mjs
```

The scripts check registration and cleanup, delayed samples, clock handling, reduced-power approaches, density response, asymmetric wind, stall onset, fuel cutoff and restart, takeoff, wheel speed differences, ski articulation, waves, animations, instruments and GLB structure. They demonstrate behavior of the implementation under controlled inputs. They do not establish real-aircraft accuracy or live compatibility with the host engine.
