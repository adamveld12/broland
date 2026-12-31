/**
 * The plan of a city: square blocks between streets, and the buildings of each,
 * in metres along its axes from its middle, as if its streets were straight.
 * bend.ts lays it over the ground. `sprawlAt`, `plotAt` and the
 * constants must stay in step with plan.wgsl and ground.wgsl, which paint the streets.
 */
import type { Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import { hash } from "../planet/noise.ts";
import planShader from "./plan.wgsl" with { type: "text" };
import { MOST, type City } from "./sites.ts";
import { planAt, FINE, SIDE } from "./bend.ts";
import { BEYOND, reachAt, SECTORS, STEPS } from "./suburbs.ts";

/** Metres from the middle of a street to that of the next, and the width of a street with its pavements. */
export const BLOCK = 100;
const STREET = 16;
/** How unevenly a city ends, as shares of its radius: by blocks, by quarters, and between its axes. It ends within 1 + RAGGED. */
const RAGGED = 0.15;
const LOBES = 0.4;
const STAR = 0.2;
/** Where the last suburbs end, as `sprawlAt` counts. */
export const FRINGE = 0.35;
/** How high the noise is that puts shops and flats in the suburbs. */
const HUBS = 0.84;
/** How far from the edge, 0, to the middle, 1, the closed streets and the tall buildings begin. */
export const TOWN = 0.28;
export const CORE = 0.66;
/** Half the width of the gardens along the middle of a block outside the core, metres. */
const GARDENS = 10;
/** Metres from the middle of a street to the first building line. */
const FRONT = STREET / 2 + 4;
const LOTS = BLOCK - 2 * FRONT;
const STOREY = 3.4;

/** Metres from one street lamp to the next, and about how far it lights the ground. */
const LAMPS = 33.333333;
const POOL = 7;

/** What the shaders need of the plan, but for `hash`. */
export const layoutWgsl = (): string => `const city_BLOCK: f32 = ${BLOCK};
const city_STREET: f32 = ${STREET};
const city_MOST = ${MOST}u;
const city_RAGGED: f32 = ${RAGGED};
const city_TOWN: f32 = ${TOWN};
const city_CORE: f32 = ${CORE};
const city_GARDENS: f32 = ${GARDENS}.0;
const city_LOBES: f32 = ${LOBES};
const city_STAR: f32 = ${STAR};
const city_FRINGE: f32 = ${FRINGE};
const city_HUBS: f32 = ${HUBS};
const city_FRONT: f32 = ${FRONT}.0;
const city_BEYOND: f32 = ${BEYOND};
const city_SECTORS = ${SECTORS}u;
const city_STEPS: f32 = ${STEPS}.0;
const city_SIDE = ${SIDE};
const city_FINE: f32 = ${FINE}.0;
const city_LAMPS: f32 = ${LAMPS};
const city_POOL: f32 = ${POOL}.0;
${planShader}`;

export const enum Kind { House, Block, Tower }

export interface Building {
  /** Its middle, and its sides along the city's axes. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly depth: number;
  /** From the ground floor to the eaves, and from there to the ridge, 0 for a flat roof. */
  readonly height: number;
  readonly ridge: number;
  readonly kind: Kind;
  /** For its colours and windows. */
  readonly look: number;
}

/** How urban the middle of a city gets: a village has houses only, a town no towers. */
export const peakOf = (radius: number): number => Math.min(1, Math.max(0.25, 0.25 + (0.75 * (radius - 350)) / 650));

type Plan = Pick<City, "radius" | "seed" | "reach">;

/** 1 in the middle of a city, 0 where its suburbs begin, down to -FRINGE where the last of them end. */
export function sprawlAt({ radius, seed, reach }: Plan, i: number, j: number): number {
  const rough = (hash(i, j, 1, seed) & 1023) / 1023;
  const x = i + 0.5, y = j + 0.5, r = (Math.hypot(x, y) * BLOCK) / radius;
  // It grows farthest along its two axes.
  const slant = (2 * Math.abs(x * y)) / (x * x + y * y);
  const lobes = 0.65 * patches(x, y, 6, 900, seed) + 0.35 * patches(x, y, 3, 901, seed);
  const inside = 1 + RAGGED * (1 - rough) - r * (1 + STAR * slant) - LOBES * lobes * Math.min(1, 2 * r);
  if (inside > 0) return inside;
  const far = reachAt(reach, x, y), out = -inside / Math.max(0.25, far - 0.85);
  // Country reaches in between the suburbs, and some of them lie apart.
  const spots = 0.6 * patches(x, y, 12, 902, seed) + 0.4 * patches(x, y, 30, 903, seed) - 0.5;
  return -FRINGE * (Math.max(0.2 * out, out + 1.1 * spots * Math.min(1, 3 * out) * Math.min(1, far - 1)) + 8 * Math.max(0, r / far - 1));
}

/**
 * How urban a block is by its `sprawlAt`: from 0 at the edge to at most 1 in the
 * middle, and below 0 in the suburbs, but for hubs of shops and flats there.
 */
export function urbanAt({ radius, seed }: Plan, sprawl: number, i: number, j: number): number {
  const peak = peakOf(radius);
  if (sprawl > 0) return peak * sprawl;
  return peak > 0.6 && sprawl > -0.7 * FRINGE && patches(i + 0.5, j + 0.5, 5, 904, seed) > HUBS ? TOWN + 0.01 : sprawl;
}

/**
 * Whether a street runs between two blocks: along x under the block (i, j), or
 * along y left of it. All do in the city; in the suburbs there are fewer and
 * fewer, and the main ones go on farthest.
 */
export function streetAt(city: Plan, alongX: boolean, i: number, j: number): boolean {
  const near = Math.max(sprawlAt(city, i, j), alongX ? sprawlAt(city, i, j - 1) : sprawlAt(city, i - 1, j));
  const [line, piece] = alongX ? [j, i] : [i, j];
  const k = alongX ? 941 : 940, chance = (at: number, k: number): number => (hash(line, at, k, city.seed) & 1023) / 1023;
  // Each main one ends somewhere else.
  return near > -FRINGE * (line % 4 === 0 ? 0.68 + 0.3 * chance(0, k + 2) : 0.35 + 0.6 * chance(piece, k));
}

/** The share of house lots that are taken, by `sprawlAt`. */
const taken = (sprawl: number): number => (sprawl > 0 ? 0.74 + 0.14 * smoothstep(0, 0.3, sprawl) : 0.74 * smoothstep(-FRINGE, -0.4 * FRINGE, sprawl));

/** Whether a block is a field in place of houses: hardly one is near the city, and most of the last are. */
const isField = ({ seed }: Plan, sprawl: number, urban: number, i: number, j: number): boolean =>
  sprawl < 0.06 && urban < TOWN && (hash(i, j, 930, seed) & 1023) / 1023 < 0.74 - 0.7 * smoothstep(-FRINGE, -0.45 * FRINGE, sprawl);

/** Smooth between random values every `n` blocks. */
function patches(x: number, y: number, n: number, k: number, seed: number): number {
  const i = Math.floor(x / n), j = Math.floor(y / n), f = x / n - i, g = y / n - j;
  const s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g);
  const at = (a: number, b: number): number => (hash(a, b, k, seed) & 1023) / 1023;
  const low = at(i, j) + (at(i + 1, j) - at(i, j)) * s, high = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * s;
  return low + (high - low) * t;
}

