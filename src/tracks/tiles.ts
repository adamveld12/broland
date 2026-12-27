/**
 * Ruts pressed into soft ground: pages of 64 m at 0.1 m on the cube faces, kept
 * only where something was stamped. A face's cells are equal steps of angle, so
 * one is about 0.1 m wide everywhere.
 *
 * A cell holds the sink in metres plus its material's refill when it was
 * pressed: snow that had fallen (`filled`), or for other ground what heavy rain
 * had smoothed (`settled`). Its sink now is what is left above today's, so
 * refilling touches no cell.
 */
import { FACE_AXIS, FACE_U, FACE_V, type Vec3 } from "../contracts.ts";

/** Metres a cell spans at the middle of a face. */
export const CELL = 0.1;
/** Cells per side of a tile. */
export const SIDE = 640;
/** Metres of the deepest rut. */
export const MAX_SINK = 0.25;
/** Weather seconds in which snowfall of `REFILL_RATE` mm of water an hour fills the deepest rut. */
const REFILL_SECONDS = 900;
const REFILL_RATE = 2;
/** Weather seconds in which heavy rain smooths the deepest rut in other ground, and the mm an hour it starts and is heavy at. */
const SETTLE_SECONDS = 3600;
const LIGHT_RAIN = 2;
const HEAVY_RAIN = 8;
/** Cells per side of the blocks that a tile notes as pressed. */
const BLOCK = 16;
const BLOCKS = SIDE / BLOCK;

/** What a rut is in: a cell's byte holds one of these, and above it how muddy, 0 to 63. */
export const SNOW = 0;
export const SAND = 1;
export const GRASS = 2;
export const DIRT = 3;
export const material = (kind: number, mud: number): number => kind | (Math.round(mud * 63) << 2);
/** Metres from the camera past which tiles are forgotten. */
const KEEP = 1000;

export interface Tile {
  readonly face: number;
  /** In tiles from the face's corner. */
  readonly x: number;
  readonly y: number;
  readonly cells: Float32Array;
  readonly materials: Uint8Array;
  /** Blocks with a pressed cell. */
  readonly blocks: Uint8Array;
  /** The highest snow cell and other cell, past which the refills leave nothing. */
  topSnow: number;
  topOther: number;
}

/** Cells that changed: [i0, i1) by [j0, j1) of a face. */
export interface Region {
  readonly face: number;
  readonly i0: number;
  readonly j0: number;
  readonly i1: number;
  readonly j1: number;
}

export const faceOf = ([x, y, z]: Vec3): number => {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  return ax >= ay && ax >= az ? (x > 0 ? 0 : 1) : ay >= az ? (y > 0 ? 2 : 3) : z > 0 ? 4 : 5;
};

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Cube coordinates of a direction on a face; null if the face looks away from it. */
export function faceUv(face: number, dir: Vec3): [number, number] | null {
  const w = dot(dir, FACE_AXIS[face]);
  return w > 0.5 * Math.hypot(...dir) ? [dot(dir, FACE_U[face]) / w, dot(dir, FACE_V[face]) / w] : null;
}

const keyOf = (face: number, x: number, y: number): number => (face * 262144 + x) * 262144 + y;

export class TrackStore {
  readonly tiles = new Map<number, Tile>();
  /** Metres of refill since the start: of snow, and of other ground. */
  filled = 0;
  settled = 0;
  /** Stamped since the last `drain`. */
  private dirty: Region[] = [];
  /** Radians of a face that a cell spans, and cells along a face edge. */
  readonly angle: number;
  readonly faceCells: number;

  constructor(readonly radius: number) {
    this.angle = CELL / radius;
    this.faceCells = Math.floor(Math.PI / 2 / this.angle);
  }

  /** Continuous cell coordinates: cell (i, j) covers [i, i + 1) by [j, j + 1). */
  cellOf(face: number, dir: Vec3): [number, number] | null {
    const uv = faceUv(face, dir);
    return uv && [(Math.atan(uv[0]) + Math.PI / 4) / this.angle, (Math.atan(uv[1]) + Math.PI / 4) / this.angle];
  }

