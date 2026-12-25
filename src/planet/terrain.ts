import { PLANET, type HeightField, type Vec3 } from "../contracts.ts";
import { hash, noise } from "./noise.ts";

/** One noise lattice: wavelength in metres, hash seed and lattice shift. */
export interface Octave {
  readonly wavelength: number;
  readonly seed: number;
  readonly shift: Vec3;
}

// Slot order is mirrored by the index constants in terrain.wgsl.
const WARP = 0; // two layers of three components
const CONTINENT = 6;
const CONTINENT_COUNT = 7;
const MASK = 13; // mountain A, mountain B, hills
const RIDGE = 16;
const RIDGE_COUNT = 7;
const DETAIL = 23;
const DETAIL_COUNT = 15;
const CLIMATE = 38;
export const CLIMATE_COUNT = 7;
export const OCTAVE_COUNT = CLIMATE + CLIMATE_COUNT;
const CLIMATE_GAIN = [0.7, 0.45, 0.36, 0.3, 0.22, 0.15, 0.1];

export const WARP_AMPLITUDE = [60_000, 8_000] as const;
const RIDGE_AMPLITUDE = 3_200;
// Climate ignores the planet seed so that climateAt needs none.
const CLIMATE_SEED = 7777;

function makeOctave(wavelength: number, seed: number): Octave {
  const shift = (i: number): number => hash(i, 17, 31, seed) / 4294967296;
  return { wavelength, seed, shift: [shift(0), shift(1), shift(2)] };
}

function makeOctaves(seed: number): Octave[] {
  const exponents = [
    19, 19, 19, 16, 16, 16,
    22, 21, 20, 19, 18, 17, 16,
    21, 19, 18,
    17, 16, 15, 14, 13, 12, 11,
    15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
  ];
  const octaves = exponents.map((e, i) => makeOctave(2 ** e, hash(i, seed, 0, 0x5eed)));
  for (let i = 0; i < CLIMATE_COUNT; i++) octaves.push(makeOctave(2 ** (20 - 2 * i), CLIMATE_SEED + i));
  return octaves;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function sample(o: Octave, x: number, y: number, z: number): number {
  const k = 1 / o.wavelength;
  return noise(x * k + o.shift[0], y * k + o.shift[1], z * k + o.shift[2], o.seed);
}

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

const terrains = new Map<number, Terrain>();

export function terrainFor(seed: number): Terrain {
  let terrain = terrains.get(seed);
  if (terrain) return terrain;
  const octaves = makeOctaves(seed);
  const samples = new Float64Array(4096);
  const warp = new Float64Array(3);
  for (let i = 0; i < samples.length; i++) {
    // Fibonacci sphere: near-uniform coverage.
    const z = 1 - (2 * (i + 0.5)) / samples.length;
    const r = Math.sqrt(1 - z * z) * PLANET.radius;
    const x = r * Math.cos(i * 2.399963229728653), y = r * Math.sin(i * 2.399963229728653);
    warpAt(octaves, x, y, z * PLANET.radius, warp);
    samples[i] = continent(octaves, x + warp[0], y + warp[1], z * PLANET.radius + warp[2]);
  }
  samples.sort();
  terrain = { octaves, sea: samples[Math.floor(samples.length * 0.6)] };
  terrains.set(seed, terrain);
  return terrain;
}

/** Vector features as collision sees them. */
export interface GroundFeatures {
  /** The height as the features shape it; `raw` gives the bare terrain anywhere nearby. */
  shape(dir: Vec3, height: number, raw: (dir: Vec3) => number): number;
  waterAt(dir: Vec3): number;
}

export class CpuHeightField implements HeightField {
  private readonly terrain: Terrain;
  private readonly warp = new Float64Array(3);

  constructor(seed: number, private readonly features?: GroundFeatures) {
    this.terrain = terrainFor(seed);
  }

  waterAt(dir: Vec3): number {
    return this.features?.waterAt(dir) ?? -Infinity;
  }

  heightAt(dir: Vec3): number {
    const h = this.bareHeight(dir);
    return this.features ? this.features.shape(dir, h, this.bareHeight) : h;
  }

  /** The terrain without vector features. */
  private readonly bareHeight = (dir: Vec3): number => {
    const { octaves, sea } = this.terrain;
    let x = dir[0] * PLANET.radius, y = dir[1] * PLANET.radius, z = dir[2] * PLANET.radius;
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

    let ridges = 0, weight = 1, amplitude = RIDGE_AMPLITUDE;
    if (mountain > 0) {
      for (let i = 0; i < RIDGE_COUNT; i++, amplitude *= 0.5) {
        let v = Math.max(1 - Math.abs(2 * sample(octaves[RIDGE + i], x, y, z)), 0);
        v = v * v * weight;
        ridges += amplitude * v;
        weight = clamp01(v * 1.7);
      }
    }

    const rough = 0.006 + 0.05 * hills + 0.09 * mountain;
    let detail = 0, micro = 0;
    for (let i = 0; i < DETAIL_COUNT; i++) {
      const o = octaves[DETAIL + i];
      const value = o.wavelength * (o.wavelength < 64 ? 0.6 : 1) * sample(o, x, y, z);
      if (o.wavelength > 16) detail += value;
      else micro += value;
    }

    let h = base + mountain * ridges + rough * detail + Math.max(rough, 0.08) * micro;
    // Inland hollows are lifted out of the sea except in a few lake districts,
    // so the continents are not peppered with puddles.
    if (h < 25) {
      const keep = smoothstep(0.004, 0.05, d) * (1 - smoothstep(0.35, 0.5, hillNoise));
      h += (25 + (h - 25) * 0.03 - h) * keep;
    }
    if (h > 6000) h = 6000 + 3000 * Math.tanh((h - 6000) / 3000);
    return Math.min(Math.max(h, PLANET.minHeight), PLANET.maxHeight);
  };
}

/**
 * Temperature in degrees Celsius and moisture in [0, 1]. +z is the spin axis.
 */
export function climateAt(dir: Vec3, height: number): { temperature: number; moisture: number } {
  const x = dir[0] * PLANET.radius, y = dir[1] * PLANET.radius, z = dir[2] * PLANET.radius;
  climate ??= makeOctaves(0);
  let wet = 0;
  for (let i = 0; i < CLIMATE_COUNT; i++) {
    climateNoise[i] = sample(climate[CLIMATE + i], x, y, z);
    wet += CLIMATE_GAIN[i] * climateNoise[i];
  }
  const sinLat = Math.abs(dir[2]);
  const lat = Math.asin(Math.min(sinLat, 1));
  const temperature = 29 - 46 * sinLat * sinLat - 0.0065 * Math.max(height, 0) + 5 * climateNoise[1] + 3 * (climateNoise[3] + climateNoise[5]);
  // Lowlands collect water; high ground is drier.
  const moisture = clamp01(
    0.5 + wet +
      0.2 * (1 - smoothstep(20, 450, height)) - 0.25 * smoothstep(500, 2800, height) -
      0.22 * Math.exp(-(((lat - 0.45) / 0.18) ** 2)) + 0.25 * Math.exp(-((lat / 0.2) ** 2)),
  );
  return { temperature, moisture };
}
let climate: Octave[] | undefined;
const climateNoise = new Float64Array(CLIMATE_COUNT);
