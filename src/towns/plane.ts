/** The flat map of a town: metres east and north of its origin, seen from straight above. */
import type { Vec3 } from "../contracts.ts";
import { cross, normalize } from "../nav/math.ts";
import type { Point } from "./types.ts";

export class Plane {
  readonly east: Vec3;
  readonly north: Vec3;

  constructor(private readonly radius: number, readonly origin: Vec3) {
    this.east = normalize(cross(Math.abs(origin[2]) < 0.99 ? [0, 0, 1] : [0, 1, 0], origin));
    this.north = cross(origin, this.east);
  }

  /** The point under a unit direction. */
  to(dir: Vec3): Point {
    const { east: e, north: n, radius } = this;
    return [
      (dir[0] * e[0] + dir[1] * e[1] + dir[2] * e[2]) * radius,
      (dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2]) * radius,
    ];
  }

  /** The unit direction over a point. */
  from(x: number, y: number): Vec3 {
    const { east: e, north: n, origin: o, radius } = this;
    const u = x / radius, v = y / radius, w = Math.sqrt(1 - u * u - v * v);
    return [e[0] * u + n[0] * v + o[0] * w, e[1] * u + n[1] * v + o[1] * w, e[2] * u + n[2] * v + o[2] * w];
  }
}