  /** Unit direction of continuous cell coordinates. */
  cellDir(face: number, i: number, j: number): Vec3 {
    const u = Math.tan(i * this.angle - Math.PI / 4), v = Math.tan(j * this.angle - Math.PI / 4);
    const a = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
    const k = 1 / Math.hypot(1, u, v);
    return [(a[0] + u * fu[0] + v * fv[0]) * k, (a[1] + u * fu[1] + v * fv[1]) * k, (a[2] + u * fu[2] + v * fv[2]) * k];
  }

  /** Metres that one cell step along i and along j cover at sea level. */
  cellAxes(face: number, i: number, j: number): [Vec3, Vec3] {
    const step = (di: number, dj: number): Vec3 => {
      const a = this.cellDir(face, i - 5 * di, j - 5 * dj), b = this.cellDir(face, i + 5 * di, j + 5 * dj);
      return [((b[0] - a[0]) * this.radius) / 10, ((b[1] - a[1]) * this.radius) / 10, ((b[2] - a[2]) * this.radius) / 10];
    };
    return [step(1, 0), step(0, 1)];
  }

  tile(face: number, x: number, y: number): Tile | undefined {
    return this.tiles.get(keyOf(face, x, y));
  }

  drain(): Region[] {
    const dirty = this.dirty;
    this.dirty = [];
    return dirty;
  }

  /** Metres that a cell of a tile is pressed down now. */
  private left(tile: Tile, at: number): number {
    return Math.max(0, tile.cells[at] - ((tile.materials[at] & 3) === SNOW ? this.filled : this.settled));
  }

  /** Whether cells [i0, i1) by [j0, j1) of a face may hold a rut. */
  pressed(face: number, i0: number, j0: number, i1: number, j1: number): boolean {
    // Over the tiles there are, not the range: a coarse tile's quad spans millions of cells.
    for (const tile of this.tiles.values()) {
      if (tile.face !== face) continue;
      const left = tile.x * SIDE, top = tile.y * SIDE;
      const a = Math.max(0, Math.floor((i0 - left) / BLOCK)), b = Math.min(BLOCKS, Math.ceil((i1 - left) / BLOCK));
      const c = Math.max(0, Math.floor((j0 - top) / BLOCK)), d = Math.min(BLOCKS, Math.ceil((j1 - top) / BLOCK));
      for (let j = c; j < d; j++) {
        for (let i = a; i < b; i++) if (tile.blocks[j * BLOCKS + i]) return true;
      }
    }
    return false;
  }

