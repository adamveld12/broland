/**
 * Deterministic placement. Each cube face is cut into n x n cells in (s, t),
 * with u = tan(s * pi/4), which keeps cells nearly equal in size. A cell's
 * plants depend only on the seed, the layer and its integer address.
 */
import { FACE_AXIS, FACE_U, FACE_V, PLANET, type HeightField, type Vec3 } from "../contracts.ts";
import { MAX_TREE_DENSITY, treeCover } from "../forest/density.ts";
import type { FeatureCells } from "../vector/snapshot.ts";
import { LAYER_GRASS, LAYER_SHRUB, LAYER_TREE } from "./meshes.ts";

export type ClimateAt = (dir: Vec3, height: number) => { temperature: number; moisture: number };

/**
 * Bytes per instance: offset + scale f32x4, then yaw, tint and stand density
 * (four bits each), rank, dryness (trees: species) unorm8x4.
 */
export const INSTANCE_STRIDE = 20;
export const RANK_BUCKETS = 64;

export interface LayerSpec {
  readonly id: number;
  /** Cell edge, metres. */
  readonly size: number;
  /** Candidates per cell side; their square fits `capacity`. */
  readonly side: number;
  readonly capacity: number;
  readonly slots: number;
  /** Height grid quads per cell side; 0 asks the height field once per plant. */
  readonly grid: number;
  readonly range: number;
  /** Above this speed the layer is not generated. */
  readonly maxSpeed: number;
  /** LOD changes at these distances, each blended over +- the matching width. */
  readonly lodAt: readonly [number, number];
  readonly lodWidth: readonly [number, number];
  /** All plants up to this distance, then a share of thinNear / distance. */
  readonly thinNear: number;
  readonly thinMin: number;
}

export const LAYERS: readonly LayerSpec[] = [
  // The 1.5 m grid keeps bilinear heights within 5 cm of the field.
  { id: LAYER_GRASS, size: 24, side: 22, capacity: 512, slots: 224, grid: 16, range: 150, maxSpeed: 40, lodAt: [20, 55], lodWidth: [1.5, 3], thinNear: 25, thinMin: 0.18 },
  { id: LAYER_SHRUB, size: 64, side: 13, capacity: 192, slots: 320, grid: 0, range: 500, maxSpeed: 80, lodAt: [35, 120], lodWidth: [1.5, 4], thinNear: 100, thinMin: 0.2 },
  // side * side / size^2 reaches the density of a closed stand. Trees are never
  // thinned here, and trees.ts has their levels of detail.
  { id: LAYER_TREE, size: 200, side: 28, capacity: 784, slots: 1024, grid: 0, range: 3000, maxSpeed: 600, lodAt: [0, 0], lodWidth: [0, 0], thinNear: 1e9, thinMin: 1 },
];

const MAX_CAPACITY = Math.max(...LAYERS.map((spec) => spec.capacity));

/** Classification samples per cell side: climate, slope and cell bounds. */
const COARSE = 4;
const MAX_GRID = 16;
/** Crown radii, metres. */
const TREE_CROWN = 3.5;
const SHRUB_CROWN = 1;
/**
 * Trees and shrubs start this much further than their crown from water, and
 * reach full density over the next stretch; features.wgsl clears the far
 * forest to match. A road only has a narrow verge.
 */
const SHORE_GAP = 2;
const SHORE_RAMP = 15;
const VERGE = 0.5;

export const cellsPerFace = (spec: LayerSpec): number => Math.round((PLANET.radius * Math.PI) / 2 / spec.size);

/** Unit direction of the point (s, t) of a face, written into `out`. */
export function faceDirection(face: number, s: number, t: number, out: Float64Array): void {
  const u = Math.tan((s * Math.PI) / 4), v = Math.tan((t * Math.PI) / 4);
  const a = FACE_AXIS[face], du = FACE_U[face], dv = FACE_V[face];
  const x = a[0] + u * du[0] + v * dv[0];
  const y = a[1] + u * du[1] + v * dv[1];
  const z = a[2] + u * du[2] + v * dv[2];
  // Math.hypot is many times slower than this in V8, and this runs once per plant.
  const k = 1 / Math.sqrt(x * x + y * y + z * z);
  out[0] = x * k;
  out[1] = y * k;
  out[2] = z * k;
}

