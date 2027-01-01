import { type HeightField, type Vec3 } from "../contracts.ts";
import type { Body } from "../bodies/body.ts";
import { CALM, HEIGHT, MOISTURE, TEMPERATURE } from "../paint/channels.ts";
import type { PaintStore } from "../paint/store.ts";
import type { GroundEdges } from "../vector/snapshot.ts";
import { awayFromHome, BIOMES, biomeAt, climateAt, climateOctaves, paintedShare, smoothstep } from "./biomes.ts";
import { Landforms } from "./landforms.ts";
import { MOUNTAIN_STONES, STONE_HEIGHT, STONE_RIDGED, stones } from "./stones.ts";
import { addPaintedSlope } from "./paint-grid.ts";
import { hash, makeOctave, sample, sampleSlope, type Octave } from "./noise.ts";

// Slot order is mirrored by the index constants in terrain.wgsl.
const WARP = 0; // two layers of three components
const CONTINENT = 6;
const CONTINENT_COUNT = 7;
const MASK = 13; // mountain A, mountain B, hills
const RIDGE = 16;
const RIDGE_COUNT = 7;
/** Ridge octaves whose slope the gullies follow; finer ones would twist them. */
const RIDGE_SLOPED = 6;
const DETAIL = 23;
const DETAIL_COUNT = 16;
const CLIMATE = 39;
export const OCTAVE_COUNT = CLIMATE + climateOctaves.length;

export const WARP_AMPLITUDE = [60_000, 8_000] as const;
const RIDGE_AMPLITUDE = 3_200;

function makeOctaves(seed: number): Octave[] {
  const exponents = [
    19, 19, 19, 16, 16, 16,
    22, 21, 20, 19, 18, 17, 16,
    21, 19, 18,
    17, 16, 15, 14, 13, 12, 11,
    15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0,
  ];
  const octaves = exponents.map((e, i) => makeOctave(2 ** e, hash(i, seed, 0, 0x5eed)));
  return octaves.concat(climateOctaves);
}

/** Height of a detail octave's noise, metres. Those of 4 m and 1 m stand twice as high: hummocks and stones that show. */
const reliefOf = (wavelength: number): number => wavelength * (wavelength === 4 || wavelength < 2 ? 1.2 : wavelength < 64 ? 0.6 : 1);

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Writes the domain warp, in metres, at a point on the sea-level sphere. */
export function warpAt(octaves: Octave[], x: number, y: number, z: number, out: Float64Array): void {
  out.fill(0);
  for (let layer = 0; layer < 2; layer++) {
    for (let c = 0; c < 3; c++) {
      out[c] += WARP_AMPLITUDE[layer] * sample(octaves[WARP + layer * 3 + c], x, y, z);
    }
  }
}

function continent(octaves: Octave[], x: number, y: number, z: number): number {
  let sum = 0, gain = 1;
  for (let i = 0; i < CONTINENT_COUNT; i++, gain *= 0.6) sum += gain * sample(octaves[CONTINENT + i], x, y, z);
  return sum;
}

export interface Terrain {
  readonly octaves: Octave[];
  /** Continent value that sits at sea level. */
  readonly sea: number;
}

const terrains = new WeakMap<Body, Terrain>();

export function terrainFor(body: Body): Terrain {
  let terrain = terrains.get(body);
  if (terrain) return terrain;
  const octaves = makeOctaves(body.seed);
  const samples = new Float64Array(4096);
  const warp = new Float64Array(3);
  for (let i = 0; i < samples.length; i++) {
    // Fibonacci sphere: near-uniform coverage.
    const z = 1 - (2 * (i + 0.5)) / samples.length;
    const r = Math.sqrt(1 - z * z) * body.radius;
    const x = r * Math.cos(i * 2.399963229728653), y = r * Math.sin(i * 2.399963229728653);
    warpAt(octaves, x, y, z * body.radius, warp);
    samples[i] = continent(octaves, x + warp[0], y + warp[1], z * body.radius + warp[2]);
  }
  samples.sort();
  terrain = { octaves, sea: samples[Math.floor(samples.length * 0.6)] };
  terrains.set(body, terrain);
  return terrain;
}

