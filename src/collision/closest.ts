import type { Vec3 } from "../contracts.ts";
import type { Triangle } from "./geometry.ts";

/** Closest face, edge or vertex, without allocating a vector per triangle. */
export function closestTriangle(p: Vec3, t: Triangle, out: [number, number, number]): void {
  const a = t.a, b = t.b, c = t.c;
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let u = 0, v = 0;
  if (!(d1 <= 0 && d2 <= 0)) {
    const bpx = p[0] - b[0], bpy = p[1] - b[1], bpz = p[2] - b[2];
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) u = 1;
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) u = d1 / (d1 - d3);
      else {
        const cpx = p[0] - c[0], cpy = p[1] - c[1], cpz = p[2] - c[2];
        const d5 = abx * cpx + aby * cpy + abz * cpz;
        const d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) v = 1;
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) v = d2 / (d2 - d6);
          else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              v = (d4 - d3) / (d4 - d3 + d5 - d6);
              u = 1 - v;
            } else {
              const inverse = 1 / (va + vb + vc);
              u = vb * inverse;
              v = vc * inverse;
            }
          }
        }
      }
    }
  }
  out[0] = a[0] + abx * u + acx * v;
  out[1] = a[1] + aby * u + acy * v;
  out[2] = a[2] + abz * u + acz * v;
}