function mix(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const unit = (h: number): number => h / 4294967296;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Value noise in [0, 1], for stands and clearings. */
function patch(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2;
    const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    sum += weight * unit(mix(mix(mix(seed, ix + dx), iy + dy), iz + dz));
  }
  return sum;
}

/** One finished cell. */
export interface Cell {
  readonly key: number;
  /** Surface position the instance offsets are relative to. */
  readonly ox: number;
  readonly oy: number;
  readonly oz: number;
  /** Bounding sphere radius around the origin. */
  readonly radius: number;
  /** Instance slot in the layer's buffer; -1 when the cell is empty. */
  slot: number;
  /** ranks[k]: plants with rank below k / 64. */
  readonly ranks: Uint16Array;
  /** Mean unit normal of the ground, surface axes. */
  readonly normal: Vec3;
}

/**
 * Builds one cell in small steps so a frame can stop at any point. All buffers
 * are reused from cell to cell.
 */
export class CellBuilder {
  /** Instance data of the last finished cell, `count` entries. */
  readonly data = new ArrayBuffer(MAX_CAPACITY * INSTANCE_STRIDE);
  count = 0;

  private readonly staging = new ArrayBuffer(MAX_CAPACITY * INSTANCE_STRIDE);
  private readonly stagingWords = new Uint32Array(this.staging);
  private readonly stagingFloats = new Float32Array(this.staging);
  private readonly stagingBytes = new Uint8Array(this.staging);
  private readonly words = new Uint32Array(this.data);
  private readonly bucketOf = new Uint8Array(MAX_CAPACITY);
  private readonly cursor = new Uint16Array(RANK_BUCKETS);
  private readonly heights = new Float64Array((MAX_GRID + 1) ** 2);
  private readonly temperature = new Float64Array((COARSE + 1) ** 2);
  private readonly moisture = new Float64Array((COARSE + 1) ** 2);
  private readonly dir = new Float64Array(3);
  private readonly dirOut: [number, number, number] = [0, 0, 0];

  private spec: LayerSpec = LAYERS[0];
  private face = 0;
  private i = 0;
  private j = 0;
  private key = 0;
  private step_ = 0;
  private grid = 0;
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private originHeight = 0;

  private excluded: Vec3 = [0, 0, 0];
  private excludedRadius: readonly number[] = [];

  constructor(
    private readonly seed: number,
    private readonly heightField: HeightField,
    private readonly climateAt: ClimateAt,
    private readonly features: FeatureCells,
  ) {}

  /** No plants of a layer within its radius (metres) of the unit direction. */
  exclude(dir: Vec3, radiusByLayer: readonly number[]): void {
    this.excluded = dir;
    this.excludedRadius = radiusByLayer;
  }

  start(spec: LayerSpec, key: number, face: number, i: number, j: number): void {
    this.spec = spec;
    this.key = key;
    this.face = face;
    this.i = i;
    this.j = j;
    this.step_ = 0;
    this.count = 0;
    this.grid = spec.grid || COARSE;
  }

  /** Does a little work; returns the cell when it is complete. */
  step(): Cell | null {
    const nodes = (this.grid + 1) ** 2;
    if (this.step_ < nodes) {
      this.sampleNode(this.step_++);
      return null;
    }
    const candidate = this.step_ - nodes;
    const total = this.spec.side ** 2;
    if (candidate === 0) this.setOrigin();
    const end = Math.min(candidate + 8, total);
    for (let c = candidate; c < end; c++) this.place(c);
    this.step_ = nodes + end;
    return end === total ? this.finish() : null;
  }

  private direction(fx: number, fy: number): [number, number, number] {
    const n = cellsPerFace(this.spec);
    faceDirection(this.face, -1 + (2 * (this.i + fx)) / n, -1 + (2 * (this.j + fy)) / n, this.dir);
    const out = this.dirOut;
    out[0] = this.dir[0];
    out[1] = this.dir[1];
    out[2] = this.dir[2];
    return out;
  }

