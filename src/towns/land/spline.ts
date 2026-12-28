/** The curves of streets on the flat map: a smooth line through points, and its parting. */
import type { Point } from "../types.ts";

/**
 * Catmull-Rom through the joints, as `through` in src/editor/spline.ts does on
 * the sphere. Gives Bezier points as x, y pairs: joint, handle, handle, joint...
 */
export function spline(joints: readonly Point[]): number[] {
  const n = joints.length;
  const at = (i: number): Point => joints[Math.max(0, Math.min(n - 1, i))]!;
  const out: number[] = [];
  const handle = (i: number, towards: number): void => {
    const p = at(i), q = at(towards);
    const end = i === 0 || i === n - 1;
    const a = end ? p : at(i - Math.sign(towards - i)), b = end ? q : at(i + Math.sign(towards - i));
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const k = Math.sqrt(((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2) / (tx * tx + ty * ty || 1)) / 3;
    out.push(p[0] + tx * k, p[1] + ty * k);
  };
  for (let i = 0; i < n - 1; i++) {
    out.push(...at(i));
    handle(i, i + 1);
    handle(i + 1, i);
  }
  out.push(...at(n - 1));
  return out;
}

/**
 * De Casteljau split at `u`, in pieces from the start. The shape is unchanged.
 * At a joint it parts the pieces there, as one without length has no direction.
 */
export function split(curve: readonly number[], u: number): [number[], number[]] {
  const joint = Math.round(u);
  if (Math.abs(u - joint) < 0.01 && joint > 0 && 6 * joint < curve.length - 2) {
    return [curve.slice(0, 6 * joint + 2), curve.slice(6 * joint)];
  }
  const piece = Math.min((curve.length - 2) / 6 - 1, Math.floor(u));
  const t = u - piece, k = 6 * piece;
  const mix = (a: Point, b: Point): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const p = (i: number): Point => [curve[k + 2 * i]!, curve[k + 2 * i + 1]!];
  const a = p(0), b = p(1), c = p(2), d = p(3);
  const ab = mix(a, b), bc = mix(b, c), cd = mix(c, d);
  const abc = mix(ab, bc), bcd = mix(bc, cd), m = mix(abc, bcd);
  return [
    [...curve.slice(0, k + 2), ...ab, ...abc, ...m],
    [...m, ...bcd, ...cd, ...curve.slice(k + 6)],
  ];
}
