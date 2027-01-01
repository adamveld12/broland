/**
 * The close relief: tiles near the camera are drawn in blocks, each cut finer
 * the nearer it is, whose vertices vs_block of terrain.wgsl raises.
 */
import { FACE_AXIS, FACE_U, FACE_V, TILE_QUADS, type Vec3 } from "../contracts.ts";
import type { Camera } from "./quadtree.ts";

/** Metres by which the relief has faded out: full to 30 m short of it. */
export const CLOSE_END = 180;
/** Metres between vertices, up to each distance from the camera. */
const GRADES: readonly (readonly [number, number])[] = [[10, 0.048], [30, 0.096], [CLOSE_END, 0.19]];
/** Mesh quads per block side, as BLOCK in terrain.wgsl. */
const BLOCK = 16;
const PER_SIDE = TILE_QUADS / BLOCK;
/** Sides of a block's quads, as powers of two: the mesh itself, then 2, 4 and 8. */
const SUBS = 4;
export const MAX_BLOCKS = 4096;

/** Block lists: one per sub and per land or not, as they take other pipelines. */
export class Blocks {
  /** Two words a block, all lists one after another once `pack` has run. */
  readonly words = new Uint32Array(2 * MAX_BLOCKS);
  /** Start and count of each list, in blocks. */
  readonly runs: { sub: number; land: boolean; start: number; count: number }[] = [];
  total = 0;
  private readonly lists = Array.from({ length: 2 * SUBS }, () => new Uint32Array(2 * MAX_BLOCKS));
  private readonly counts = new Uint32Array(2 * SUBS);
  /** Whether a road or a deck crosses a block, by tile and block; of the ground as built. */
  private readonly flat = new Map<number, boolean>();
  private readonly dir: [number, number, number] = [0, 0, 0];
  /** Sphere about the block last placed, from the planet's centre, and its distance. */
  private x = 0; private y = 0; private z = 0; private away = 0; private half = 0;

  /** `built` gives the metres to the nearest roadway or deck. */
  constructor(private readonly radius: number, private readonly camera: Camera, private readonly built: (dir: Vec3) => number) {}

  reset(): void {
    this.counts.fill(0);
    this.total = 0;
    this.runs.length = 0;
  }

  /** The ground has changed. */
  forget(): void {
    this.flat.clear();
  }

  /** Whether any of a tile comes near enough to be drawn in blocks. */
  near(distance: number): boolean {
    return distance < CLOSE_END && this.camera.height < CLOSE_END;
  }

  /**
   * Adds the blocks of a tile, whose ground lies between heights `lo` and `hi`,
   * that are in view; false if there is no room, and the tile is drawn whole.
   */
  add(face: number, level: number, x: number, y: number, key: number, lo: number, hi: number, draw: number, land: boolean): boolean {
    if (this.total + PER_SIDE * PER_SIDE > MAX_BLOCKS) return false;
    const side = 2 / 2 ** level / PER_SIDE;
    const quad = (this.radius * side) / BLOCK;
    // Distances go by the ground under the camera, as the morph does; culling by the tile's own heights.
    const ground = this.camera.ground, middle = (this.radius + (lo + hi) / 2) / (this.radius + ground);
    for (let by = 0; by < PER_SIDE; by++) {
      for (let bx = 0; bx < PER_SIDE; bx++) {
        const u = -1 + (x * PER_SIDE + bx + 0.5) * side, v = -1 + (y * PER_SIDE + by + 0.5) * side;
        this.place(face, u, v, side, ground);
        if (!this.camera.inView(this.x * middle, this.y * middle, this.z * middle, Math.hypot(this.half, (hi - lo) / 2) + 1)) continue;
        const sub = this.isFlat(key * 16 + by * PER_SIDE + bx) ? 0 : this.subOf(quad);
        let word = bx | (by << 2) | (sub << 4);
        for (let edge = 0; edge < 4; edge++) {
          const du = edge === 0 ? -side : edge === 1 ? side : 0, dv = edge === 2 ? -side : edge === 3 ? side : 0;
          this.place(face, u + du, v + dv, side, ground);
          // Neighbours of another level have other quads, but the same metres between vertices.
          const other = this.subOf(quad);
          if (other < sub) word |= (sub - other) << (7 + 3 * edge);
          // Flat ground beyond, seen only within a tile: across one, the neighbour's key is not at hand.
          const nx = bx + Math.sign(du), ny = by + Math.sign(dv);
          if (nx >= 0 && nx < PER_SIDE && ny >= 0 && ny < PER_SIDE) {
            this.place(face, u + du, v + dv, side, ground);
            if (this.isFlat(key * 16 + ny * PER_SIDE + nx)) word |= 1 << (19 + edge);
          }
        }
        const list = 2 * sub + (land ? 1 : 0);
        const at = 2 * this.counts[list]++;
        this.lists[list][at] = draw;
        this.lists[list][at + 1] = word;
        this.total++;
      }
    }
    return true;
  }

  /** Lays the lists into `words`, the finest first, as it is the nearest. */
  pack(): void {
    let start = 0;
    for (let list = 2 * SUBS - 1; list >= 0; list--) {
      const count = this.counts[list];
      if (count === 0) continue;
      this.words.set(this.lists[list].subarray(0, 2 * count), 2 * start);
      this.runs.push({ sub: list >> 1, land: (list & 1) === 1, start, count });
      start += count;
    }
  }

  private place(face: number, u: number, v: number, side: number, ground: number): void {
    const axis = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
    const k = 1 / Math.sqrt(1 + u * u + v * v);
    const d = this.dir;
    for (let c = 0; c < 3; c++) d[c] = (axis[c] + u * fu[c] + v * fv[c]) * k;
    const r = this.radius + ground;
    this.x = d[0] * r; this.y = d[1] * r; this.z = d[2] * r;
    this.half = this.radius * side * k * Math.SQRT1_2;
    this.away = this.camera.distance(this.camera.chord2(d[0], d[1], d[2]));
  }

  /** log2 of the sides a quad of `quad` metres takes at the block last placed. */
  private subOf(quad: number): number {
    const near = this.away - this.half;
    for (const [reach, spacing] of GRADES) {
      if (near < reach) return Math.min(SUBS - 1, Math.max(0, Math.round(Math.log2(quad / spacing))));
    }
    return 0;
  }

  /** Of the block last placed: a road or deck mesh lies 2 cm above its ground, which relief would pierce. */
  private isFlat(key: number): boolean {
    let flat = this.flat.get(key);
    if (flat === undefined) {
      flat = this.built(this.dir) < this.half;
      this.flat.set(key, flat);
    }
    return flat;
  }
}
