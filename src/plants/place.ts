/**
 * Deterministic placement. Each cube face is cut into n x n cells in (s, t),
 * with u = tan(s * pi/4), which keeps cells nearly equal in size. A cell's
 * plants depend only on the seed, the layer and its integer address.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { cubeDirection } from "../cube.ts";
import { BLOOMS, clearings, groveAt, GROWTH, pickSpecies, spacingOf, standAt, treeCover, treeLimits, lowland } from "../forest/density.ts";
import { SPECIES, type PlantForm } from "../flora/index.ts";
import { DENSITY } from "../paint/channels.ts";
import { biomeAt, BIOMES, climateAt, smoothstep } from "../planet/biomes.ts";
import { PLOTS, type PlotKind } from "../towns/types.ts";
import type { FeatureCells } from "../vector/snapshot.ts";
import type { CpuHeightField } from "../planet/terrain.ts";

export const LAYER_GRASS = 0, LAYER_SHRUB = 1, LAYER_TREE = 2;

/**
 * Bytes per instance: offset + scale f32x4, then yaw, tint and stand cover
 * (four bits each), rank, species (index into SPECIES).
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
  /** All plants up to this distance, then a share of thinNear / distance. */
  readonly thinNear: number;
  readonly thinMin: number;
}

export const LAYERS: readonly LayerSpec[] = [
  // The 1.5 m grid keeps bilinear heights within 5 cm of the field.
  { id: LAYER_GRASS, size: 24, side: 22, capacity: 512, slots: 224, grid: 16, range: 150, maxSpeed: 40, thinNear: 25, thinMin: 0.18 },
  { id: LAYER_SHRUB, size: 64, side: 20, capacity: 400, slots: 320, grid: 0, range: 500, maxSpeed: 80, thinNear: 100, thinMin: 0.2 },
  // side * side / size^2 reaches the density of a closed stand. Trees are never
  // thinned here.
  { id: LAYER_TREE, size: 200, side: 28, capacity: 784, slots: 2688, grid: 0, range: 4700, maxSpeed: 600, thinNear: 1e9, thinMin: 1 },
];

const FORMS: readonly PlantForm[] = ["grass", "shrub", "tree"];
const WETLAND = BIOMES.indexOf("wetland");
const ALPINE = BIOMES.indexOf("alpine");
const DESERT = BIOMES.indexOf("desert");
/** Dry washes hold this many times more plants than the desert around them. */
const WASH_BOOST = 3;
/** Metres over which a hollow is told from a ridge in the mountains. */
const HOLLOW_REACH = 120;
/** Tundra shrubs hug the ground: their mean height, metres. */
const TUNDRA_HEIGHT = 0.5;
const BOREAL = BIOMES.indexOf("borealForest");
const TUNDRA = BIOMES.indexOf("tundra");

const MAX_CAPACITY = Math.max(...LAYERS.map((spec) => spec.capacity));

/** Classification samples per cell side: biomes, temperature and cell bounds. */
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
/** Between a building's wall and grass, and a crown, metres. */
const WALL_GRASS = 0.2;
const WALL_GAP = 0.5;
/** The tallest shrub or grass between a town's houses, metres. */
const TOWN_HEIGHT = 1.2;
/** The tallest shrub or grass on a plot of each kind, metres; 0 where none grows. */
const PLOT_HEIGHT: Readonly<Record<PlotKind, number>> = { lawn: 0.35, garden: 0.8, meadow: 0.7, wheat: 1, barley: 1, rapeseed: 0, ploughed: 0, cobbles: 0, yard: 0.35 };
/** Wetland ground plants crowd to within this of open water, metres. */
const REED_BANK = 10;
/** These also stand this far out into water, metres. */
const REED_WADE = 1.5;
const idsOf = (...names: string[]): ReadonlySet<number> => new Set(names.map((name) => SPECIES.findIndex((s) => s.name === name)));
const REEDS = idsOf("Common reed", "Cattail", "Papyrus", "Soft rush");
/** In the desert these keep to washes and water. */
const THIRSTY = idsOf("Date palm", "Doum palm");
const THIRST_REACH = 80;
const BLOOMING = idsOf(...BLOOMS);
/** The grass of a grain field, whatever grows wild there. */
const GRAIN: Partial<Record<PlotKind, number>> = Object.fromEntries(
  Object.entries({ wheat: "Wild oat", barley: "Feather grass" }).map(([kind, name]) => [kind, SPECIES.findIndex((s) => s.name === name)]),
);
/** Plants of the outer edge of a pond. */
const SHORE_PLANTS = idsOf("Common reed", "Cattail", "Papyrus", "Soft rush", "Tussock sedge", "Bigelow sedge", "Curved sedge", "Cotton grass");

