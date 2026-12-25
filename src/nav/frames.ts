/**
 * Planet motion as a function of time, and conversions between the three frames.
 *
 * System and planet axes are parallel; the orbit lies in their x-y plane,
 * counter-clockwise seen from +z. The planet's spin axis (north) is surface +z,
 * tilted by axialTilt from the orbit normal about planet +x. It turns eastward.
 */
import { AU, PLANET, type FrameId, type Quat, type Vec3 } from "../contracts";
import { add, copy, cross, quatConjugate, quatCopy, quatFromAxisAngle, quatMul, rotate, sub, type MQuat, type MVec3 } from "./math";

const ORBIT_RATE = (2 * Math.PI) / PLANET.yearLength;
const SPIN_RATE = (2 * Math.PI) / PLANET.dayLength;
const TILT = quatFromAxisAngle([1, 0, 0], PLANET.axialTilt);
/** Angular velocity of the surface frame, in planet axes. */
export const SPIN: Vec3 = rotate(TILT, [0, 0, SPIN_RATE]);

/** Planet centre in the system frame. */
export function planetPosition(time: number, out: MVec3 = [0, 0, 0]): MVec3 {
  const a = time * ORBIT_RATE;
  out[0] = AU * Math.cos(a);
  out[1] = AU * Math.sin(a);
  out[2] = 0;
  return out;
}

export function planetVelocity(time: number, out: MVec3 = [0, 0, 0]): MVec3 {
  const a = time * ORBIT_RATE;
  out[0] = -AU * ORBIT_RATE * Math.sin(a);
  out[1] = AU * ORBIT_RATE * Math.cos(a);
  out[2] = 0;
  return out;
}

const spin: MQuat = [0, 0, 0, 1];
const POLE: Vec3 = [0, 0, 1];

/** Rotation from surface axes to planet (and system) axes. */
export function surfaceRotation(time: number, out: MQuat = [0, 0, 0, 1]): MQuat {
  quatFromAxisAngle(POLE, (time % PLANET.dayLength) * SPIN_RATE, spin);
  return quatMul(TILT, spin, out);
}

const rot: MQuat = [0, 0, 0, 1];
const tmp: MVec3 = [0, 0, 0];
const planetP: MVec3 = [0, 0, 0];

export function convertPosition(p: Vec3, from: FrameId, to: FrameId, time: number, out: MVec3 = [0, 0, 0]): MVec3 {
  if (from === to) return copy(p, out);
  if (from === "surface") rotate(surfaceRotation(time, rot), p, out);
  else if (from === "system") sub(p, planetPosition(time, tmp), out);
  else copy(p, out);
  if (to === "surface") return rotate(quatConjugate(surfaceRotation(time, rot), rot), out, out);
  if (to === "system") return add(out, planetPosition(time, tmp), out);
  return out;
}

/** `p` is the position in `from`; a velocity is always relative to its own frame. */
export function convertVelocity(v: Vec3, p: Vec3, from: FrameId, to: FrameId, time: number, out: MVec3 = [0, 0, 0]): MVec3 {
  if (from === to) return copy(v, out);
  convertPosition(p, from, "planet", time, planetP);
  if (from === "surface") {
    rotate(surfaceRotation(time, rot), v, out);
    add(out, cross(SPIN, planetP, tmp), out);
  } else if (from === "system") sub(v, planetVelocity(time, tmp), out);
  else copy(v, out);
  if (to === "surface") {
    sub(out, cross(SPIN, planetP, tmp), out);
    return rotate(quatConjugate(surfaceRotation(time, rot), rot), out, out);
  }
  if (to === "system") return add(out, planetVelocity(time, tmp), out);
  return out;
}

/** `q` rotates camera space into the axes of `from`. */
export function convertOrientation(q: Quat, from: FrameId, to: FrameId, time: number, out: MQuat = [0, 0, 0, 1]): MQuat {
  const turning = from === "surface";
  if (turning === (to === "surface")) return quatCopy(q, out);
  surfaceRotation(time, rot);
  if (!turning) quatConjugate(rot, rot);
  return quatMul(rot, q, out);
}
