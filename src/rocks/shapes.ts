/** Boulders: solids cut from a ball by planes, flat-faced and sharp-edged. */
import type { Vec3 } from "../contracts.ts";
import { add, addScaled, cross, dot, normalize, scale } from "../nav/math.ts";
import { hash } from "../planet/noise.ts";

export const SHAPES = 12;
/** Vertices of each, three to a triangle; what a shape does not need lies in one point. */
export const VERTICES = 180;
const PLANES = 17;
/** Words of a vertex: position and normal, padded. */
export const VERTEX_WORDS = 8;

/** The part of a polygon on the inner side of a plane. */
function clip(polygon: Vec3[], normal: Vec3, distance: number): Vec3[] {
  return polygon.flatMap((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    const a = dot(p, normal) - distance, b = dot(q, normal) - distance;
    const crossing = a * b < 0 ? [add(p, scale(add(q, scale(p, -1)), a / (a - b)))] : [];
    return a <= 0 ? [p, ...crossing] : crossing;
  });
}

/** Every shape's triangles, about a ball of radius 1, with z up. */
export function makeShapes(seed: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(SHAPES * VERTICES * VERTEX_WORDS);
  for (let shape = 0; shape < SHAPES; shape++) {
    const random = (i: number, k: number): number => hash(i, k, shape, seed) / 4294967296;
    const planes = Array.from({ length: PLANES }, (_, i) => {
      // Spread evenly over the ball, then shaken.
      const z = 1 - (2 * (i + 0.5)) / PLANES, r = Math.sqrt(1 - z * z), turn = i * 2.39996;
      const normal = normalize([r * Math.cos(turn) + 0.75 * (random(i, 0) - 0.5), r * Math.sin(turn) + 0.75 * (random(i, 1) - 0.5), z + 0.75 * (random(i, 2) - 0.5)]);
      return { normal, distance: 0.68 + 0.3 * random(i, 3) };
    });
    let at = shape * VERTICES * VERTEX_WORDS;
    const end = at + VERTICES * VERTEX_WORDS;
    for (const { normal, distance } of planes) {
      const u = normalize(cross(normal, Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), v = cross(normal, u);
      const corner = (a: number, b: number): Vec3 => addScaled(addScaled(scale(normal, distance), u, a), v, b);
      let face: Vec3[] = [corner(-3, -3), corner(3, -3), corner(3, 3), corner(-3, 3)];
      for (const other of planes) if (other.normal !== normal) face = clip(face, other.normal, other.distance);
      for (let i = 2; i < face.length && at < end; i++) {
        for (const p of [face[0], face[i - 1], face[i]]) {
          out.set([...p, 0, ...normal, 0], at);
          at += VERTEX_WORDS;
        }
      }
    }
  }
  return out;
}
