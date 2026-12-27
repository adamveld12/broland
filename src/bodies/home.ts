/** The system the engine starts in: Terra, which is Earth-like but not Earth, its moon, and Mars with its two. */
import { GRAVITATION, type Body, type Orbit, type System } from "./body.ts";
import { DEIMOS, PHOBOS } from "./mars-moons.ts";
import { MARS } from "./mars.ts";

const AU = 149_597_870_700;
const YEAR = 365.25 * 86_400;

export const TERRA: Body = {
  name: "Terra",
  seed: 1,
  radius: 6_360_000,
  // 9.81 m/s² at sea level.
  mass: (9.81 * 6_360_000 ** 2) / GRAVITATION,
  day: 86_400,
  tilt: 0.409,
  minHeight: -8_000,
  maxHeight: 9_000,
  airHeight: 100_000,
  sea: true,
};

export const LUNA: Body = {
  name: "Luna",
  seed: 7,
  radius: 1_737_400,
  mass: 7.342e22,
  // It keeps one side to Terra.
  day: 2_360_592,
  // Leaning against its orbit, so that it stands 1.5° from upright in the system.
  tilt: -0.1167,
  minHeight: -9_000,
  maxHeight: 10_800,
  airHeight: 0,
  sea: false,
};

// At the start in the spring of its north, and in Terra's evening sky.
const MARS_ORBIT: Orbit = { axis: 1.5237 * AU, eccentricity: 0.0934, inclination: 0.0323, node: 0.866, periapsis: 5, anomaly: 1.54 };
/** Of its equator from the system's plane: the axis tilts further about the line that the orbit does. */
const MARS_EQUATOR = MARS_ORBIT.inclination + MARS.tilt;

export const HOME: System = {
  name: "Home",
  // Heavy enough for a year of 365.25 days.
  star: { name: "Sun", radius: 696_000_000, mass: (4 * Math.PI ** 2 * AU ** 3) / (GRAVITATION * YEAR ** 2), temperature: 5772 },
  bodies: [
    { body: TERRA, orbit: { axis: AU, eccentricity: 0, inclination: 0, node: 0, periapsis: 0, anomaly: 0 } },
    { body: LUNA, parent: "Terra", orbit: { axis: 384_400_000, eccentricity: 0.0549, inclination: 0.0898, node: 0, periapsis: 0, anomaly: 0 } },
    { body: MARS, orbit: MARS_ORBIT },
    // At the start the sun is in the afternoon over their near sides, clear of Mars.
    { body: PHOBOS, parent: "Mars", orbit: { axis: 9_375_000, eccentricity: 0.0151, inclination: MARS_EQUATOR + 0.0189, node: MARS_ORBIT.node, periapsis: 3.78, anomaly: 4.55 } },
    { body: DEIMOS, parent: "Mars", orbit: { axis: 23_457_000, eccentricity: 0.0002, inclination: MARS_EQUATOR + 0.0312, node: MARS_ORBIT.node, periapsis: 0, anomaly: 1.8 } },
  ],
};
