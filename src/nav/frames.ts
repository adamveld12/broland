/**
 * A body's motion as a function of time, and conversions between the three frames.
 *
 * System and planet axes are parallel; the orbit lies in their x-y plane,
 * counter-clockwise seen from +z. The body's spin axis (north) is surface +z,
 * tilted from the orbit normal about planet +x. It turns eastward.
 */
import { GRAVITATION, type Body, type Placed, type Star } from "../bodies/body.ts";
import type { FrameId, Quat, Vec3 } from "../contracts";
import { add, copy, cross, quatConjugate, quatCopy, quatFromAxisAngle, quatMul, rotate, sub, type MQuat, type MVec3 } from "./math";

const POLE: Vec3 = [0, 0, 1];
const X_AXIS: Vec3 = [1, 0, 0];
const spin: MQuat = [0, 0, 0, 1];
const tilt: MQuat = [0, 0, 0, 1];
const rot: MQuat = [0, 0, 0, 1];
const tmp: MVec3 = [0, 0, 0];
const planetP: MVec3 = [0, 0, 0];

/** Rotation from a body's surface axes to planet (and system) axes; its orbit plays no part. */
export function surfaceRotation({ day, tilt: angle }: Body, time: number, out: MQuat = [0, 0, 0, 1]): MQuat {
  quatFromAxisAngle(POLE, (time % day) * ((2 * Math.PI) / day), spin);
  return quatMul(quatFromAxisAngle(X_AXIS, angle, tilt), spin, out);
}

export class Frames {
  /** Seconds once round the star. */
  readonly year: number;
  private readonly body: Body;
  private readonly axis: number;
  private readonly orbitRate: number;
  /** Angular velocity of the surface frame, in planet axes. */
  private readonly spin: Vec3;

  constructor({ body, orbit }: Placed, star: Star) {
    this.year = 2 * Math.PI * Math.sqrt(orbit.axis ** 3 / (GRAVITATION * star.mass));
    this.axis = orbit.axis;
    this.body = body;
    this.orbitRate = (2 * Math.PI) / this.year;
    this.spin = rotate(quatFromAxisAngle(X_AXIS, body.tilt), [0, 0, (2 * Math.PI) / body.day]);
  }

  /** Body centre in the system frame. */
  planetPosition(time: number, out: MVec3 = [0, 0, 0]): MVec3 {
    const a = time * this.orbitRate;
    out[0] = this.axis * Math.cos(a);
    out[1] = this.axis * Math.sin(a);
    out[2] = 0;
    return out;
  }

  planetVelocity(time: number, out: MVec3 = [0, 0, 0]): MVec3 {
    const a = time * this.orbitRate;
    out[0] = -this.axis * this.orbitRate * Math.sin(a);
    out[1] = this.axis * this.orbitRate * Math.cos(a);
    out[2] = 0;
    return out;
  }

  /** Rotation from surface axes to planet (and system) axes. */
  surfaceRotation(time: number, out: MQuat = [0, 0, 0, 1]): MQuat {
    return surfaceRotation(this.body, time, out);
  }

  convertPosition(p: Vec3, from: FrameId, to: FrameId, time: number, out: MVec3 = [0, 0, 0]): MVec3 {
    if (from === to) return copy(p, out);
    if (from === "surface") rotate(this.surfaceRotation(time, rot), p, out);
    else if (from === "system") sub(p, this.planetPosition(time, tmp), out);
    else copy(p, out);
    if (to === "surface") return rotate(quatConjugate(this.surfaceRotation(time, rot), rot), out, out);
    if (to === "system") return add(out, this.planetPosition(time, tmp), out);
    return out;
  }

  /** `p` is the position in `from`; a velocity is always relative to its own frame. */
  convertVelocity(v: Vec3, p: Vec3, from: FrameId, to: FrameId, time: number, out: MVec3 = [0, 0, 0]): MVec3 {
    if (from === to) return copy(v, out);
    this.convertPosition(p, from, "planet", time, planetP);
    if (from === "surface") {
      rotate(this.surfaceRotation(time, rot), v, out);
      add(out, cross(this.spin, planetP, tmp), out);
    } else if (from === "system") sub(v, this.planetVelocity(time, tmp), out);
    else copy(v, out);
    if (to === "surface") {
      sub(out, cross(this.spin, planetP, tmp), out);
      return rotate(quatConjugate(this.surfaceRotation(time, rot), rot), out, out);
    }
    if (to === "system") return add(out, this.planetVelocity(time, tmp), out);
    return out;
  }

  /** `q` rotates camera space into the axes of `from`. */
  convertOrientation(q: Quat, from: FrameId, to: FrameId, time: number, out: MQuat = [0, 0, 0, 1]): MQuat {
    const turning = from === "surface";
    if (turning === (to === "surface")) return quatCopy(q, out);
    this.surfaceRotation(time, rot);
    if (!turning) quatConjugate(rot, rot);
    return quatMul(rot, q, out);
  }
}
