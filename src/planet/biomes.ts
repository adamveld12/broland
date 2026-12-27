// Climate and the ten land biomes. Mirrors biomes.wgsl.
import { type Vec3 } from "../contracts.ts";
import { BIOME, HEIGHT, MOISTURE, TEMPERATURE } from "../paint/channels.ts";
import { makeOctave, sample, type Octave } from "./noise.ts";

/** The order of the weights. */
export const BIOMES = [
  "rainforest", "savanna", "desert", "shrubland", "steppe",
  "temperateForest", "wetland", "borealForest", "tundra", "alpine",
] as const;
export type Biome = (typeof BIOMES)[number];

/** Sea-level temperature and moisture that a painted biome brings with it. */
const BIOME_CLIMATE: readonly (readonly [number, number])[] = [
  [27, 0.85], [25, 0.42], [25, 0.12], [15, 0.42], [9, 0.38], [13, 0.62], [12, 0.8], [2, 0.5], [-9, 0.45], [-2, 0.5],
];

/** biome_CLIMATE for biomes.wgsl. */
export const climateTable = (): string =>
  `const biome_CLIMATE = array<vec2f, 10>(${BIOME_CLIMATE.map(([t, m]) => `vec2f(${t.toFixed(2)}, ${m.toFixed(2)})`).join(", ")});`;

/** The share of the ground painted with any biome. */
export function paintedShare(paint: Float32Array): number {
  let share = 0;
  for (let b = 0; b < BIOMES.length; b++) share += paint[BIOME + b];
  return share;
}

export const CLIMATE_COUNT = 7;
// Climate ignores the planet seed so that climateAt needs none.
const CLIMATE_SEED = 7777;
const CLIMATE_GAIN = [0.7, 0.45, 0.36, 0.3, 0.22, 0.15, 0.1];

export const climateOctaves: Octave[] = Array.from({ length: CLIMATE_COUNT }, (_, i) =>
  makeOctave(2 ** (20 - 2 * i), CLIMATE_SEED + i));
/**
 * Landforms and biomes stay as they were around the start point, so that its
 * coast, lake and river keep their shape: nothing changes within the first
 * distance, everything beyond the second. Metres of chord.
 */
export const HOME: Vec3 = [-0.7961, -0.1982, -0.5718];
export const HOME_NEAR = 25_000;
export const HOME_FAR = 45_000;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** 0 around the start, 1 away from it. */
export function awayFromHome(radius: number, dir: Vec3): number {
  const x = dir[0] - HOME[0], y = dir[1] - HOME[1], z = dir[2] - HOME[2];
  return smoothstep(HOME_NEAR, HOME_FAR, Math.sqrt(x * x + y * y + z * z) * radius);
}

const noises = new Float64Array(CLIMATE_COUNT);

/** Samples the climate noise at `dir` and returns its moisture part. */
function climateNoise(radius: number, dir: Vec3): number {
  const x = dir[0] * radius, y = dir[1] * radius, z = dir[2] * radius;
  let wet = 0;
  for (let i = 0; i < CLIMATE_COUNT; i++) {
    noises[i] = sample(climateOctaves[i], x, y, z);
    wet += CLIMATE_GAIN[i] * noises[i];
  }
  return wet;
}

/** `Air.breakup` of terrain.wgsl where the climate was last sampled: what makes snow lines ragged. */
export const lastBreakup = (): number =>
  noises[2] + 0.8 * noises[3] + 0.6 * noises[4] + 0.5 * noises[5] + 0.4 * noises[6];

/**
 * Temperature in degrees Celsius and moisture in [0, 1]. +z is the spin axis.
 * `paint` is the painted sample at `dir`, if any.
 */
