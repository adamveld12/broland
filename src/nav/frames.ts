/**
 * A body's motion as a function of time, and conversions between the three frames.
 *
 * System and planet axes are parallel. The body's spin axis (north) is surface +z.
 */
import type { Placed, System } from "../bodies/body.ts";
import { bodyRotation, bodySpin, bodyState, orbitalPeriod, placedOf } from "../bodies/system.ts";
import type { FrameId, Quat, Vec3 } from "../contracts";
import { add, copy, cross, quatConjugate, quatCopy, quatMul, rotate, sub, type MQuat, type MVec3 } from "./math";

const rot: MQuat = [0, 0, 0, 1];
const tmp: MVec3 = [0, 0, 0];
const planetP: MVec3 = [0, 0, 0];
const unused: MVec3 = [0, 0, 0];

export class Frames {
  /** Seconds once round the star; a moon's is its planet's. */
  readonly year: number;
  /** Angular velocity of the surface frame, in planet axes. */
  private readonly spin: Vec3;

  constructor(private readonly system: System, private readonly placed: Placed) {
    let round = placed;
    while (round.parent !== undefined) round = placedOf(system, round.parent);
    this.year = orbitalPeriod(system, round);
    this.spin = bodySpin(system, placed);
  }

  /** Body centre in the system frame. */
  planetPosition(time: number, out: MVec3 = [0, 0, 0]): MVec3 {
    bodyState(this.system, this.placed, time, out, unused);
    return out;
  }

  planetVelocity(time: number, out: MVec3 = [0, 0, 0]): MVec3 {
    bodyState(this.system, this.placed, time, unused, out);
    return out;
  }

  /** Rotation from surface axes to planet (and system) axes. */
  surfaceRotation(time: number, out: MQuat = [0, 0, 0, 1]): MQuat {
    return bodyRotation(this.system, this.placed, time, out);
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