export function buildingsOf(city: City, i: number, j: number): Building[] {
  const sprawl = sprawlAt(city, i, j), urban = urbanAt(city, sprawl, i, j);
  if (sprawl <= -FRINGE || isField(city, sprawl, urban, i, j)) return [];
  const random = (k: number): number => hash(i, j, k + 2, city.seed) / 4294967296;
  const look = (k: number): number => hash(i, j, k + 200, city.seed);
  const out: Building[] = [];
  // A lot's middle along the block, metres.
  const lot = (n: number, of: number, along: number): number => along * BLOCK + FRONT + (LOTS * (n + 0.5)) / of;
  if (urban >= CORE) {
    // Now and then a square is left open.
    if (random(0) < 0.08) return [];
    const tall = 25 + 0.075 * city.radius;
    for (let a = 0; a < 2; a++) {
      for (let b = 0; b < 2; b++) {
        const k = 10 * (2 * a + b) + 1;
        const x = lot(a, 2, i), y = lot(b, 2, j), width = 27 + 8 * random(k), depth = 27 + 8 * random(k + 1);
        const height = STOREY * Math.round((18 + tall * random(k + 2) ** 3 * (0.5 + urban)) / STOREY);
        if (height < 45) {
          out.push({ x, y, width, depth, height, ridge: 0, kind: Kind.Tower, look: look(k) });
          continue;
        }
        // A tower on a broader base.
        out.push({ x, y, width, depth, height: 4 * STOREY, ridge: 0, kind: Kind.Tower, look: look(k) });
        out.push({ x, y, width: width * 0.72, depth: depth * 0.72, height, ridge: 0, kind: Kind.Tower, look: look(k) });
      }
    }
    return out;
  }
  const town = urban >= TOWN;
  const lots = town ? 3 : 4, share = town ? 0.93 : taken(sprawl);
  // A house needs a street to stand at.
  const served = [streetAt(city, true, i, j), streetAt(city, true, i, j + 1)];
  for (let a = 0; a < lots; a++) {
    for (let b = 0; b < 2; b++) {
      const k = 10 * (2 * a + b) + 1;
      if (!served[b] || random(k) >= share) continue;
      const width = town ? 17 + 6 * random(k + 1) : 8 + 4 * random(k + 1), depth = town ? 13 + 7 * random(k + 2) : 8 + 3 * random(k + 2);
      // At the street, with the gardens behind.
      const front = b === 0 ? j * BLOCK + FRONT + depth / 2 + (town ? 0 : 3) : (j + 1) * BLOCK - FRONT - depth / 2 - (town ? 0 : 3);
      // Rising towards the towers.
      const height = town ? STOREY * (2 + Math.floor((3 + 9 * ((urban - TOWN) / (CORE - TOWN)) ** 2) * random(k + 3))) : random(k + 3) < 0.6 ? 5.6 : 2.9;
      const pitched = !town || (height < 5 * STOREY && random(k + 4) < 0.35);
      out.push({
        x: lot(a, lots, i), y: front, width, depth, height, ridge: pitched ? depth * (0.25 + 0.15 * random(k + 5)) : 0,
        kind: town ? Kind.Block : Kind.House, look: look(k),
      });
    }
  }
  return out;
}