  private sampleNode(node: number): void {
    const side = this.grid + 1;
    const a = node % side, b = (node / side) | 0;
    const dir = this.direction(a / this.grid, b / this.grid);
    const height = this.heightField.heightAt(dir);
    this.heights[node] = height;
    const stride = this.grid / COARSE;
    if (a % stride === 0 && b % stride === 0) {
      const climate = this.climateAt(dir, height);
      const k = (b / stride) * (COARSE + 1) + a / stride;
      this.temperature[k] = climate.temperature;
      this.moisture[k] = climate.moisture;
    }
  }

  private setOrigin(): void {
    const dir = this.direction(0.5, 0.5);
    const mid = this.grid / 2;
    this.originHeight = this.heights[mid * (this.grid + 1) + mid];
    const radius = PLANET.radius + this.originHeight;
    this.ox = dir[0] * radius;
    this.oy = dir[1] * radius;
    this.oz = dir[2] * radius;
  }

  /** Bilinear value of a (side x side) grid at (fx, fy) in [0, 1]. */
  private lerp(values: Float64Array, quads: number, fx: number, fy: number): number {
    const x = Math.min((fx * quads) | 0, quads - 1), y = Math.min((fy * quads) | 0, quads - 1);
    const tx = fx * quads - x, ty = fy * quads - y;
    const k = y * (quads + 1) + x;
    const low = values[k] + (values[k + 1] - values[k]) * tx;
    const high = values[k + quads + 1] + (values[k + quads + 2] - values[k + quads + 1]) * tx;
    return low + (high - low) * ty;
  }

  private slope(fx: number, fy: number): number {
    const g = this.grid, h = this.heights;
    const x = Math.min((fx * g) | 0, g - 1), y = Math.min((fy * g) | 0, g - 1);
    const k = y * (g + 1) + x;
    const run = (2 * this.spec.size) / g;
    return Math.hypot(
      (h[k + 1] - h[k] + h[k + g + 2] - h[k + g + 1]) / run,
      (h[k + g + 1] - h[k] + h[k + g + 2] - h[k + 1]) / run,
    );
  }

  private place(candidate: number): void {
    const { spec } = this;
    const a = candidate % spec.side, b = (candidate / spec.side) | 0;
    const h0 = mix(mix(mix(this.seed, spec.id * 8 + this.face), this.i * spec.side + a), this.j * spec.side + b);
    const fx = (a + 0.1 + 0.8 * unit(mix(h0, 1))) / spec.side;
    const fy = (b + 0.1 + 0.8 * unit(mix(h0, 2))) / spec.side;

    const temperature = this.lerp(this.temperature, COARSE, fx, fy);
    const moisture = this.lerp(this.moisture, COARSE, fx, fy);
    const slope = this.slope(fx, fy);
    const tree = spec.id === LAYER_TREE;
    const accept = unit(mix(h0, 3));
    let density = 0;
    // Grass and shrubs: none on snow, steep rock or desert.
    if (!tree) {
      density = 1 - smoothstep(0.45, 0.75, slope);
      if (spec.id === LAYER_GRASS) density *= smoothstep(0.24, 0.42, moisture) * smoothstep(-5, 1, temperature);
      else density *= 0.55 * smoothstep(0.27, 0.45, moisture) * smoothstep(-5, 2, temperature);
      if (accept >= density) return;
    }

    const dir = this.direction(fx, fy);
    // Height only ever lowers the cover, so this spares most height lookups.
    if (tree && accept * MAX_TREE_DENSITY >= treeCover(dir, PLANET.maxHeight, slope, temperature, moisture).density) return;
    const radiusOut = this.excludedRadius[spec.id];
    if (radiusOut) {
      const e = this.excluded;
      const dx = dir[0] - e[0], dy = dir[1] - e[1], dz = dir[2] - e[2];
      if ((dx * dx + dy * dy + dz * dz) * PLANET.radius ** 2 < radiusOut ** 2) return;
    }
    // Nothing grows in water or on roads; trees and shrubs thin out towards the water.
    const { water, road } = this.features.edges(dir);
    if (water < 0 || road < 0) return;
    if (spec.id !== LAYER_GRASS) {
      const crown = tree ? TREE_CROWN : SHRUB_CROWN;
      if (road < crown + VERGE || unit(mix(h0, 9)) >= smoothstep(crown + SHORE_GAP, crown + SHORE_GAP + SHORE_RAMP, water)) return;
    }
    const height = spec.grid ? this.lerp(this.heights, spec.grid, fx, fy) : this.heightField.heightAt(dir);
    const cover = treeCover(dir, height, slope, temperature, moisture);
    if (tree) {
      if (accept * MAX_TREE_DENSITY >= cover.density) return;
    } else {
      // None in water or on beaches.
      density *= smoothstep(2.5, 5, height);
      if (spec.id === LAYER_SHRUB) {
        const k = PLANET.radius / 45;
        density *= 0.15 + 0.85 * smoothstep(0.3, 0.55, patch(dir[0] * k, dir[1] * k, dir[2] * k, this.seed + spec.id));
      }
      if (accept >= density) return;
    }

    const radius = PLANET.radius + height;
    const at = this.count * 5;
    const floats = this.stagingFloats;
    floats[at] = dir[0] * radius - this.ox;
    floats[at + 1] = dir[1] * radius - this.oy;
    floats[at + 2] = dir[2] * radius - this.oz;
    const size = unit(mix(h0, 5));
    // Trees of about 8 to 23 m.
    floats[at + 3] = tree ? 0.75 + 1.15 * size * size : 0.65 + 0.75 * size * size;
    const rank = unit(mix(h0, 6));
    const bytes = this.count * INSTANCE_STRIDE + 16;
    this.stagingBytes[bytes] = mix(h0, 7) & 255;
    this.stagingBytes[bytes + 1] = (mix(h0, 8) & 0xf0) | Math.round((15 * cover.density) / MAX_TREE_DENSITY);
    this.stagingBytes[bytes + 2] = (rank * 256) | 0;
    this.stagingBytes[bytes + 3] = tree ? (unit(mix(h0, 4)) >= cover.conifer ? 1 : 0) : 255 * (1 - smoothstep(0.34, 0.6, moisture));
    this.bucketOf[this.count] = (rank * RANK_BUCKETS) | 0;
    this.count++;
  }

