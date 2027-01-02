/**
 * How far the suburbs of a city go, which is most of it: to several times its
 * radius, but not past the border of its basin or into the next town's. It
 * follows from the cities of the basin alone, so that census.ts need not hold it.
 */
import { FACE_AXIS, FACE_U, FACE_V, type Vec3 } from "../contracts.ts";
import { faceOf } from "../cube.ts";
import { smoothstep } from "../planet/biomes.ts";
import { bendOf, groundAt, type Lie } from "./bend.ts";
import { CELLS, type City, type Town } from "./sites.ts";

/** Directions from the middle for which `City.reach` has a value, counted from x towards y, and its steps in a radius. */
export const SECTORS = 16;
export const STEPS = 24;
/** No block lies farther out than this times the reach. */
export const BEYOND = 1.15;
/** Metres between the last blocks and what they may not cross. */
const GREEN = 200;

/** Radii that the suburbs reach where nothing is in the way: a village has few, a great city goes on for some 10 km. */
const wanted = (radius: number): number => 1.6 + 2.6 * smoothstep(350, 1800, radius);

/** The directions looked in, twice as many as are kept. */
const COS = Float64Array.from({ length: 2 * SECTORS }, (_, k) => Math.cos((k * Math.PI) / SECTORS));
const SIN = Float64Array.from({ length: 2 * SECTORS }, (_, k) => Math.sin((k * Math.PI) / SECTORS));
const free = new Float64Array(2 * SECTORS);

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

interface Place {
  readonly centre: Vec3;
  readonly x: Vec3;
  readonly y: Vec3;
  readonly radius: number;
}

/** What is in the way of a city: a line, by its distance and the way to it along the city's axes. */
type Limit = readonly [number, number, number];

/** The lines that a city may not cross; `cities` are all of its basin. */
function limitsOf(city: Place, cities: readonly Place[], R: number): Limit[] {
  const { centre: c, x, y, radius } = city, open = wanted(radius);
  const lines: Limit[] = [];
  const face = faceOf(c[0], c[1], c[2]), axis = FACE_AXIS[face], major = dot(c, axis);
  for (const along of [FACE_U[face], FACE_V[face]]) {
    const cell = Math.floor(((dot(c, along) / major + 1) / 2) * CELLS);
    for (const side of [0, 1]) {
      const at = (2 * (cell + side)) / CELLS - 1, k = (side * 2 - 1) / Math.sqrt(1 + at * at);
      const n: Vec3 = [(along[0] - at * axis[0]) * k, (along[1] - at * axis[1]) * k, (along[2] - at * axis[2]) * k];
      lines.push([-dot(c, n) * R, dot(x, n), dot(y, n)]);
    }
  }
  for (const other of cities) {
    if (other === city) continue;
    const d: Vec3 = [other.centre[0] - c[0], other.centre[1] - c[1], other.centre[2] - c[2]];
    const a = dot(d, x) * R, b = dot(d, y) * R, away = Math.hypot(a, b);
    // The larger city takes more of the land between them.
    const mine = open * radius, theirs = wanted(other.radius) * other.radius;
    lines.push([BEYOND * radius + (away - BEYOND * (radius + other.radius)) * (mine / (mine + theirs)), a / away, b / away]);
  }
  return lines;
}

/**
 * `City.reach` of each of the cities of one basin, all of them, if their streets
 * were straight: near enough to see them from afar.
 */
export function suburbsOf(cities: readonly Place[], R: number): number[][] {
  return cities.map((city) => {
    const { radius } = city, open = wanted(radius);
    free.fill(open);
    for (const [distance, p, q] of limitsOf(city, cities, R)) {
      // Most are too far off to be in the way.
      if (distance - GREEN > BEYOND * radius * open) continue;
      for (let k = 0; k < 2 * SECTORS; k++) {
        const towards = COS[k] * p + SIN[k] * q;
        if (towards > 1e-3) free[k] = Math.min(free[k], (distance / towards - GREEN) / (BEYOND * radius));
      }
    }
    return kept(open);
  });
}

/** What is kept of `free`. */
function kept(open: number): number[] {
  const reach: number[] = new Array(SECTORS);
  for (let k = 0; k < SECTORS; k++) {
    // No farther than the shortest way to either side, so that none is overshot between two directions.
    let least = open;
    for (let d = 2 * SECTORS - 2; d <= 2 * SECTORS + 2; d++) least = Math.min(least, free[(2 * k + d) % (2 * SECTORS)]);
    reach[k] = Math.max(STEPS, Math.min(255, Math.floor(least * STEPS)));
  }
  return reach;
}

/** Gives the towns of a basin, all of them, their suburbs and bends their streets to the lie of the land. */
export function pave(towns: readonly Town[], lie: Lie): City[] {
  const R = lie.radius;
  return towns.map((town) => {
    const { radius } = town, open = wanted(radius), limits = limitsOf(town, towns, R);
    const bend = bendOf(town, BEYOND * open * radius, lie);
    let outer = 0;
    for (let k = 0; k < 2 * SECTORS; k++) {
      let far = 1, at: [number, number] = [0, 0], last = at;
      for (let r = 1; r <= open + 0.05; r += 0.1) {
        const out = BEYOND * radius * r;
        at = groundAt(bend, COS[k] * out, SIN[k] * out, at);
        if (limits.some(([distance, p, q]) => at[0] * p + at[1] * q > distance - GREEN)) break;
        far = Math.min(open, r);
        last = at;
      }
      free[k] = far;
      outer = Math.max(outer, Math.hypot(last[0], last[1]), BEYOND * radius);
    }
    // It may bulge a little between two directions.
    return { ...town, reach: kept(open), bend, outer: 1.05 * outer };
  });
}

/** Radii that the suburbs reach in the direction of (x, y). `city_reach` in plan.wgsl is the same. */
export function reachAt(reach: readonly number[], x: number, y: number): number {
  const a = (Math.atan2(y, x) / (2 * Math.PI) + 1) * SECTORS, k = Math.floor(a), f = a - k;
  return ((1 - f) * reach[k % SECTORS] + f * reach[(k + 1) % SECTORS]) / STEPS;
}

/** Metres from the middle of a city's plan within which all of it lies. */
export const outerOf = ({ radius, reach }: { readonly radius: number; readonly reach: readonly number[] }): number =>
  (BEYOND * radius * Math.max(...reach)) / STEPS;

/** `City.reach` as the shaders have it, four words of four bytes. */
export function packReach(reach: readonly number[], out: Uint32Array, at: number): void {
  for (let k = 0; k < SECTORS / 4; k++) out[at + k] = (reach[4 * k] | (reach[4 * k + 1] << 8) | (reach[4 * k + 2] << 16) | (reach[4 * k + 3] << 24)) >>> 0;
}