/** What a city leaves for plants. */
export const enum Plot { Open, Garden, Verge, Built }

/** Metres along a city's axes of a unit direction near it. */
export function placeIn({ centre, x, y }: City, radius: number, dir: Vec3): [number, number] {
  const a = dir[0] - centre[0], b = dir[1] - centre[1], c = dir[2] - centre[2];
  return [(a * x[0] + b * x[1] + c * x[2]) * radius, (a * y[0] + b * y[1] + c * y[2]) * radius];
}

/** At a place on the ground, as `placeIn` gives it. */
export function plotAt(city: City, atX: number, atY: number): Plot {
  if (Math.hypot(atX, atY) > city.outer + BLOCK) return Plot.Open;
  const { x, y } = planAt(city.bend, atX, atY);
  const i = Math.floor(x / BLOCK), j = Math.floor(y / BLOCK);
  const sprawl = sprawlAt(city, i, j);
  if (sprawl <= -FRINGE) return Plot.Open;
  const urban = urbanAt(city, sprawl, i, j), u = x - i * BLOCK, v = y - j * BLOCK;
  const right = u > BLOCK / 2 ? 1 : 0, back = v > BLOCK / 2 ? 1 : 0;
  if (Math.min(u, BLOCK - u) < STREET / 2 && streetAt(city, false, i + right, j)) return Plot.Built;
  if (Math.min(v, BLOCK - v) < STREET / 2 && streetAt(city, true, i, j + back)) return Plot.Built;
  if (urban >= CORE) return Plot.Built;
  if (isField(city, sprawl, urban, i, j)) return Plot.Verge;
  if (Math.abs(v - BLOCK / 2) < GARDENS) return Plot.Garden;
  if (urban >= TOWN) return Plot.Built;
  // Lots without a house grow over, farther out.
  if (sprawl > -0.5 * FRINGE) return Plot.Verge;
  const a = Math.floor(((u - FRONT) / LOTS) * 4), k = 10 * (2 * a + back) + 1;
  const house = a >= 0 && a < 4 && hash(i, j, k + 2, city.seed) / 4294967296 < taken(sprawl) && streetAt(city, true, i, j + back);
  return house ? Plot.Verge : Plot.Garden;
}
