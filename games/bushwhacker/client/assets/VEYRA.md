# Veyra S2 developer notes

Use aircraft ID `veyra`. The S2 is a fictional twin turbofan with a black finish and red accent stripe. Its flight deck has a sculpted glare shield, twelve switches, two linked control wheels, paired power levers, two small controller displays and three large screens.

## Camera and panel

Controls opens a centered aisle view. Cockpit uses the left seat. Switches magnifies the original control channels. The observer view hides CabinBacks for visibility. The GLB retains both seat backs. Use PilotEye for the left seat in the host. Stick and StickR share pitch and roll. Throttle and ThrottleR follow their respective power settings.

The single InstrumentPanel mesh has two textured quads. The 2160 × 750 live atlas uses rows 0 through 449 for the three main displays. Rows 450 through 749 use the leftmost 514 pixels for the two center controller readouts. Use bindCockpit or paintPanel and retain the supplied UVs. The small screens repeat live values. They have no touch menus. The center compass is a heading reference with no route or terrain data.

## Simulation values

| Item | Simulation target | Implementation |
| --- | --- | --- |
| Length × span × height | 12.99 × 12.12 × 4.54 m | Checked against deployed-gear GLB bounds within 1 mm |
| MTOW | 5,035 kg | Fully fueled start mass. Other payload stays fixed |
| Powerplant | Two turbofans, 2,050 lbf each | 9,119 N static thrust per engine before lapse |
| Maximum cruise | 422 KTAS at FL300, ISA | Upper bound of the preview speed selector |
| Maximum cruise altitude | 13,106 m | Reference metadata |
| NBAA IFR range with four occupants | 2,865 km | Reference metadata |
| Takeoff distance at sea level, ISA, MTOW | 1,128 m | Reference metadata |
| Landing distance with four occupants | 829 m | Reference metadata |
| Usable fuel | 471.62 US gal | Rounded to 1,785 L with estimated 0.8 kg/L |

The supplied takeoff regression on flat ground reached first loss of contact near 920 m and passed an origin height of 12.3 m near 1,054 m. It uses zero wind, constant 1.225 kg/m³ density, full starting fuel and a scripted input sequence in test-jet.cjs. These markers differ from certified field-distance procedures. Cruise, range, takeoff and landing performance have not been validated against a flight manual. Do not use the simulation for operations or training.

## Run the jet

Open index.html. Air start initializes 105 m/s TAS, 120 m above the sampled surface with gear stowed. Surface start initializes with gear deployed. Select Switches for the interactive bank above the instruments. A/T targets true airspeed. It does not hold altitude. Pilot input still controls pitch, roll, rudder and trim.

For a reproducible departure in this simulation, select Surface start, zero the demo wind and gust controls, release brakes, select approximately 18° flaps, and increase power to full. The automated regression uses 32% pull from 57 m/s until the aircraft origin reaches 6 m. The jet continues to accelerate. Return the stick to center and adjust power, pitch and trim for the desired flight path. Gear retracts over four seconds. The preview inhibits retraction while loaded. Ground spoilers deploy automatically with weight on wheels, speed above 12 m/s, power below 30% and spoilers armed.

## Host integration

```js
import { addPlane } from './three-example.mjs'
const command = {
  power: 0.19, gearDown: false, spoilers: true,
  autoThrottle: false, targetMps: 105,
  ignition: true, ignitionL: true, ignitionR: true,
  pitch: 0, roll: 0, yaw: 0, trim: 0, rollTrim: 0, rudderTrim: 0
}
const jet = await addPlane({
  THREE, scene, loader, id: 'veyra', start: 'air',
  controls: () => command,
  airframeInput: () => ({nav: true, strobe: true, landing: false, taxi: false})
})
// Read jet.flight.state and call jet.close() when unloading.
```

Optional powerL and powerR override the common throttle when speed hold is off. Supply commands every frame. Use ignitionL and ignitionR for the individual engine switches. Turning off one engine cuts its thrust, reduces fuel flow and creates an asymmetric yaw moment. The fan-speed indicators decay over time. The automatic speed controller commands both levers and is inhibited on the ground. It uses a bounded proportional-integral law. There is no emergency Autoland, certified autopilot, flight management system or avionics replica.

Two additional stations sample air density at each engine. Thrust varies with local density, Mach and independent spool states. The simulation uses a simplified low-speed pitching moment from engine height, with modeled stabilizer compensation blended in by 50 m/s. Fuel flow uses a thrust-based estimate with a per-engine idle term. The drag law includes gear, spoilers and a Mach penalty above 0.69. Wing area, inertia, aerodynamic coefficients, spool times and control authority are estimates. This model does not resolve transonic shocks or calculate a specific efficiency benefit from the engine mounting arrangement.

The aircraft has 14 probes, including wheels, engine inlets, wing stations, tail, radome, belly and tip clearance. The model has no propeller. For independent integrations use FanL and FanR, WheelNose, StrutNose, SpoilerL and SpoilerR. Gear animation translates and hides the assemblies with no bay doors or detailed folding linkage. With external probes supply gear from 0 stowed to 1 deployed and ignore wheel contact in transit.

| Hook | Data |
| --- | --- |
| Physics state | n1L and n1R in percent, thrustL and thrustR in newtons, mach, gear, spoilers, powerL, powerR |
| Rig inputs | n1L, n1R, throttleL, throttleR, gear, spoilers, WheelNoseMps, steering, ignitionL, ignitionR, autoThrottle |
| Gauge inputs | n1L, n1R, mach, gear, spoilers, flaps, autoThrottle as 0 or 1, plus common telemetry |

Use test-jet.cjs to exercise both engines, asymmetric power, gear, fuel cutoff, speed control, takeoff and ground spoilers.
