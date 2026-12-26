/** The course's buoys and the flag on the next one: shapes turned about their upright axis. */
import { VERTEX, type Part } from "../shared/model.ts";

const SIDES = 16;
const ORANGE = [0.8, 0.16, 0.01];
const WHITE = [0.8, 0.8, 0.8];
const GREEN = [0.25, 0.8, 0.02];

/** Adds a surface of revolution through `profile`, [radius, height] from the bottom up. */
function turn(part: Part, colour: number[], profile: number[][]): void {
  for (let i = 0; i + 1 < profile.length; i++) {
    const [r0, y0] = profile[i], [r1, y1] = profile[i + 1];
    const slope = Math.hypot(r1 - r0, y1 - y0);
    const first = part.vertices.length / VERTEX;
    for (let side = 0; side <= SIDES; side++) {
      const a = (side / SIDES) * 2 * Math.PI, x = Math.cos(a), z = Math.sin(a);
      const normal = [(x * (y1 - y0)) / slope, (r0 - r1) / slope, (z * (y1 - y0)) / slope];
      part.vertices.push(x * r0, y0, z * r0, ...normal, ...colour, 0.5, 0);
      part.vertices.push(x * r1, y1, z * r1, ...normal, ...colour, 0.5, 0);
    }
    for (let side = 0; side < SIDES; side++) {
      const v = first + 2 * side;
      part.indices.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
    }
  }
}

export function buoyParts(): Part[] {
  const part: Part = { name: "Buoy", vertices: [], indices: [] };
  turn(part, ORANGE, [[0, -0.5], [0.9, -0.1], [0.9, 0.5]]);
  turn(part, WHITE, [[0.9, 0.5], [0.7, 0.9]]);
  turn(part, ORANGE, [[0.7, 0.9], [0.25, 2.2], [0.08, 2.3], [0.08, 3.6], [0, 3.6]]);
  return [part];
}

export function flagParts(): Part[] {
  const part: Part = { name: "Flag", vertices: [], indices: [] };
  turn(part, WHITE, [[0.08, 3.6], [0.08, 6]]);
  turn(part, GREEN, [[0, 5.9], [0.55, 6.2], [0.75, 6.7], [0.55, 7.2], [0, 7.5]]);
  return [part];
}
