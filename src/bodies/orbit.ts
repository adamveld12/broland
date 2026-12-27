/** Motion on a fixed ellipse, straight from the time: any date at once, nothing is integrated. */
import type { MVec3 } from "../nav/math.ts";
import { GRAVITATION, type Orbit } from "./body.ts";

/** Seconds for one turn. `mass` is what holds the orbit: the parent's, for a moon with its own added. */
export const periodOf = (axis: number, mass: number): number => 2 * Math.PI * Math.sqrt(axis ** 3 / (GRAVITATION * mass));

export const meanAnomaly = (orbit: Orbit, period: number, time: number): number => orbit.anomaly + (time % period) * ((2 * Math.PI) / period);

/** Kepler's equation E - e sin E = M, by Newton's method, for eccentricity below 1. */
function eccentricAnomaly(mean: number, e: number): number {
  const m = mean - 2 * Math.PI * Math.round(mean / (2 * Math.PI));
  // On a long ellipse only a start at the far point is certain to converge.
  let E = e < 0.8 ? m + e * Math.sin(m) : Math.PI * Math.sign(m);
  for (let i = 0; i < 60; i++) {
    const step = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
    E -= step;
    if (Math.abs(step) < 1e-13) break;
  }
  return E;
}

/** Position and velocity about the parent's centre, in the system's axes. */
export function orbitState(orbit: Orbit, mass: number, time: number, position: MVec3, velocity: MVec3): void {
  const { axis, eccentricity: e } = orbit;
  const period = periodOf(axis, mass);
  const E = eccentricAnomaly(meanAnomaly(orbit, period, time), e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const minor = axis * Math.sqrt(1 - e * e);
  const rate = (2 * Math.PI) / period / (1 - e * cosE);

  // The orbit's plane in the system: x toward the nearest point (p), y a quarter turn on (q).
  const cn = Math.cos(orbit.node);
  const sn = Math.sin(orbit.node);
  const ci = Math.cos(orbit.inclination);
  const si = Math.sin(orbit.inclination);
  const cw = Math.cos(orbit.periapsis);
  const sw = Math.sin(orbit.periapsis);
  const px = cn * cw - sn * ci * sw;
  const py = sn * cw + cn * ci * sw;
  const pz = si * sw;
  const qx = -cn * sw - sn * ci * cw;
  const qy = -sn * sw + cn * ci * cw;
  const qz = si * cw;

  const x = axis * (cosE - e);
  const y = minor * sinE;
  position[0] = px * x + qx * y;
  position[1] = py * x + qy * y;
  position[2] = pz * x + qz * y;
  const vx = -axis * sinE * rate;
  const vy = minor * cosE * rate;
  velocity[0] = px * vx + qx * vy;
  velocity[1] = py * vx + qy * vy;
  velocity[2] = pz * vx + qz * vy;
}
