/**
 * Point queries against the vector features, the same on the main thread and in
 * a worker: no GPU or DOM. `new CpuHeightField(body, features)` gives the
 * heights of the finest tiles.
 */
import { type Vec3 } from "../contracts.ts";
import type { GroundFeatures } from "../planet/terrain.ts";
import { deckHeight, filteredHeight, finestSpacing, nearestEdges, pack, SHAPE_WORDS, waterLevel, type PackedArea, type PackedCurve } from "./shape.ts";

/** From `Vectors.snapshot`: plain data that can be posted to a worker. */
export interface FeatureData {
  /** Of the body they lie on. */
  readonly radius: number;
  readonly curves: readonly PackedCurve[];
  readonly areas: readonly PackedArea[];
}

/** Metres to the nearest water, roadway and low bridge deck, negative inside, Infinity if none is near. */
export interface GroundEdges {
  readonly water: number;
  readonly road: number;
  readonly deck: number;
}

/** Side of the cells whose clipped features are cached, metres. */
const CELL = 128;
const MAX_CELLS = 2048;
const OPEN: GroundEdges = { water: Infinity, road: Infinity, deck: Infinity };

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

  constructor(data: FeatureData = { radius: 0, curves: [], areas: [] }) {
    super(data.radius, (centre, reach, out) => pack(this.data.curves, this.data.areas, centre, reach, [finestSpacing(this.radius)], out));
    this.data = data;
  }

  load(data: FeatureData): void {
    this.data = data;
    this.radius = data.radius;
    this.clear();
  }
}
