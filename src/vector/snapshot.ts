/**
 * Point queries against the vector features, the same on the main thread and in
 * a worker: no GPU or DOM. `new CpuHeightField(body, features)` gives the
 * heights of the finest tiles.
 */
import { type Vec3 } from "../contracts.ts";
import type { GroundFeatures } from "../planet/terrain.ts";
import { FOOTPRINT, PLOT, type TownGround } from "./types.ts";
import { deckHeight, filteredHeight, finestSpacing, nearestEdges, pack, SHAPE_WORDS, waterLevel, type PackedArea, type PackedCurve } from "./shape.ts";

/** From `Vectors.snapshot`: plain data that can be posted to a worker. */
export interface FeatureData {
  /** Of the body they lie on. */
  readonly radius: number;
  readonly curves: readonly PackedCurve[];
  readonly areas: readonly PackedArea[];
  readonly towns: readonly TownGround[];
}

/** Metres to the nearest water, roadway, low bridge deck and building wall, negative inside, Infinity if none is near. */
export interface GroundEdges {
  readonly water: number;
  /** From the paving, which at a junction fills the corners between the roads. */
  readonly road: number;
  /** From the roads themselves, whatever fills their corners. */
  readonly roadway: number;
  readonly deck: number;
  readonly building: number;
  /** Share of the trees kept there: 1 outside any town's clearing. */
  readonly trees: number;
  /** Index in PLOTS of src/towns/types.ts of the yard or field there, -1 for none. */
  readonly plot: number;
}

/** Side of the cells whose clipped features are cached, metres. */
const CELL = 128;
const MAX_CELLS = 2048;
const OPEN: GroundEdges = { water: Infinity, road: Infinity, roadway: Infinity, deck: Infinity, building: Infinity, trees: 1, plot: -1 };
/** Side of the buckets that footprints and plots are found by, metres. */
const BUCKET = 16;
/** Walls further off than this are not told of, metres. */
const WALL_REACH = 8;

const bucketKey = (i: number, j: number): number => (i + 32768) * 65536 + j + 32768;

/** A town's ground, made ready for lookups on its own plane. */
interface TownIndex {
  readonly ground: TownGround;
  /** The clearing as x, y pairs along e1 and e2, and its bounds. */
  readonly clearing: Float64Array;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  /** For each bucket, where the footprints that may be near it start in `ground.footprints`. */
  readonly buckets: ReadonlyMap<number, readonly number[]>;
  /** For each bucket, where the plots that reach into it start in `ground.plots`. */
  readonly plotBuckets: ReadonlyMap<number, readonly number[]>;
}

/** Lists `at` in every bucket that the box of half sides (rx, ry) about (x, y) reaches into. */
function enter(buckets: Map<number, number[]>, at: number, x: number, y: number, rx: number, ry: number): void {
  for (let i = Math.floor((x - rx) / BUCKET); i <= Math.floor((x + rx) / BUCKET); i++) {
    for (let j = Math.floor((y - ry) / BUCKET); j <= Math.floor((y + ry) / BUCKET); j++) {
      const key = bucketKey(i, j), list = buckets.get(key);
      if (list) list.push(at);
      else buckets.set(key, [at]);
    }
  }
}

function indexTown(ground: TownGround): TownIndex {
  const { centre: c, e1, e2, footprints, plots } = ground;
  const clearing = new Float64Array((ground.clearing.length / 3) * 2);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < clearing.length / 2; i++) {
    const dx = ground.clearing[3 * i] - c[0], dy = ground.clearing[3 * i + 1] - c[1], dz = ground.clearing[3 * i + 2] - c[2];
    const x = dx * e1[0] + dy * e1[1] + dz * e1[2], y = dx * e2[0] + dy * e2[1] + dz * e2[2];
    clearing[2 * i] = x;
    clearing[2 * i + 1] = y;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const buckets = new Map<number, number[]>();
  for (let at = 0; at < footprints.length; at += FOOTPRINT) {
    const reach = Math.hypot(footprints[at + 4], footprints[at + 5]) + WALL_REACH;
    enter(buckets, at, footprints[at], footprints[at + 1], reach, reach);
  }
  const plotBuckets = new Map<number, number[]>();
  for (let at = 0; at < plots.length; at += PLOT) {
    const cos = Math.abs(plots[at + 2]), sin = Math.abs(plots[at + 3]), half = plots[at + 4], deep = plots[at + 5];
    enter(plotBuckets, at, plots[at], plots[at + 1], cos * deep + sin * half, sin * deep + cos * half);
  }
  return { ground, clearing, minX, minY, maxX, maxY, buckets, plotBuckets };
}

/** The kind of the plot at (x, y) on the town's plane, the last where they overlap; -1 for none. */
function plotAt(town: TownIndex, x: number, y: number): number {
  const list = town.plotBuckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
  if (!list) return -1;
  const p = town.ground.plots;
  for (let k = list.length - 1; k >= 0; k--) {
    const at = list[k];
    const dx = x - p[at], dy = y - p[at + 1], cos = p[at + 2], sin = p[at + 3];
    if (Math.abs(dy * cos - dx * sin) <= p[at + 4] && Math.abs(dx * cos + dy * sin) <= p[at + 5]) return p[at + 6];
  }
  return -1;
}