  /**
   * Presses a capsule `width` wide from `from` to `to`, `sink` metres deep, with
   * sloped walls, into ground of a `material`.
   */
  stamp(from: Vec3, to: Vec3, width: number, sink: number, material: number): void {
    const half = width / 2;
    if (!(sink > 0 && half > 0)) return;
    for (const face of new Set([faceOf(from), faceOf(to)])) {
      const a = this.cellOf(face, from), b = this.cellOf(face, to);
      if (!a || !b) continue;
      const [ei, ej] = this.cellAxes(face, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      // The metric of the grid here.
      const ii = dot(ei, ei), ij = dot(ei, ej), jj = dot(ej, ej);
      const reach = half / (0.6 * CELL);
      const i0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - reach)), i1 = Math.min(this.faceCells, Math.ceil(Math.max(a[0], b[0]) + reach));
      const j0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - reach)), j1 = Math.min(this.faceCells, Math.ceil(Math.max(a[1], b[1]) + reach));
      if (i1 <= i0 || j1 <= j0) continue;
      const si = b[0] - a[0], sj = b[1] - a[1];
      const length2 = ii * si * si + 2 * ij * si * sj + jj * sj * sj;
      let tile: Tile | undefined;
      for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          const pi = i + 0.5 - a[0], pj = j + 0.5 - a[1];
          const t = length2 > 0 ? Math.min(1, Math.max(0, (ii * pi * si + ij * (pi * sj + pj * si) + jj * pj * sj) / length2)) : 0;
          const di = pi - t * si, dj = pj - t * sj;
          const away = Math.sqrt(ii * di * di + 2 * ij * di * dj + jj * dj * dj);
          if (away >= half) continue;
          // Flat over the middle, walls wide enough for the patch's vertices to follow.
          const w = Math.min(1, (half - away) / (0.9 * half));
          const deep = sink * w * w * (3 - 2 * w);
          const x = Math.floor(i / SIDE), y = Math.floor(j / SIDE);
          if (tile?.x !== x || tile.y !== y) tile = this.open(face, x, y);
          const column = i - x * SIDE, row = j - y * SIDE;
          const at = row * SIDE + column;
          if (deep <= this.left(tile, at)) continue;
          const snow = (material & 3) === SNOW;
          const value = deep + (snow ? this.filled : this.settled);
          tile.cells[at] = value;
          tile.materials[at] = material;
          tile.blocks[Math.floor(row / BLOCK) * BLOCKS + Math.floor(column / BLOCK)] = 1;
          if (snow) tile.topSnow = Math.max(tile.topSnow, value);
          else tile.topOther = Math.max(tile.topOther, value);
        }
      }
      this.dirty.push({ face, i0, j0, i1, j1 });
    }
  }

  /** Metres the ground is pressed down at a direction. */
  sinkAt(dir: Vec3): number {
    if (this.tiles.size === 0) return 0;
    const face = faceOf(dir);
    const [ci, cj] = this.cellOf(face, dir)!;
    const i = Math.floor(ci - 0.5), j = Math.floor(cj - 0.5);
    const s = ci - 0.5 - i, t = cj - 0.5 - j;
    const at = (a: number, b: number): number => {
      const x = Math.floor(a / SIDE), y = Math.floor(b / SIDE);
      const tile = this.tile(face, x, y);
      return tile ? this.left(tile, (b - y * SIDE) * SIDE + (a - x * SIDE)) : 0;
    };
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
  }

  /**
   * `seconds` of weather passed while `snowfall` mm of water an hour fell as
   * snow and `rainfall` as rain. Forgets tiles filled up or far from `camera`.
   */
  update(camera: Vec3, seconds: number, snowfall: number, rainfall: number): void {
    const passed = Math.max(0, seconds);
    this.filled += (MAX_SINK / REFILL_SECONDS) * passed * (snowfall / REFILL_RATE);
    this.settled += (MAX_SINK / SETTLE_SECONDS) * passed * Math.min(1.5, Math.max(0, (rainfall - LIGHT_RAIN) / (HEAVY_RAIN - LIGHT_RAIN)));
    if (this.tiles.size === 0) return;
    const length = Math.hypot(...camera);
    for (const [key, { face, x, y, topSnow, topOther }] of this.tiles) {
      const c = this.cellDir(face, (x + 0.5) * SIDE, (y + 0.5) * SIDE);
      const away = this.radius * Math.hypot(c[0] - camera[0] / length, c[1] - camera[1] / length, c[2] - camera[2] / length);
      // Half a tile's diagonal is 45 m.
      if ((topSnow <= this.filled && topOther <= this.settled) || away > KEEP + 45) this.tiles.delete(key);
    }
  }

  private open(face: number, x: number, y: number): Tile {
    const key = keyOf(face, x, y);
    let tile = this.tiles.get(key);
    if (!tile) {
      tile = {
        face, x, y, cells: new Float32Array(SIDE * SIDE), materials: new Uint8Array(SIDE * SIDE),
        blocks: new Uint8Array(BLOCKS * BLOCKS), topSnow: 0, topOther: 0,
      };
      this.tiles.set(key, tile);
    }
    return tile;
  }
}