  /** Orders instances by rank, so that thinning draws a prefix. */
  private finish(): Cell {
    const { spec, cursor } = this;
    const ranks = new Uint16Array(RANK_BUCKETS + 1);
    cursor.fill(0);
    for (let n = 0; n < this.count; n++) cursor[this.bucketOf[n]]++;
    let total = 0;
    for (let k = 0; k < RANK_BUCKETS; k++) {
      const size = cursor[k];
      cursor[k] = total;
      total += size;
      ranks[k + 1] = total;
    }
    for (let n = 0; n < this.count; n++) {
      const to = cursor[this.bucketOf[n]]++ * 5;
      for (let w = 0; w < 5; w++) this.words[to + w] = this.stagingWords[n * 5 + w];
    }
    let low = Infinity, high = -Infinity;
    for (let n = 0; n < (this.grid + 1) ** 2; n++) {
      low = Math.min(low, this.heights[n]);
      high = Math.max(high, this.heights[n]);
    }
    const radius = Math.hypot(spec.size * 0.75, Math.max(high - this.originHeight, this.originHeight - low)) + 20;
    return { key: this.key, ox: this.ox, oy: this.oy, oz: this.oz, radius, slot: -1, ranks, normal: this.normal() };
  }

  /** Normal of the plane through the cell's diagonals. */
  private normal(): Vec3 {
    const g = this.grid;
    const corner = (a: number, b: number): Vec3 => {
      const dir = this.direction(a, b);
      const radius = PLANET.radius + this.heights[b * g * (g + 1) + a * g];
      return [dir[0] * radius, dir[1] * radius, dir[2] * radius];
    };
    const a = corner(0, 0), b = corner(1, 0), c = corner(0, 1), d = corner(1, 1);
    const ux = d[0] - a[0], uy = d[1] - a[1], uz = d[2] - a[2];
    const vx = c[0] - b[0], vy = c[1] - b[1], vz = c[2] - b[2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const k = Math.sign(x * a[0] + y * a[1] + z * a[2]) / Math.sqrt(x * x + y * y + z * z);
    return [x * k, y * k, z * k];
  }
}
