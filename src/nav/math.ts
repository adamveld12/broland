/**
 * 64-bit vector and quaternion helpers. Every function writes into `out` (a new
 * array by default) and returns it; `out` may alias an input.
 */
import type { Quat, Vec3 } from "../contracts";

export type MVec3 = [number, number, number];
export type MQuat = [number, number, number, number];

export function set(x: number, y: number, z: number, out: MVec3 = [0, 0, 0]): MVec3 {
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}

export function copy(a: Vec3, out: MVec3 = [0, 0, 0]): MVec3 {
  return set(a[0], a[1], a[2], out);
}

export function add(a: Vec3, b: Vec3, out?: MVec3): MVec3 {
  return set(a[0] + b[0], a[1] + b[1], a[2] + b[2], out);
}

export function sub(a: Vec3, b: Vec3, out?: MVec3): MVec3 {
  return set(a[0] - b[0], a[1] - b[1], a[2] - b[2], out);
}

export function scale(a: Vec3, s: number, out?: MVec3): MVec3 {
  return set(a[0] * s, a[1] * s, a[2] * s, out);
}

/** a + b * s */
export function addScaled(a: Vec3, b: Vec3, s: number, out?: MVec3): MVec3 {
  return set(a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s, out);
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3, out?: MVec3): MVec3 {
  return set(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], out);
}

export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/** A zero vector stays zero. */
export function normalize(a: Vec3, out?: MVec3): MVec3 {
  const l = length(a);
  return scale(a, l > 0 ? 1 / l : 0, out);
}

export function quatSet(x: number, y: number, z: number, w: number, out: MQuat = [0, 0, 0, 1]): MQuat {
  out[0] = x;
  out[1] = y;
  out[2] = z;
  out[3] = w;
  return out;
}

export function quatCopy(a: Quat, out?: MQuat): MQuat {
  return quatSet(a[0], a[1], a[2], a[3], out);
}

/** Rotation b followed by rotation a. */
export function quatMul(a: Quat, b: Quat, out?: MQuat): MQuat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return quatSet(
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
    out,
  );
}

export function quatConjugate(a: Quat, out?: MQuat): MQuat {
  return quatSet(-a[0], -a[1], -a[2], a[3], out);
}

export function quatNormalize(a: Quat, out?: MQuat): MQuat {
  const l = Math.hypot(a[0], a[1], a[2], a[3]);
  return quatSet(a[0] / l, a[1] / l, a[2] / l, a[3] / l, out);
}

/** `axis` must be a unit vector. */
export function quatFromAxisAngle(axis: Vec3, angle: number, out?: MQuat): MQuat {
  const s = Math.sin(angle / 2);
  return quatSet(axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2), out);
}

/** Shortest rotation taking unit vector a to unit vector b (not for opposite vectors). */
export function quatFromUnitVectors(a: Vec3, b: Vec3, out?: MQuat): MQuat {
  const x = a[1] * b[2] - a[2] * b[1];
  const y = a[2] * b[0] - a[0] * b[2];
  const z = a[0] * b[1] - a[1] * b[0];
  return quatNormalize(quatSet(x, y, z, 1 + dot(a, b), out), out);
}

/** Rotation taking the x, y, z axes to the given right-handed orthonormal basis. */
export function quatFromBasis(x: Vec3, y: Vec3, z: Vec3, out?: MQuat): MQuat {
  const [m00, m10, m20] = x;
  const [m01, m11, m21] = y;
  const [m02, m12, m22] = z;
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 2 * Math.sqrt(1 + trace);
    return quatSet((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4, out);
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return quatSet(s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s, out);
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return quatSet((m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s, out);
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return quatSet((m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s, out);
}

export function rotate(q: Quat, v: Vec3, out?: MVec3): MVec3 {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return set(vx + w * tx + y * tz - z * ty, vy + w * ty + z * tx - x * tz, vz + w * tz + x * ty - y * tx, out);
}
