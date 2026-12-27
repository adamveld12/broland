/**
 * Ruts pressed into snow: pages of 64 m at 0.1 m on the cube faces, kept only
 * where something was stamped. A face's cells are equal steps of angle, so one
 * is about 0.1 m wide everywhere.
 *
 * A cell holds the sink in metres plus the snow that had fallen (`filled`) when
 * it was pressed. Its sink now is what is left above today's `filled`, so
 * refilling touches no cell.
 */
import { FACE_AXIS, FACE_U, FACE_V, PLANET, type Vec3 } from "../contracts.ts";

/** Metres a cell spans at the middle of a face. */
export const CELL = 0.1;
/** Cells per side of a tile. */
export const SIDE = 640;
/** Metres of the deepest rut. */
export const MAX_SINK = 0.25;
/** Weather seconds in which snowfall of `REFILL_RATE` mm of water an hour fills the deepest rut. */
const REFILL_SECONDS = 900;
const REFILL_RATE = 2;
/** Metres from the camera past which tiles are forgotten. */
const KEEP = 1000;

const R = PLANET.radius;
const ANGLE = CELL / R;
/** Cells along a face edge. */
export const FACE_CELLS = Math.floor(Math.PI / 2 / ANGLE);

export interface Tile {
  readonly face: number;
  /** In tiles from the face's corner. */
  readonly x: number;
  readonly y: number;
  readonly cells: Float32Array;
  /** The highest cell, past which `filled` leaves nothing. */
  top: number;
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

/** Continuous cell coordinates: cell (i, j) covers [i, i + 1) by [j, j + 1). */
export function cellOf(face: number, dir: Vec3): [number, number] | null {
  const uv = faceUv(face, dir);
  return uv && [(Math.atan(uv[0]) + Math.PI / 4) / ANGLE, (Math.atan(uv[1]) + Math.PI / 4) / ANGLE];
}

/** Unit direction of continuous cell coordinates. */
export function cellDir(face: number, i: number, j: number): Vec3 {
  const u = Math.tan(i * ANGLE - Math.PI / 4), v = Math.tan(j * ANGLE - Math.PI / 4);
  const a = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
  const k = 1 / Math.hypot(1, u, v);
  return [(a[0] + u * fu[0] + v * fv[0]) * k, (a[1] + u * fu[1] + v * fv[1]) * k, (a[2] + u * fu[2] + v * fv[2]) * k];
}

/** Metres that one cell step along i and along j cover at sea level. */
export function cellAxes(face: number, i: number, j: number): [Vec3, Vec3] {
  const step = (di: number, dj: number): Vec3 => {
    const a = cellDir(face, i - 5 * di, j - 5 * dj), b = cellDir(face, i + 5 * di, j + 5 * dj);
    return [((b[0] - a[0]) * R) / 10, ((b[1] - a[1]) * R) / 10, ((b[2] - a[2]) * R) / 10];
  };
  return [step(1, 0), step(0, 1)];
}

const keyOf = (face: number, x: number, y: number): number => (face * 262144 + x) * 262144 + y;

export class TrackStore {
  readonly tiles = new Map<number, Tile>();
  /** Metres of refill since the start. */
  filled = 0;
  /** Stamped since the last `drain`. */
  private dirty: Region[] = [];

  tile(face: number, x: number, y: number): Tile | undefined {
    return this.tiles.get(keyOf(face, x, y));
  }

  drain(): Region[] {
    const dirty = this.dirty;
    this.dirty = [];
    return dirty;
  }

  /** Presses a capsule `width` wide from `from` to `to`, `sink` metres deep, with sloped walls. */
  stamp(from: Vec3, to: Vec3, width: number, sink: number): void {
    const radius = width / 2;
    if (!(sink > 0 && radius > 0)) return;
    for (const face of new Set([faceOf(from), faceOf(to)])) {
      const a = cellOf(face, from), b = cellOf(face, to);
      if (!a || !b) continue;
      const [ei, ej] = cellAxes(face, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      // The metric of the grid here.
      const ii = dot(ei, ei), ij = dot(ei, ej), jj = dot(ej, ej);
      const reach = radius / (0.6 * CELL);
      const i0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - reach)), i1 = Math.min(FACE_CELLS, Math.ceil(Math.max(a[0], b[0]) + reach));
      const j0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - reach)), j1 = Math.min(FACE_CELLS, Math.ceil(Math.max(a[1], b[1]) + reach));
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
          if (away >= radius) continue;
          // Flat over the middle, walls wide enough for the patch's vertices to follow.
          const w = Math.min(1, (radius - away) / (0.9 * radius));
          const value = sink * w * w * (3 - 2 * w) + this.filled;
          const x = Math.floor(i / SIDE), y = Math.floor(j / SIDE);
          if (tile?.x !== x || tile.y !== y) tile = this.open(face, x, y);
          const at = (j - y * SIDE) * SIDE + (i - x * SIDE);
          if (value > tile.cells[at]) {
            tile.cells[at] = value;
            tile.top = Math.max(tile.top, value);
          }
        }
      }
      this.dirty.push({ face, i0, j0, i1, j1 });
    }
  }

  /** Metres the snow is pressed down at a direction. */
  sinkAt(dir: Vec3): number {
    if (this.tiles.size === 0) return 0;
    const face = faceOf(dir);
    const [ci, cj] = cellOf(face, dir)!;
    const i = Math.floor(ci - 0.5), j = Math.floor(cj - 0.5);
    const s = ci - 0.5 - i, t = cj - 0.5 - j;
    const at = (a: number, b: number): number => {
      const x = Math.floor(a / SIDE), y = Math.floor(b / SIDE);
      const value = this.tile(face, x, y)?.cells[(b - y * SIDE) * SIDE + (a - x * SIDE)] ?? 0;
      return Math.max(0, value - this.filled);
    };
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
  }

  /**
   * `seconds` of weather passed while `snowfall` mm of water an hour fell as
   * snow. Forgets tiles filled up or far from `camera`.
   */
  update(camera: Vec3, seconds: number, snowfall: number): void {
    this.filled += (MAX_SINK / REFILL_SECONDS) * Math.max(0, seconds) * (snowfall / REFILL_RATE);
    if (this.tiles.size === 0) return;
    const length = Math.hypot(...camera);
    for (const [key, { face, x, y, top }] of this.tiles) {
      const c = cellDir(face, (x + 0.5) * SIDE, (y + 0.5) * SIDE);
      const away = R * Math.hypot(c[0] - camera[0] / length, c[1] - camera[1] / length, c[2] - camera[2] / length);
      // Half a tile's diagonal is 45 m.
      if (top <= this.filled || away > KEEP + 45) this.tiles.delete(key);
    }
  }

  private open(face: number, x: number, y: number): Tile {
    const key = keyOf(face, x, y);
    let tile = this.tiles.get(key);
    if (!tile) this.tiles.set(key, (tile = { face, x, y, cells: new Float32Array(SIDE * SIDE), top: 0 }));
    return tile;
  }
}
