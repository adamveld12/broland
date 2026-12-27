/** The smooth shape of a body: a ball, or an ellipsoid if it has `axes`. What is level, and which way is up, follow it. */
import type { Vec3 } from "../contracts.ts";
import { normalize, set, type MVec3 } from "../nav/math.ts";
import type { Body } from "./body.ts";

type Shape = Pick<Body, "radius" | "axes">;

/** Height of the smooth shape above the ball of `radius`, in a unit direction in surface axes. */
export function levelHeight({ radius, axes }: Shape, dir: Vec3): number {
  return axes ? 1 / Math.hypot(dir[0] / axes[0], dir[1] / axes[1], dir[2] / axes[2]) - radius : 0;
}

/**
 * Up at `p`, surface axes: away from the centre, and for a body with `axes` at right angles
 * to its smooth shape. Higher up it is the normal of an ellipsoid whose squared half axes
 * are all longer by what the square of the distance from the centre has grown by, so it
 * turns to the way from the centre with no edge between.
 */
export function upAt({ axes }: Pick<Body, "axes">, p: Vec3, out?: MVec3): MVec3 {
  if (!axes) return normalize(p, out);
  const [x, y, z] = p, [a, b, c] = axes;
  const inside = (x / a) ** 2 + (y / b) ** 2 + (z / c) ** 2;
  const grown = inside > 1 ? (x * x + y * y + z * z) * (1 - 1 / inside) : 0;
  const up = set(x / (a * a + grown), y / (b * b + grown), z / (c * c + grown), out);
  return normalize(up, up);
}

/** The direction from the centre to where up on the smooth shape is `up`. */
export function whereUp({ axes }: Pick<Body, "axes">, up: Vec3, out?: MVec3): MVec3 {
  if (!axes) return set(up[0], up[1], up[2], out);
  const dir = set(up[0] * axes[0] ** 2, up[1] * axes[1] ** 2, up[2] * axes[2] ** 2, out);
  return normalize(dir, dir);
}