/** Signed distance to the nearest wall from (x, y) on the town's plane. */
function wallDistance(town: TownIndex, x: number, y: number): number {
  const list = town.buckets.get(bucketKey(Math.floor(x / BUCKET), Math.floor(y / BUCKET)));
  if (!list) return Infinity;
  const f = town.ground.footprints;
  let nearest = Infinity;
  for (const at of list) {
    const dx = x - f[at], dy = y - f[at + 1], cos = f[at + 2], sin = f[at + 3];
    // The front looks along the yaw: depth lies that way, width across it.
    const across = Math.abs(dy * cos - dx * sin) - f[at + 4], along = Math.abs(dx * cos + dy * sin) - f[at + 5];
    const outside = Math.sqrt(Math.max(across, 0) ** 2 + Math.max(along, 0) ** 2);
    nearest = Math.min(nearest, outside > 0 ? outside : Math.max(across, along));
  }
  return nearest > WALL_REACH ? Infinity : nearest;
}

function inClearing(town: TownIndex, x: number, y: number): boolean {
  if (x < town.minX || x > town.maxX || y < town.minY || y > town.maxY) return false;
  const p = town.clearing;
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if ((p[i + 1] > y) !== (p[j + 1] > y) && x < p[i] + ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1])) inside = !inside;
  }
  return inside;
}

/** Writes the features near `centre` with `pack`; returns the words written. */
export type Clip = (centre: Vec3, radius: number, out: Float64Array) => number;

export class FeatureCells implements GroundFeatures {
  private readonly cells = new Map<number, Float64Array | null>();
  private readonly scratch = new Float64Array(SHAPE_WORDS);
  private readonly centre: [number, number, number] = [0, 0, 0];

  constructor(protected radius: number, private readonly clip: Clip) {}

  /** Call when the features change. */
  clear(): void {
    this.cells.clear();
  }

  /** The clipped features around a direction, with `centre` set to what they are relative to. */
  private at(dir: Vec3): Float64Array | null {
    const R = this.radius;
    const i = Math.floor((dir[0] * R) / CELL), j = Math.floor((dir[1] * R) / CELL), k = Math.floor((dir[2] * R) / CELL);
    const key = ((i + 65536) * 131072 + j + 65536) * 131072 + k + 65536;
    const { centre } = this;
    centre[0] = (i + 0.5) * CELL;
    centre[1] = (j + 0.5) * CELL;
    centre[2] = (k + 0.5) * CELL;
    let data = this.cells.get(key);
    if (data === undefined) {
      const words = this.clip(centre, CELL, this.scratch);
      data = words === 0 ? null : this.scratch.slice(0, words);
      if (this.cells.size >= MAX_CELLS) this.cells.clear();
      this.cells.set(key, data);
    }
    return data;
  }

  shape(dir: Vec3, height: number, raw: (dir: Vec3) => number): number {
    const data = this.at(dir);
    // `raw` may come back here for another cell, so the centre is copied.
    return data ? filteredHeight(this.radius, data, [this.centre[0], this.centre[1], this.centre[2]], dir, height, raw) : height;
  }

  /** Inland water surface above sea level at a direction, or -Infinity. */
  waterAt(dir: Vec3): number {
    const data = this.at(dir);
    const R = this.radius, c = this.centre;
    return data ? waterLevel(data, dir[0] * R - c[0], dir[1] * R - c[1], dir[2] * R - c[2]) : -Infinity;
  }

  /** Surface of a bridge deck at a direction, metres above sea level, or -Infinity. */
  deckAt(dir: Vec3): number {
    const data = this.at(dir);
    const R = this.radius, c = this.centre;
    return data ? deckHeight(data, dir[0] * R - c[0], dir[1] * R - c[1], dir[2] * R - c[2]) : -Infinity;
  }

  edges(dir: Vec3): GroundEdges {
    const data = this.at(dir);
    if (!data) return OPEN;
    const R = this.radius, c = this.centre;
    return nearestEdges(data, dir[0] * R - c[0], dir[1] * R - c[1], dir[2] * R - c[2]);
  }
}

/** The features of a posted snapshot. */
export class FeatureSnapshot extends FeatureCells {
  private data: FeatureData;
  private towns: readonly TownIndex[];

  constructor(data: FeatureData = { radius: 0, curves: [], areas: [], towns: [] }) {
    super(data.radius, (centre, reach, out) => pack(this.data.curves, this.data.areas, centre, reach, [finestSpacing(this.radius)], out));
    this.data = data;
    this.towns = data.towns.map(indexTown);
  }

  load(data: FeatureData): void {
    this.data = data;
    this.towns = data.towns.map(indexTown);
    this.radius = data.radius;
    this.clear();
  }

  override edges(dir: Vec3): GroundEdges {
    const edges = super.edges(dir);
    let building = Infinity, trees = 1, plot = -1;
    for (const town of this.towns) {
      const { centre: c, radius, e1, e2 } = town.ground;
      const dx = dir[0] * this.radius - c[0], dy = dir[1] * this.radius - c[1], dz = dir[2] * this.radius - c[2];
      if (dx * dx + dy * dy + dz * dz > (radius + WALL_REACH) ** 2) continue;
      const x = dx * e1[0] + dy * e1[1] + dz * e1[2], y = dx * e2[0] + dy * e2[1] + dz * e2[2];
      building = Math.min(building, wallDistance(town, x, y));
      if (inClearing(town, x, y)) trees = Math.min(trees, town.ground.trees);
      const here = plotAt(town, x, y);
      if (here >= 0) plot = here;
    }
    if (building === Infinity && trees === 1 && plot < 0) return edges;
    return { water: edges.water, road: edges.road, roadway: edges.roadway, deck: edges.deck, building, trees, plot };
  }
}