export const cellsPerFace = (radius: number, spec: LayerSpec): number => Math.round((radius * Math.PI) / 2 / spec.size);

/** Unit direction of the point (s, t) of a face, written into `out`. */
export function faceDirection(face: number, s: number, t: number, out: Float64Array): void {
  cubeDirection(face, Math.tan((s * Math.PI) / 4), Math.tan((t * Math.PI) / 4), out);
}

function mix(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const unit = (h: number): number => h / 4294967296;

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
  /** The species ids among the plants. */
  readonly species: Uint8Array;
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
  private readonly stoneHeights = new Float64Array((MAX_GRID + 1) ** 2);
  private readonly stoneRidges = new Float64Array((MAX_GRID + 1) ** 2);
  private readonly temperature = new Float64Array((COARSE + 1) ** 2);
  /** Metres the ground lies below its surroundings, at coarse nodes in the mountains. */
  private readonly hollow = new Float64Array((COARSE + 1) ** 2);
  /** Biome weights per coarse node, then those of the plant being placed. */
  private readonly biomes = Array.from({ length: (COARSE + 1) ** 2 }, () => new Float32Array(BIOMES.length));
  private readonly weights = new Float32Array(BIOMES.length);
  private readonly present = new Uint8Array(SPECIES.length);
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
    private readonly body: Body,
    private readonly heightField: CpuHeightField,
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
    this.present.fill(0);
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
    if (candidate === 0) {
      this.setOrigin();
      this.classify();
    }
    const end = Math.min(candidate + 8, total);
    for (let c = candidate; c < end; c++) this.place(c);
    this.step_ = nodes + end;
    return end === total ? this.finish() : null;
  }

  private direction(fx: number, fy: number): [number, number, number] {
    const n = cellsPerFace(this.body.radius, this.spec);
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
    this.heights[node] = this.heightField.smoothHeightAt(this.direction(a / this.grid, b / this.grid));
    this.stoneHeights[node] = this.heightField.stoneHeight;
    this.stoneRidges[node] = this.heightField.stoneRidged;
  }

  /** Biomes and temperature on the coarse grid, once all heights are known. */
  private classify(): void {
    const g = this.grid, stride = g / COARSE;
    for (let k = 0; k < this.biomes.length; k++) {
      const a = (k % (COARSE + 1)) * stride, b = ((k / (COARSE + 1)) | 0) * stride;
      const dir = this.direction(a / g, b / g);
      const height = this.heights[b * (g + 1) + a];
      const slope = this.slope(a / g, b / g);
      const paint = this.heightField.paint?.at(dir);
      this.temperature[k] = climateAt(this.body.radius, dir, height, paint).temperature;
      biomeAt(this.body.radius, dir, height, slope, this.biomes[k], paint);
      this.hollow[k] = this.biomes[k][ALPINE] > 0 ? this.ringHeight(a / g, b / g) - height : 0;
    }
  }

  /** Mean height at four points around (fx, fy). */
  private ringHeight(fx: number, fy: number): number {
    const reach = HOLLOW_REACH / this.spec.size;
    return 0.25 * (this.heightField.smoothHeightAt(this.direction(fx - reach, fy)) + this.heightField.smoothHeightAt(this.direction(fx + reach, fy))
      + this.heightField.smoothHeightAt(this.direction(fx, fy - reach)) + this.heightField.smoothHeightAt(this.direction(fx, fy + reach)));
  }

  private setOrigin(): void {
    const dir = this.direction(0.5, 0.5);
    const mid = this.grid / 2;
    this.originHeight = this.heights[mid * (this.grid + 1) + mid];
    const radius = this.body.radius + this.originHeight;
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

  /** Interpolates the coarse biome weights into `weights`. */
  private blend(fx: number, fy: number): void {
    const x = Math.min((fx * COARSE) | 0, COARSE - 1), y = Math.min((fy * COARSE) | 0, COARSE - 1);
    const tx = fx * COARSE - x, ty = fy * COARSE - y;
    const k = y * (COARSE + 1) + x;
    const a = this.biomes[k], b = this.biomes[k + 1], c = this.biomes[k + COARSE + 1], d = this.biomes[k + COARSE + 2];
    for (let i = 0; i < BIOMES.length; i++) {
      const low = a[i] + (b[i] - a[i]) * tx;
      const high = c[i] + (d[i] - c[i]) * tx;
      this.weights[i] = low + (high - low) * ty;
    }
  }

  private place(candidate: number): void {
    const { spec, weights } = this;
    const a = candidate % spec.side, b = (candidate / spec.side) | 0;
    const h0 = mix(mix(mix(this.body.seed, spec.id * 8 + this.face), this.i * spec.side + a), this.j * spec.side + b);
    const fx = (a + 0.1 + 0.8 * unit(mix(h0, 1))) / spec.side;
    const fy = (b + 0.1 + 0.8 * unit(mix(h0, 2))) / spec.side;

    // Neighbouring biomes mingle: each plant belongs to one, by weight.
    this.blend(fx, fy);
    let biome = 0;
    for (let left = unit(mix(h0, 4)) - weights[0]; left >= 0 && biome < BIOMES.length - 1; left -= weights[biome]) biome++;
    const growth = GROWTH[BIOMES[biome]];
    const form = FORMS[spec.id];
    const tree = spec.id === LAYER_TREE;
    const accept = unit(mix(h0, 3));
    const boost = biome === DESERT ? WASH_BOOST : 1;
    const dir = this.direction(fx, fy);
    const paint = this.heightField.paint?.at(dir);
    // Painted share of this form's density and of the trees', and each times its density.
    const own = DENSITY + 3 * (LAYER_TREE - spec.id);
    const painted = paint ? paint[own] : 0, density = growth[form] * (1 - painted) + (paint ? paint[own + 1] : 0);
    const trees = paint ? paint[DENSITY] : 0, treeShare = paint ? paint[DENSITY + 1] : 0;
    if (accept >= density * boost + (spec.id === LAYER_GRASS ? weights[WETLAND] : 0)) return;

    const any = unit(mix(h0, 11));
    let id = pickSpecies(biome, form, unit(mix(h0, 10)) < growth.grove ? groveAt(this.body.radius, dir, form) : any);
    if (id < 0) return;
    if (BLOOMING.has(id)) id = pickSpecies(biome, form, any);
    const temperature = this.lerp(this.temperature, COARSE, fx, fy);
    const slope = this.slope(fx, fy);
    let chance = density * clearings(growth.clump * (1 - painted), standAt(this.body.radius, dir, form))
      * Math.min(1, (spec.size / (spec.side * spacingOf(id))) ** 2);
    if (biome === ALPINE) {
      // Gullies and sheltered slopes hold the plants; scree, rock and high ground are nearly bare.
      const shelter = 0.02 + 0.98 * smoothstep(0, 7, this.lerp(this.hollow, COARSE, fx, fy));
      chance *= (spec.id === LAYER_GRASS ? 0.3 + 0.7 * shelter : shelter)
        * (1 - smoothstep(0.3, 0.55, slope)) * smoothstep(-6, 3, temperature);
      // The tree line.
      if (tree) chance *= smoothstep(-2, 5, temperature);
    }
    // Reeds and sedges crowd the banks, whatever the rest of the wetland does.
    const bank = spec.id === LAYER_GRASS && biome === WETLAND ? 1 : 0;
    if (accept >= Math.max(chance * boost, bank)) return;

    const radiusOut = this.excludedRadius[spec.id];
    if (radiusOut) {
      const e = this.excluded;
      const dx = dir[0] - e[0], dy = dir[1] - e[1], dz = dir[2] - e[2];
      if ((dx * dx + dy * dy + dz * dz) * this.body.radius ** 2 < radiusOut ** 2) return;
    }
    // Nothing grows in water, on roads or in buildings; trees and shrubs thin out towards the water.
    const { water, road, deck, building, trees: kept, plot } = this.features.edges(dir);
    // Yards are tended and fields cropped: trees only on lawns and yards, shrubs only in gardens, and there a third of all.
    const kind = plot < 0 ? undefined : PLOTS[plot];
    if (kind) {
      if (tree) {
        if (kind !== "lawn" && kind !== "yard") return;
      } else if (!PLOT_HEIGHT[kind] || (spec.id === LAYER_SHRUB && kind !== "garden") || (kind === "garden" && unit(mix(h0, 13)) >= 1 / 3)) return;
      else id = GRAIN[kind] ?? id;
    }
    const reed = bank === 1 && REEDS.has(id);
    // Blades of grass lean over the edge of a road.
    if (water < (reed ? -REED_WADE : 0) || road < (spec.id === LAYER_GRASS ? 0.3 : 0)) return;
    if (spec.id === LAYER_GRASS && building < WALL_GRASS) return;
    if (spec.id !== LAYER_GRASS) {
      const crown = tree ? TREE_CROWN : SHRUB_CROWN;
      // A low deck leaves the ground to grass, but no room for a crown.
      if (Math.min(road, deck) < crown + VERGE || unit(mix(h0, 9)) >= smoothstep(crown + SHORE_GAP, crown + SHORE_GAP + SHORE_RAMP, water)) return;
      // A town keeps its share of the trees, and more of its shrubs.
      if (building < crown + WALL_GAP || (kept < 1 && unit(mix(h0, 12)) >= (tree ? kept : 0.5 + 0.5 * kept))) return;
    }
    const cold = weights[BOREAL] + weights[TUNDRA] > 0;
    // A height taken from the grid leaves the dunes, washes and ponds to be looked up.
    const ground = spec.grid ? this.lerp(this.heights, spec.grid, fx, fy) : this.heightField.smoothHeightAt(dir);
    const stoneHeight = spec.grid ? this.lerp(this.stoneHeights, spec.grid, fx, fy) : this.heightField.stoneHeight;
    const stoneRidged = spec.grid ? this.lerp(this.stoneRidges, spec.grid, fx, fy) : this.heightField.stoneRidged;
    const height = ground + this.heightField.stonesAt(dir, ground, stoneHeight, stoneRidged);
    if (spec.grid && (cold || weights[DESERT] > 0)) this.heightField.smoothHeightAt(dir);
    const { pond, sand, wash } = this.heightField;
    if (biome === DESERT) {
      if (THIRSTY.has(id) && wash < 0.3 && water > THIRST_REACH) return;
      chance *= 1 + (WASH_BOOST - 1) * wash;
    }
    chance *= 1 - 0.97 * weights[DESERT] * smoothstep(0.3, 0.75, sand) * (1 - painted);
    const cover = treeCover(this.body.radius, dir, weights, height, slope, temperature, trees, treeShare);
    if (tree) {
      if (accept >= chance * treeLimits(weights, height, slope, temperature)) return;
    } else {
      chance *= 1 + (growth.under - 1) * cover;
      if (bank && water < REED_BANK) chance = 1;
      // None in water, on beaches, steep rock or snow.
      chance *= (reed ? smoothstep(-0.5, 0, height) : lowland(height, weights[WETLAND]))
        * (1 - smoothstep(0.45, 0.75, slope)) * smoothstep(-10, -6, temperature);
      if (accept >= chance) return;
    }
    // Painted thaw ponds of the cold biomes, which the features do not know of; shore plants wade in.
    if (cold && pond > (SHORE_PLANTS.has(id) ? 0.5 : 0)) return;

    const radius = this.body.radius + height;
    const at = this.count * 5;
    const floats = this.stagingFloats;
    floats[at] = dir[0] * radius - this.ox;
    floats[at + 1] = dir[1] * radius - this.oy;
    floats[at + 2] = dir[2] * radius - this.oz;
    const [low, high] = SPECIES[id].height;
    let tall = low + (high - low) * unit(mix(h0, 5));
    // On a plot it is cut down; elsewhere between a town's houses the tall ones are left out.
    if (!tree) {
      if (kind) tall = Math.min(tall, PLOT_HEIGHT[kind]);
      else if (kept < 1 && tall > TOWN_HEIGHT) return;
    }
    let scale = tall / (0.5 * (low + high));
    if (spec.id === LAYER_SHRUB) scale *= 1 - weights[TUNDRA] * (1 - Math.min(1, TUNDRA_HEIGHT / (0.5 * (low + high))));
    // Stunted towards the tree line.
    if (tree && biome === ALPINE) scale *= 0.6 + 0.4 * smoothstep(-2, 7, temperature);
    floats[at + 3] = scale;
    const rank = unit(mix(h0, 6));
    const bytes = this.count * INSTANCE_STRIDE + 16;
    this.stagingBytes[bytes] = mix(h0, 7) & 255;
    this.stagingBytes[bytes + 1] = (mix(h0, 8) & 0xf0) | Math.round(15 * cover);
    this.stagingBytes[bytes + 2] = (rank * 256) | 0;
    this.stagingBytes[bytes + 3] = id;
    this.present[id] = 1;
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
    let kinds = 0;
    for (let id = 0; id < this.present.length; id++) kinds += this.present[id];
    const species = new Uint8Array(kinds);
    for (let id = 0, n = 0; n < kinds; id++) if (this.present[id]) species[n++] = id;
    return { key: this.key, ox: this.ox, oy: this.oy, oz: this.oz, radius, slot: -1, species, ranks, normal: this.normal() };
  }

  /** Normal of the plane through the cell's diagonals. */
  private normal(): Vec3 {
    const g = this.grid;
    const corner = (a: number, b: number): Vec3 => {
      const dir = this.direction(a, b);
      const radius = this.body.radius + this.heights[b * g * (g + 1) + a * g];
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