export function climateAt(radius: number, dir: Vec3, height: number, paint?: Float32Array | null): { temperature: number; moisture: number } {
  const wet = climateNoise(radius, dir);
  const sinLat = Math.abs(dir[2]);
  const lat = Math.asin(Math.min(sinLat, 1));
  let temperature = 29 - 46 * sinLat * sinLat - 0.0065 * Math.max(height, 0) + 5 * noises[1] + 3 * (noises[3] + noises[5]);
  // Lowlands collect water; high ground is drier.
  let moisture = clamp01(
    0.5 + wet +
      0.2 * (1 - smoothstep(20, 450, height)) - 0.25 * smoothstep(500, 2800, height) -
      0.22 * Math.exp(-(((lat - 0.45) / 0.18) ** 2)) + 0.25 * Math.exp(-((lat / 0.2) ** 2)),
  );
  if (paint) {
    let share = 0, warm = 0, damp = 0;
    for (let b = 0; b < BIOMES.length; b++) {
      const w = paint[BIOME + b];
      share += w;
      warm += w * BIOME_CLIMATE[b][0];
      damp += w * BIOME_CLIMATE[b][1];
    }
    temperature = temperature * (1 - share) + warm - share * 0.0065 * Math.max(height, 0) + paint[TEMPERATURE];
    moisture = clamp01(moisture * (1 - share) + damp + paint[MOISTURE]);
  }
  return { temperature, moisture };
}

/**
 * The share of each biome at a unit direction, in the order of BIOMES, summing
 * to 1. `height` is metres above sea level and `slope` rise over run. Meaningful
 * on land only.
 */
export function biomeAt(
  radius: number, dir: Vec3, height: number, slope = 0, out = new Float32Array(BIOMES.length), paint?: Float32Array | null,
): Float32Array {
  const { temperature: t, moisture: m } = climateAt(radius, dir, height, paint);
  const away = awayFromHome(radius, dir);

  // High and cold, or very high, or high and steep.
  let alpine = Math.max(smoothstep(1100, 1700, height) * (1 - smoothstep(7, 13, t)), smoothstep(2000, 2700, height));
  alpine += (1 - alpine) * smoothstep(0.6, 1, slope) * smoothstep(800, 1400, height);
  // Painted mountains turn alpine even where the start keeps the natural ones green.
  alpine *= paint ? Math.max(away, smoothstep(200, 900, paint[HEIGHT])) : away;
  let rest = 1 - alpine;
  // Low, wet and level, in patches.
  const wetland = rest * away * smoothstep(0.55, 0.65, m) * (1 - smoothstep(60, 140, height)) * smoothstep(-6, -2, t)
    * smoothstep(-0.12, 0.08, noises[2] + noises[4]) * (1 - smoothstep(0.08, 0.2, slope));
  rest -= wetland;
  const tundra = rest * (1 - smoothstep(-7, -3, t));
  rest -= tundra;
  const cold = rest * (1 - smoothstep(4, 7, t));
  rest -= cold;
  const boreal = cold * smoothstep(0.28, 0.36, m);
  const desert = rest * (1 - smoothstep(0.24, 0.32, m));
  rest -= desert;
  const hot = rest * smoothstep(17, 21, t);
  const mild = rest - hot;
  const rainforest = hot * smoothstep(0.64, 0.72, m);
  const forest = mild * smoothstep(0.47, 0.54, m);
  const shrubland = (mild - forest) * smoothstep(9, 12, t);

  // Around the start, all but forest is forest.
  const home = 1 - away;
  out[0] = rainforest * away;
  out[1] = (hot - rainforest) * away;
  out[2] = desert * away;
  out[3] = shrubland * away;
  out[4] = (mild - forest - shrubland + cold - boreal) * away;
  out[5] = forest * away + home * (1 - alpine - wetland);
  out[6] = wetland;
  out[7] = boreal * away;
  out[8] = tundra * away;
  out[9] = alpine;
  if (paint) {
    // A painted biome replaces what grows there; high ground stays alpine.
    const share = paintedShare(paint);
    for (let b = 0; b < BIOMES.length; b++) out[b] = out[b] * (1 - share) + (1 - alpine) * paint[BIOME + b];
    out[9] += alpine * share;
  }
  return out;
}