/** Vector features as collision sees them. */
export interface GroundFeatures {
  /** The height as the features shape it; `raw` gives the bare terrain anywhere nearby. */
  shape(dir: Vec3, height: number, raw: (dir: Vec3) => number): number;
  waterAt(dir: Vec3): number;
  /** How far features hold the finest tiles' height, 0 to 1, where it is `h`. */
  blendAt(dir: Vec3, h: number): number;
  deckAt(dir: Vec3): number;
  edges(dir: Vec3): GroundEdges;
}

/** What navigation, the simulators and the tools ask of a world's ground. */
export type GroundField = Pick<CpuHeightField, keyof CpuHeightField>;

export class CpuHeightField implements HeightField {
  private readonly terrain: Terrain;
  private readonly warp = new Float64Array(3);
  private readonly landforms: Landforms;
  private readonly weights = new Float32Array(BIOMES.length);
  private readonly natural = new Float32Array(BIOMES.length);
  /** The ground's rise per metre, which gullies run down, and one noise's share of it. */
  private readonly slope = new Float64Array(3);
  private readonly gradient = new Float64Array(3);

  /** `paint` shapes the ground as it does in the tile producer. */
  constructor(readonly body: Body, private readonly features?: GroundFeatures, public paint?: PaintStore) {
    this.terrain = terrainFor(body);
    this.landforms = new Landforms(body, this.terrain.octaves);
  }

  waterAt(dir: Vec3): number {
    return this.features?.waterAt(dir) ?? -Infinity;
  }

  /** Metres to the nearest water and roadway, negative inside. */
  edges(dir: Vec3): GroundEdges {
    return this.features?.edges(dir) ?? { water: Infinity, road: Infinity, roadway: Infinity, deck: Infinity, building: Infinity, trees: 1, plot: -1 };
  }

  deckAt(dir: Vec3): number {
    return this.features?.deckAt(dir) ?? -Infinity;
  }

  /** What pondAt would give at the point of the last heightAt, without its cost. */
  pond = 0;
  /** Loose dune sand and dry wash bed there, 0 to 1. */
  sand = 0;
  wash = 0;

  /** Metres of stones and how ridged, at the point of the last smoothHeightAt. */
  stoneHeight = 0;
  stoneRidged = 0;

  /** The ground one stands on: of its stones, only the metre wide ones. */
  heightAt(dir: Vec3): number {
    const h = this.smoothHeightAt(dir);
    return h + this.stonesAt(dir, h, this.stoneHeight, this.stoneRidged, 1);
  }

  /** The ground without its stones, which change over decimetres. */
  smoothHeightAt(dir: Vec3): number {
    const h = this.bareHeight(dir);
    this.pond = Math.min(this.landforms.pond, 1);
    this.sand = this.landforms.sand;
    this.wash = this.landforms.wash;
    // Shaping asks for the ground elsewhere, which would change these.
    const height = this.stoneHeight, ridged = this.stoneRidged;
    const shaped = this.features ? this.features.shape(dir, h, this.bareHeight) : h;
    this.stoneHeight = height;
    this.stoneRidged = ridged;
    return shaped;
  }

  /**
   * What the `octaves` coarsest stones add to ground `h` high, all of them if
   * left out: none on the shore, under water, or where features shape the
   * ground, fading as the tile producer fades them.
   */
  stonesAt(dir: Vec3, h: number, height: number, ridged: number, octaves?: number): number {
    // A field without features is the one tools plan on: it has no stones.
    let tall = height * smoothstep(0.3, 1, h);
    if (!this.features || tall <= 0.005) return 0;
    tall *= 1 - this.features.blendAt(dir, h);
    const R = this.body.radius;
    return tall > 0 ? stones(dir[0] * R, dir[1] * R, dir[2] * R, tall, ridged, octaves) : 0;
  }

