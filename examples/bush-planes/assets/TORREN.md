# Torren developer handoff

Use the **torren** ID for the standard-length Torren T4 with six blades per propeller. **torrenpolar** represents a modernized polar Torren with eight-blade propellers. Both have a high wing, raised rear ramp contour, four separate propeller pivots, two tandem main bogies and a twin-wheel nose assembly. Each includes a simplified digital cockpit with four live RPM readouts and four power levers.

## Mount in Broland

Supply the host scene, a GLTFLoader and the same Three.js namespace used by the scene. Keep the camera local. Follow START-HERE.md for coordinate transforms and the floating origin.

```js
import { addPlane } from './three-example.mjs'
const cmd = {
  rampOpen: false, power: 0, gearDown: true, skisDown: true, brake: true,
  ignition: true, ignitionL: true, ignitionR: true, spoilers: true,
  pitch: 0, roll: 0, yaw: 0, flaps: 0, trim: 0, rollTrim: 0, rudderTrim: 0
}
const lights = { nav: true, strobe: true, taxi: true, landing: false }
const plane = await addPlane({
  THREE, loader, scene, sim: window.broland.sim, id: 'torrenpolar',
  start: 'surface', controls: () => cmd, airframeInput: () => lights
})
// Change cmd or lights from the host controls. Call plane.close() on removal.
```

For an airborne start use start set to air, power 0.46, gearDown false and brake false. In index.html choose the aircraft, select Surface start, and use Gear or Overview. On the LC, use Skis down / Wheels at rest or in flight. The button selects the requested mode. The mechanism waits while rolling above 1 m/s. The gear takes four seconds and the ski carriage travels 0.38 m in about 1.65 seconds. Skis default to deployed relative to the gear. Gear up stows both. In the lab the snow background is illustrative. In Broland the pilot selects ski mode manually. Snowfall fraction does not measure snow cover.

## Signals

- Engines 1 through 4 run from port outboard to starboard outboard. Send power from 0 to 1, or powerL / powerR for each pair. Optional power1 through power4 override individual engines. The master, bank and individual ignition switches must all allow operation. Set ignition3 to false for a single-engine shutdown.
- The state exposes propRPM and engineKW arrays, thrustL and thrustR in N, flowLph, fuelL, mass and mach. The panel accepts rpm1 through rpm4, gear and skisDown in addition to the shared telemetry. Use fromFlight(state) for automatic updates.
- BushPlanes.rigInputs(state) drives Prop1 through Prop4, paired levers, animated switches, lights when merged with the lighting inputs, and the moving gear. The arm switch uses spoilersArmed on the rig and spoilers in the command. The landing spoiler response is a generic simulation aid. This cockpit is a common virtual layout.
- WheelL and WheelLA use the left bogie speed. WheelR and WheelRA use the right. WheelNose steers both front tires. The LC uses SkiL, SkiR and TailSki. TailSki is the shared rig key for the **nose ski** on this tricycle aircraft. Each ski has two slope probes. The state supplies skis in radians, skiLift in metres and gear as 0 to 1. Pass all three and rampRad to worldPoints when using an external loop.
- All 21 J or 27 LC samples retain their index. Both use local wind and density at each engine and wing, the tail airflow, and terrain at active contacts. The LC switches contact sets at 0.16 m ski lift. Skis use sliding friction with a brake drag approximation. A single terrain contact represents each bogie. No support for floating on water, soft snow sinkage or frozen lake operations is modeled.

## Model limits and checks

The shaft model uses density lapse, spool lag and a speed-limited thrust curve. Each engine contributes yaw at its own lateral station. Running engines consume 75 L/h each plus 0.302 L per kWh of shaft output. Fuel mass uses 0.8 kg/L. Full masses, tank capacities, inertia, aerodynamic coefficients, fuel flow, RPM scheduling, friction and thrust curves are simulation assumptions. The variants share a simplified 29.79 m hull and nominal 40.41 m span. The ski installation adds 0.16 m below the wheel plane. The gear translates into the hull and hides at full retraction. There is no feathering, reverse thrust, full systems simulation or flight-test calibration.

Run node test-transport.cjs for reproducible synthetic takeoffs, fuel, engine failure and gear checks. These tests use flat terrain and zero wind. Simulated takeoff distances and handling are unsuitable for real flight planning.

## Ramp and flight deck integration

Choose Cockpit for the left pilot, Controls for the two-seat overview, Switches for the switch strip and Cargo for the rear opening. RAMP is the fourth switch from the left. The Open ramp button and the physical switch share one command. The lab also accepts window.BushAirframe.update({rampOpen:true}) and the matching false command. Surface start resets the command. For a loading demonstration, choose Surface start, brake, then open the ramp.

In the addPlane example, change cmd.rampOpen at runtime. Flight state and render poses update each frame. The command is reversible in transit. While paused the mechanism holds. The upper CargoDoor opens through 47 degrees in two simulation seconds, then CargoRamp lowers over four seconds. Closing reverses the order. In the air the deck stops level relative to the cargo floor. On contact the angle adapts to pitch and terrain sampled at rampTip. The tip is a clearance probe. The old ramp strike index now tracks the fixed sill. A separate rampTip point is appended at the final index. Keep that point ordered.

```js
cmd.rampOpen = true
// Read during onPose or after simulation steps.
const s = plane.flight.state
const { rampOpen, door, ramp, rampRad } = s
// Later, reverse the sequence.
cmd.rampOpen = false
```

| Field or node | Contract |
| --- | --- |
| rampOpen | Boolean target. Dispatch from SwitchRampOpen via its extras.switch value. |
| door, ramp | Actual normalized travel, 0 closed through 1 open. Also available from fromFlight for gauges. |
| rampRad | Current local X rotation in radians. Supply to worldPoints with the aircraft pose. |
| CargoRampRad, CargoDoorRad | Optional exact local angle overrides for the rig. Positive X lowers the ramp and raises the forward edge of the upper door. |
| CargoCycle | Standalone 12-second GLB demo clip. Stop the clip before driving those nodes procedurally. |
| PilotEye | Left-seat glTF camera. In the Three.js integration use plane.cockpit.eye and update its aspect ratio and projection matrix for your viewport. |
| Stick, StickR | Linked left and right yokes. |
| Throttle, Throttle2, Throttle3, ThrottleR | Engines 1 to 4, in order. The throttles array drives independent positions. |

For a standalone animation, bind the GLB using bindAirframe and call rig.update({rampOpen:true}, dt) each frame. This uses a nominal 36.5-degree loading rotation. For externally driven poses send door and ramp together, plus CargoRampRad when terrain adjustment is available. Use BushPlanes.rigInputs(s) to obtain all three automatically. The lab and addPlane already make that connection. The command hook is independent of gauge display overrides.

The left-seat cockpit uses a 2160 × 500 live panel. It contains duplicate attitude displays, an engine and fuel section with a ramp annunciator, a heading display, and analog indicators. The 13 modeled switch handles are interactive. Overhead and sidewall details are decorative. The two variants share this visual interpretation of the reference photo.

The simulation adds 0.005 times door plus 0.012 times ramp to the drag coefficient. Timing, drag, hydraulic travel and terrain limits are simulation assumptions. One tip sample cannot represent cross-slope or obstacles. There is no load collision, pressure interlock, personnel logic or certified operating envelope. Run node test-cargo.mjs for the sequence, interruption, airborne and surface checks.
