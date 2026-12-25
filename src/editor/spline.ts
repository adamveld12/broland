/**
 * Cubic Bezier splines as flat point lists: joint, handle, handle, joint...
 * An open spline has 3 * pieces + 1 points, a closed one 3 * pieces. Points are
 * unit directions; features are small against the planet, so chords stand in
 * for tangents and curves are evaluated in 3D and renormalised.
 */
import type { Vec3 } from "../contracts.ts";
import { add, addScaled, dot, length, normalize, sub, type MVec3 } from "../nav/math.ts";

export const jointOf = (i: number, count: number): number =>
  i % 3 === 0 ? i : i % 3 === 1 ? i - 1 : (i + 1) % count;

export const pieceCount = (points: readonly Vec3[], closed: boolean): number =>
  closed ? points.length / 3 : (points.length - 1) / 3;

export function bezier(points: readonly Vec3[], piece: number, t: number, out: MVec3 = [0, 0, 0]): MVec3 {
  const s = 1 - t;
  const a = points[3 * piece]!;
  const b = points[3 * piece + 1]!;
  const c = points[3 * piece + 2]!;
  const d = points[(3 * piece + 3) % points.length]!;
  for (let i = 0; i < 3; i++) out[i] = s * s * s * a[i]! + 3 * s * s * t * b[i]! + 3 * s * t * t * c[i]! + t * t * t * d[i]!;
  return normalize(out, out);
}

/** Position moved by the offset from `from` to `to`. */
export const shifted = (p: Vec3, from: Vec3, to: Vec3): MVec3 => normalize(add(p, sub(to, from)));

/** The handle on the other side of `joint` from `handle`, `len` long. */
export function mirrored(joint: Vec3, handle: Vec3, len: number): MVec3 {
  const away = normalize(sub(joint, handle));
  return normalize(addScaled(joint, away, len));
}

export const span = (a: Vec3, b: Vec3): number => length(sub(a, b));

/** Whether two handles of a joint point in opposite directions, and so should stay so. */
export function smooth(joint: Vec3, a: Vec3, b: Vec3): boolean {
  return dot(normalize(sub(a, joint)), normalize(sub(b, joint))) < -0.995;
}

/** Catmull-Rom spline through `joints`. */
export function through(joints: readonly Vec3[], closed: boolean): Vec3[] {
  const n = joints.length;
  const out: Vec3[] = [];
  const at = (i: number): Vec3 => joints[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))]!;
  const handle = (i: number, towards: number): Vec3 => {
    const end = !closed && (i === 0 || i === n - 1);
    const tangent = end ? sub(at(towards), at(i)) : sub(at(i + Math.sign(towards - i)), at(i - Math.sign(towards - i)));
    const len = span(at(towards), at(i)) / 3;
    return normalize(addScaled(at(i), normalize(tangent), len));
  };
  for (let i = 0; i < (closed ? n : n - 1); i++) out.push(at(i), handle(i, i + 1), handle(i + 1, i));
  if (!closed) out.push(at(n - 1));
  return out;
}

/** De Casteljau split of one piece, which leaves the shape unchanged. */
export function split(points: readonly Vec3[], piece: number, t: number): Vec3[] {
  const mix = (a: Vec3, b: Vec3): MVec3 => normalize(addScaled(a, sub(b, a), t));
  const a = points[3 * piece]!;
  const b = points[3 * piece + 1]!;
  const c = points[3 * piece + 2]!;
  const d = points[(3 * piece + 3) % points.length]!;
  const ab = mix(a, b), bc = mix(b, c), cd = mix(c, d);
  const abc = mix(ab, bc), bcd = mix(bc, cd);
  const out = points.slice();
  out.splice(3 * piece + 1, 2, ab, abc, mix(abc, bcd), bcd, cd);
  return out;
}

/** Removes an inner joint, merging its two pieces and lengthening the outer handles to match. */
export function merge(points: readonly Vec3[], joint: number, closed: boolean): Vec3[] {
  // An outline starts on a joint, so turn it to move joint 0 out of the way.
  if (closed && joint === 0) return merge([...points.slice(-3), ...points.slice(0, -3)], 3, closed);
  const n = points.length;
  const at = (i: number): Vec3 => points[(i + n) % n]!;
  const before = span(at(joint - 3), at(joint));
  const after = span(at(joint), at(joint + 3));
  const stretch = (end: number, handle: number, share: number): Vec3 =>
    normalize(addScaled(at(end), sub(at(handle), at(end)), Math.min(4, 1 / Math.max(share, 1e-9))));
  const out = points.slice();
  out[(joint - 2 + n) % n] = stretch(joint - 3, joint - 2, before / (before + after));
  out[(joint + 2) % n] = stretch(joint + 3, joint + 2, after / (before + after));
  out.splice(joint - 1, 3);
  return out;
}
