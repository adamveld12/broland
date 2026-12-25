/** Between directions and the cube faces of contracts.ts, without the plants' equal-angle warp. */
import { FACE_AXIS, FACE_U, FACE_V } from "./contracts.ts";

/** The face a direction pierces; any length. */
export function faceOf(x: number, y: number, z: number): number {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  if (ax >= ay && ax >= az) return x > 0 ? 0 : 1;
  if (ay >= az) return y > 0 ? 2 : 3;
  return z > 0 ? 4 : 5;
}

/** Unit direction of the point (u, v) in [-1, 1] of a face. */
export function cubeDirection<T extends [number, number, number] | Float64Array>(face: number, u: number, v: number, out: T): T {
  const a = FACE_AXIS[face], du = FACE_U[face], dv = FACE_V[face];
  const x = a[0] + u * du[0] + v * dv[0];
  const y = a[1] + u * du[1] + v * dv[1];
  const z = a[2] + u * du[2] + v * dv[2];
  // Math.hypot is many times slower than this in V8, and this runs once per plant.
  const k = 1 / Math.sqrt(x * x + y * y + z * z);
  out[0] = x * k;
  out[1] = y * k;
  out[2] = z * k;
  return out;
}

const projected = { u: 0, v: 0 };

/** Where `dir` pierces the plane of a face; the result is overwritten by the next call. */
export function project(face: number, dir: ArrayLike<number>): Readonly<typeof projected> {
  const a = FACE_AXIS[face], du = FACE_U[face], dv = FACE_V[face];
  const major = dir[0] * a[0] + dir[1] * a[1] + dir[2] * a[2];
  projected.u = (dir[0] * du[0] + dir[1] * du[1] + dir[2] * du[2]) / major;
  projected.v = (dir[0] * dv[0] + dir[1] * dv[1] + dir[2] * dv[2]) / major;
  return projected;
}
