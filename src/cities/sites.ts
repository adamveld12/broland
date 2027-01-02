/** The cities known so far. settle.ts places them, a river basin at a time; they come with its rivers. */
import type { Vec3 } from "../contracts.ts";
import { faceOf, project } from "../cube.ts";
import { hash } from "../planet/noise.ts";
import type { Bend } from "./bend.ts";

/** Quadtree level whose tiles are the river basins: 50 km across in the middle of a face, 26 km at its corners. No city leaves its basin. */
export const SITE_LEVEL = 8;
export const CELLS = 2 ** SITE_LEVEL;
/** The most cities in a basin; `Tile` in terrain.wgsl has room for as many. */
export const MOST = 4;

/** A city whose suburbs and streets are yet to be laid out. */
export interface Town {
  /** `basinKey` of the basin it lies in. */
  readonly basin: number;
  /** Unit direction of its middle, surface axes. */
  readonly centre: Vec3;
  /** Unit vectors along its streets. x, y and the vertical are right-handed. */
  readonly x: Vec3;
  readonly y: Vec3;
  /** Metres from the middle to about where its suburbs begin. */
  readonly radius: number;
  readonly seed: number;
}

export interface City extends Town {
  /** How far its suburbs go, see suburbs.ts. */
  readonly reach: readonly number[];
  /** From the ground to the plan of layout.ts. */
  readonly bend: Bend;
  /** Metres from the middle within which all of it lies on the ground. */
  readonly outer: number;
}

const NONE: readonly City[] = [];

export class CitySites {
  /** Increases as cities become known. */
  version = 0;
  private readonly known = new Map<number, readonly City[]>();

  /** Takes up the cities of a basin; false if there are none or they are known. */
  add(basin: number, cities: readonly City[]): boolean {
    if (this.known.has(basin)) return false;
    this.known.set(basin, cities);
    if (cities.length === 0) return false;
    this.version++;
    return true;
  }

  /** Whether the cities of a basin are known. */
  has(basin: number): boolean {
    return this.known.has(basin);
  }

  /** The basins whose cities are known. */
  basins(): Iterable<number> {
    return this.known.keys();
  }

  /** Knows these cities and no others. */
  load(cities: readonly City[]): void {
    this.known.clear();
    this.version++;
    for (const city of cities) this.known.set(city.basin, [...(this.known.get(city.basin) ?? NONE), city]);
  }

  /** The cities of the basin around a tile; none for a tile larger than that. */
  ofTile(face: number, level: number, x: number, y: number): readonly City[] {
    if (level < SITE_LEVEL) return NONE;
    const k = 2 ** (level - SITE_LEVEL);
    return this.known.get((face * CELLS + Math.floor(y / k)) * CELLS + Math.floor(x / k)) ?? NONE;
  }

  /** The cities of the basin around a unit direction. */
  around(dir: Vec3): readonly City[] {
    if (this.known.size === 0) return NONE;
    return this.known.get(basinAt(dir)) ?? NONE;
  }

  /** The cities whose middle lies within `reach`, a chord of the unit sphere, of a unit direction. */
  near(dir: Vec3, reach: number): City[] {
    const found: City[] = [];
    for (const cities of this.known.values()) for (const city of cities) if (chord(city.centre, dir) <= reach) found.push(city);
    return found;
  }
}

/** How finely `placeOf` divides a basin. */
export const PLACES = 2048;

/** Where a direction lies across its basin, 0 to PLACES - 1 along u and v. */
export function placeOf(dir: Vec3): [number, number] {
  const { u, v } = project(faceOf(dir[0], dir[1], dir[2]), dir);
  const across = (t: number): number => Math.min(PLACES - 1, Math.floor((((t + 1) / 2) * CELLS - cellAt(t)) * PLACES));
  return [across(u), across(v)];
}

/** The seed of a city by where it lies, as finely as census.ts keeps it. */
export function lookOf(seed: number, basin: number, centre: Vec3): number {
  const [i, j] = placeOf(centre);
  return hash(i, j, basin, seed);
}

const cellAt = (t: number): number => Math.max(0, Math.min(CELLS - 1, Math.floor(((t + 1) / 2) * CELLS)));

/** `basinKey` of the basin around a unit direction. */
export function basinAt(dir: Vec3): number {
  const face = faceOf(dir[0], dir[1], dir[2]);
  const { u, v } = project(face, dir);
  return (face * CELLS + cellAt(v)) * CELLS + cellAt(u);
}

export const chord = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
