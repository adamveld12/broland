/**
 * The bodies of a system at a time, in its axes: the star at the origin, x-y the plane, z north.
 * A body's surface axes turn with it: z its north pole, x its prime meridian.
 */
import { add, addScaled, copy, cross, length, normalize, quatConjugate, quatFromAxisAngle, quatMul, rotate, set, sub, type MQuat, type MVec3 } from "../nav/math.ts";
import type { Vec3 } from "../contracts.ts";
import { upAt } from "./shape.ts";
import { GRAVITATION, type Placed, type System } from "./body.ts";
import { meanAnomaly, orbitState, periodOf } from "./orbit.ts";

export function placedOf(system: System, name: string): Placed {
  for (const placed of system.bodies) if (placed.body.name === name) return placed;
  throw new Error(`no body "${name}" in system "${system.name}"`);
}

const parentOf = (system: System, { parent }: Placed): Placed | undefined => (parent === undefined ? undefined : placedOf(system, parent));

/** The mass that holds its orbit. A year is set by the star alone, a month by planet and moon together. */
const orbitMass = (system: System, placed: Placed): number => {
  const parent = parentOf(system, placed);
  return parent ? parent.body.mass + placed.body.mass : system.star.mass;
};

export const orbitalPeriod = (system: System, placed: Placed): number => periodOf(placed.orbit.axis, orbitMass(system, placed));

const stepPosition: MVec3 = [0, 0, 0];
const stepVelocity: MVec3 = [0, 0, 0];

/** Position and velocity of a body's centre in the system, its parents' motion added. */
export function bodyState(system: System, placed: Placed, time: number, position: MVec3, velocity: MVec3): void {
  set(0, 0, 0, position);
  set(0, 0, 0, velocity);
  for (let at: Placed | undefined = placed; at; at = parentOf(system, at)) {
    orbitState(at.orbit, orbitMass(system, at), time, stepPosition, stepVelocity);
    add(position, stepPosition, position);
    add(velocity, stepVelocity, velocity);
  }
}

/**
 * A moon whose day is its month to within 1 % keeps one side to its parent. Its
 * turn then follows the orbit's period exactly, or the face would creep round.
 */
function lockedPeriod(system: System, placed: Placed): number | undefined {
  if (placed.parent === undefined) return undefined;
  const period = orbitalPeriod(system, placed);
  return Math.abs(placed.body.day / period - 1) < 0.01 ? period : undefined;
}

const X: Vec3 = [1, 0, 0];
const Z: Vec3 = [0, 0, 1];
const node: MQuat = [0, 0, 0, 1];
const lean: MQuat = [0, 0, 0, 1];
const spin: MQuat = [0, 0, 0, 1];

/** The axis: the orbit's plane, then the tilt further about the same line. */
function axisRotation({ orbit, body }: Placed, out: MQuat): MQuat {
  quatFromAxisAngle(Z, orbit.node, node);
  quatFromAxisAngle(X, orbit.inclination + body.tilt, lean);
  return quatMul(node, lean, out);
}

/** One turn of a body as it is drawn, s: a locked moon's is its month. */
export const turnPeriod = (system: System, placed: Placed): number => lockedPeriod(system, placed) ?? placed.body.day;

/** Rotation from a body's surface axes to system axes. */
export function bodyRotation(system: System, placed: Placed, time: number, out: MQuat = [0, 0, 0, 1]): MQuat {
  const locked = lockedPeriod(system, placed);
  const { day } = placed.body;
  // Locked: the prime meridian faces the parent at the nearest and furthest points
  // and sways to either side between them, as the Moon's does.
  const angle =
    locked === undefined
      ? (time % day) * ((2 * Math.PI) / day)
      : placed.orbit.periapsis + meanAnomaly(placed.orbit, locked, time) + Math.PI;
  quatFromAxisAngle(Z, angle, spin);
  return quatMul(axisRotation(placed, out), spin, out);
}

const axes: MQuat = [0, 0, 0, 1];

/** Angular velocity of the surface axes, in system axes. */
export function bodySpin(system: System, placed: Placed, out: MVec3 = [0, 0, 0]): MVec3 {
  const rate = (2 * Math.PI) / turnPeriod(system, placed);
  return rotate(axisRotation(placed, axes), set(0, 0, rate, out), out);
}

export function sphereOfInfluence(system: System, placed: Placed): number {
  const holder = parentOf(system, placed)?.body.mass ?? system.star.mass;
  return placed.orbit.axis * (placed.body.mass / holder) ** 0.4;
}