  /**
   * How far inside a painted thaw pond or lake of the tundra and boreal forest
   * a point is: 0 outside, rising to 1 in open water.
   */
  pondAt(dir: Vec3): number {
    // Cold biomes end where mountains turn alpine, so warm lowlands have none.
    if (climateAt(this.body.radius, dir, 0, this.paint?.at(dir)).temperature >= 18.1) return 0;
    this.bareHeight(dir);
    return Math.min(this.landforms.pond, 1);
  }

  /** The terrain without vector features or the biomes' landforms. */
  baseHeightAt(dir: Vec3): number {
    return this.sampleHeight(dir, false);
  }

  /** The terrain without vector features. */
  private readonly bareHeight = (dir: Vec3): number => this.sampleHeight(dir, true);

  private sampleHeight(dir: Vec3, landforms: boolean): number {
    const { octaves, sea } = this.terrain;
    let x = dir[0] * this.body.radius, y = dir[1] * this.body.radius, z = dir[2] * this.body.radius;
    warpAt(octaves, x, y, z, this.warp);
    x += this.warp[0];
    y += this.warp[1];
    z += this.warp[2];

    const d = continent(octaves, x, y, z) - sea;
    const land = smoothstep(-0.02, 0.08, d);
    const base =
      d > 0
        ? 150 * clamp01(d * 10) + 1800 * d
        : -150 * clamp01(-d * 20) - 3800 * smoothstep(0.02, 0.55, -d) + 1500 * d;
    // Ranges follow the zero line of one noise, gated by another. The ramps are
    // wide because a steep mask magnifies f32 noise error into centimetres.
    const mountain =
      smoothstep(0, 0.3, d) *
      smoothstep(0.45, 1, 1 - Math.abs(2.2 * sample(octaves[MASK], x, y, z))) *
      smoothstep(-0.25, 0.25, sample(octaves[MASK + 1], x, y, z));
    const hillNoise = sample(octaves[MASK + 2], x, y, z);
    const hills = land * smoothstep(-0.1, 0.35, hillNoise);

    const { slope, gradient } = this;
    slope.fill(0);
    let ridges = 0, weight = 1, amplitude = RIDGE_AMPLITUDE;
    if (mountain > 0) {
      for (let i = 0; i < RIDGE_COUNT; i++, amplitude *= 0.5) {
        const sloped = i < RIDGE_SLOPED;
        const n = sloped ? sampleSlope(octaves[RIDGE + i], x, y, z, gradient) : sample(octaves[RIDGE + i], x, y, z);
        const r = Math.max(1 - Math.abs(2 * n), 0);
        if (sloped) {
          const rise = mountain * amplitude * weight * -4 * r * Math.min(Math.max(12 * n, -1), 1);
          for (let k = 0; k < 3; k++) slope[k] += rise * gradient[k];
        }
        const v = r * r * weight;
        ridges += amplitude * v;
        weight = clamp01(v * 1.7);
      }
    }

    const paint = this.paint?.at(dir) ?? null;
    const calm = paint ? paint[CALM] : 0, off = paint ? paint[HEIGHT] : 0;
    const h0 = (base + mountain * ridges) * (1 - calm) + off;
    // A painted mountain is as rough as a natural one.
    const mount = paint ? Math.max(mountain * (1 - calm), smoothstep(150, 1200, off)) : mountain;
    const share = paint ? paintedShare(paint) : 0;
    // Deep under the sea there are no biomes, and none of their cost.
    const weights = landforms && h0 > -200 ? biomeAt(this.body.radius, dir, h0, 0, this.weights, paint) : this.weights.fill(0);
    const rough = 0.006 + 0.05 * hills + 0.09 * mount;
    // Biomes smooth or keep the ground only up to a couple of kilometres: the
    // larger shape of the land, which rivers follow, is the same under all.
    const fade = smoothstep(-200, -100, h0);
    // Painted biomes and climate must not sink dry land into the sea, so the
    // ground is also built as the unpainted biomes would leave it. That comes
    // first: `begin` leaves the landforms set up for its last call.
    const dressed = landforms && paint !== null && h0 > -200
      && (share > 0 || paint[TEMPERATURE] !== 0 || paint[MOISTURE] !== 0);
    let plain = 1, rock = 0;
    if (dressed) {
      const natural = biomeAt(this.body.radius, dir, h0, 0, this.natural);
      plain = 1 + (this.landforms.begin(x, y, z, dir, natural, mount, 0) - 1) * fade;
      rock = natural[BIOMES.length - 1];
    }
    const smoothing = landforms ? 1 + (this.landforms.begin(x, y, z, dir, weights, mount, share) - 1) * fade : 1;
    let detail = 0, micro = 0, plainDetail = 0, plainMicro = 0;
    for (let i = 0; i < DETAIL_COUNT; i++) {
      const o = octaves[DETAIL + i];
      const sloped = mount > 0 && o.wavelength > 2048;
      const raw = sloped ? sampleSlope(o, x, y, z, gradient) : sample(o, x, y, z);
      if (sloped) for (let k = 0; k < 3; k++) slope[k] += 0.09 * mount * o.wavelength * gradient[k];
      // Broken rock in the high mountains; `weights` ends with alpine.
      const broken = o.wavelength <= 128 ? 0.12 - 0.8 * Math.abs(raw) - raw : 0;
      const scale = reliefOf(o.wavelength);
      const value = scale * (raw + broken * weights[BIOMES.length - 1]) * (o.wavelength <= 2048 ? smoothing : 1);
      if (o.wavelength > 16) detail += value;
      else micro += value;
      if (!dressed) continue;
      const unpainted = scale * (raw + broken * rock) * (o.wavelength <= 2048 ? plain : 1);
      if (o.wavelength > 16) plainDetail += unpainted;
      else plainMicro += unpainted;
    }

    // Inland hollows are lifted out of the sea except in a few lake districts,
    // so the continents are not peppered with puddles.
    const ground = (detail: number, micro: number): number => {
      let h = base + mountain * ridges + rough * detail + Math.max(rough, 0.08) * micro;
      if (h < 25) {
        const keep = smoothstep(0.004, 0.05, d) * (1 - smoothstep(0.35, 0.5, hillNoise));
        h += (25 + (h - 25) * 0.03 - h) * keep;
      }
      return h * (1 - calm) + off;
    };
    let h = ground(detail, micro);
    if (dressed) h = Math.max(h, Math.min(ground(plainDetail, plainMicro), 3));
    for (let k = 0; k < 3; k++) slope[k] *= 1 - calm;
    if (landforms) {
      const formed = this.landforms.shape(h, weights, slope);
      h = formed + (h - formed) * calm;
      this.landforms.fade(1 - calm);
    }
    // Mountains are carved, the natural ones away from the start and every painted one.
    const painted = paint ? smoothstep(150, 1200, off) * (1 - calm) : 0;
    const dig = Math.max(mountain * awayFromHome(this.body.radius, dir) * (1 - calm), painted, weights[BIOMES.length - 1] * (1 - calm));
    if (dig > 0) {
      // Only where the ground is raised or lowered: tiles know of no paint beyond them.
      if (off !== 0) addPaintedSlope(this.body.radius, this.paint!, dir, off, smoothstep(0, 50, Math.abs(off)), slope);
      h = Math.max(h + this.landforms.carve(x, y, z, dir, slope, dig), Math.min(h, 3));
    }
    if (landforms) {
      let tall = 0, ridged = 0;
      for (let i = 0; i < BIOMES.length; i++) {
        tall += weights[i] * STONE_HEIGHT[i];
        ridged += weights[i] * STONE_RIDGED[i];
      }
      this.stoneHeight = Math.max(tall, MOUNTAIN_STONES * mount);
      this.stoneRidged = Math.max(ridged, mount);
    }
    if (h > 6000) h = 6000 + 3000 * Math.tanh((h - 6000) / 3000);
    return Math.min(Math.max(h, this.body.minHeight), this.body.maxHeight);
  }
}