/** Within this of its centre a body takes over. A small moon's sphere of influence can lie inside it. */
export const takeoverRadius = (system: System, placed: Placed): number => Math.max(sphereOfInfluence(system, placed), 10 * placed.body.radius);

const HYSTERESIS = 1.02;
const centre: MVec3 = [0, 0, 0];
const drift: MVec3 = [0, 0, 0];
const away: MVec3 = [0, 0, 0];

/**
 * The body a point in system axes belongs to, undefined far from all of them.
 * Of those in reach the one with the smallest reach wins, so a moon over its
 * planet. `current` holds on 2 % further out, so that a craft at an edge does not flicker.
 */
export function bodyAt(system: System, point: Vec3, time: number, current?: Placed): Placed | undefined {
  let found: Placed | undefined;
  let smallest = Infinity;
  for (const placed of system.bodies) {
    const reach = takeoverRadius(system, placed);
    if (reach >= smallest) continue;
    bodyState(system, placed, time, centre, drift);
    if (length(sub(point, centre, away)) < (placed === current ? reach * HYSTERESIS : reach)) {
      found = placed;
      smallest = reach;
    }
  }
  return found;
}

const turned: MQuat = [0, 0, 0, 1];

/** Up at `offset` from a body's centre, both in system axes. */
export function upBeside(system: System, placed: Placed, offset: Vec3, time: number, out: MVec3 = [0, 0, 0]): MVec3 {
  if (!placed.body.axes) return normalize(offset, out);
  bodyRotation(system, placed, time, turned);
  upAt(placed.body, rotate(quatConjugate(turned, turned), offset, out), out);
  return rotate(quatConjugate(turned, turned), out, out);
}

/** Adds the pull of a mass at `from` to `out`. */
function pull(point: Vec3, from: Vec3, mass: number, out: MVec3): void {
  sub(from, point, away);
  addScaled(out, away, (GRAVITATION * mass) / length(away) ** 3, out);
}

const ORIGIN: Vec3 = [0, 0, 0];
const at: MVec3 = [0, 0, 0];

/** m/s² at a point in system axes, from the star and every body: as strong as from its centre, and straight down. */
export function gravityAt(system: System, point: Vec3, time: number, out: MVec3 = [0, 0, 0]): MVec3 {
  copy(point, at);
  set(0, 0, 0, out);
  pull(at, ORIGIN, system.star.mass, out);
  for (const placed of system.bodies) {
    bodyState(system, placed, time, centre, drift);
    if (placed.body.axes) {
      const far = length(sub(at, centre, away));
      addScaled(out, upBeside(system, placed, away, time, away), (-GRAVITATION * placed.body.mass) / far ** 2, out);
    } else pull(at, centre, placed.body.mass, out);
  }
  return out;
}

/** m/s² of a body's centre along its ellipse and its parents', in system axes. */
export function bodyAcceleration(system: System, placed: Placed, time: number, out: MVec3 = [0, 0, 0]): MVec3 {
  set(0, 0, 0, out);
  for (let link: Placed | undefined = placed; link; link = parentOf(system, link)) {
    const mass = orbitMass(system, link);
    orbitState(link.orbit, mass, time, centre, drift);
    pull(centre, ORIGIN, mass, out);
  }
  return out;
}

const rotation: MQuat = [0, 0, 0, 1];
const turn: MVec3 = [0, 0, 0];
const swept: MVec3 = [0, 0, 0];
const p: MVec3 = [0, 0, 0];
const v: MVec3 = [0, 0, 0];

/**
 * A craft's position and velocity from one body's surface axes to another's;
 * undefined stands for the system's axes. A velocity is always relative to its
 * own axes. The outputs may be the inputs.
 */
export function convertState(
  system: System,
  position: Vec3,
  velocity: Vec3,
  from: Placed | undefined,
  to: Placed | undefined,
  time: number,
  outPosition: MVec3,
  outVelocity: MVec3,
): void {
  copy(position, p);
  copy(velocity, v);
  if (from !== to) {
    if (from) {
      bodyRotation(system, from, time, rotation);
      rotate(rotation, p, p);
      rotate(rotation, v, v);
      add(v, cross(bodySpin(system, from, turn), p, swept), v);
      bodyState(system, from, time, centre, drift);
      add(p, centre, p);
      add(v, drift, v);
    }
    if (to) {
      bodyState(system, to, time, centre, drift);
      sub(p, centre, p);
      sub(v, drift, v);
      sub(v, cross(bodySpin(system, to, turn), p, swept), v);
      quatConjugate(bodyRotation(system, to, time, rotation), rotation);
      rotate(rotation, p, p);
      rotate(rotation, v, v);
    }
  }
  copy(p, outPosition);
  copy(v, outVelocity);
}
