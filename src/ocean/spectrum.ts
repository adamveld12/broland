/**
 * Wave spectrum, reference amplitudes and variance totals, ported from
 * Main.cpp of Bruneton, Neyret and Holzschuch 2010 (see LICENSE). The spectrum
 * is that of Elfouhaily et al. 1997, "A unified directional spectrum for long
 * and short wind-driven waves". simulate.wgsl has the same one with a
 * direction; here it is integrated over all directions.
 */
import { gravityOf, type Body } from "../bodies/body.ts";

export const N = 256;
/** Horizontal displacement over that of linear waves: sharper crests, short of the surface crossing itself. */
export const CHOP = 1.25;
/** Sides of the four grids, metres. */
export const GRIDS = [5488, 392, 28, 2];
/** Each grid starts, in rad/m, where the one before it runs out of frequencies. */
export const K_MIN = GRIDS.map((_, g) => (g === 0 ? Math.PI / GRIDS[0] : (Math.PI * N) / GRIDS[g - 1]));

/** The sea of the table of filtered slope variances: wind in m/s and inverse wave age. */
const REFERENCE_WIND = 5;
const REFERENCE_AGE = 0.84;
const CM = 0.23;
const KM = 370;

const sqr = (x: number) => x * x;
const omega = (gravity: number, k: number) => Math.sqrt(gravity * k * (1 + sqr(k / KM)));

/**
 * Height spectrum over wavenumber `k` (rad/m), m² per rad/m, for a wind of
 * `wind` m/s at 10 m and an inverse wave age `age` (0.84 fully grown, to 5).
 * `gain` multiplies the long waves, about the peak.
 */
function spectrum(gravity: number, k: number, wind: number, age: number, gain = 1): number {
  const c = omega(gravity, k) / k;
  const kp = gravity * sqr(age / wind);
  const cp = omega(gravity, kp) / kp;

  const z0 = ((3.7e-5 * sqr(wind)) / gravity) * Math.pow(wind / cp, 0.9);
  const uStar = (0.41 * wind) / Math.log(10 / z0);

  const Lpm = Math.exp((-5 / 4) * sqr(kp / k));
  const gamma = age < 1 ? 1.7 : 1.7 + 6 * Math.log(age);
  const sigma = 0.08 * (1 + 4 / Math.pow(age, 3));
  const Gamma = Math.exp((-1 / (2 * sqr(sigma))) * sqr(Math.sqrt(k / kp) - 1));
  const Fp = Lpm * Math.pow(gamma, Gamma) * Math.exp((-age / Math.sqrt(10)) * (Math.sqrt(k / kp) - 1));
  const Bl = ((gain * 0.5 * 0.006 * Math.sqrt(age) * cp) / c) * Fp;

  const alpham = 0.01 * (uStar < CM ? 1 + Math.log(uStar / CM) : 1 + 3 * Math.log(uStar / CM));
  const Fm = Math.exp(-0.25 * sqr(k / KM - 1));
  const Bh = ((0.5 * Math.max(alpham, 0) * CM) / c) * Fm * Lpm;

  return (Bl + Bh) / (k * sqr(k));
}

export interface Bands {
  /** Variance of the surface height, m². */
  readonly height: number;
  /** Height variance times wavenumber, m: how far unit chop lowers the mean surface. */
  readonly lift: number;
  /** Variance of the surface slope held by each grid; the finest also holds the rest. */
  readonly slopes: number[];
}

export function bands(body: Body, wind: number, age: number, gain = 1): Bands {
  const gravity = gravityOf(body);
  let height = 0;
  let lift = 0;
  const slopes = [0, 0, 0, 0];
  for (let k = K_MIN[0], g = 0; k < 1e3; k *= 1.02) {
    while (g < 3 && k >= K_MIN[g + 1]) g++;
    const share = spectrum(gravity, k * 1.01, wind, age, gain) * k * 0.02;
    height += share;
    lift += k * 1.01 * share;
    slopes[g] += sqr(k * 1.01) * share;
  }
  return { height, lift, slopes };
}

export interface Reference {
  /** Per texel, the phase of grid 1, 2, 3 and 4 as unit complex numbers, kept for ever. */
  readonly phasors: Float32Array<ArrayBuffer>;
  /** Per texel, h0(k) of the reference sea. */
  readonly amplitudes: Float32Array<ArrayBuffer>;
  /** Added to each filtered slope variance, for the waves no grid holds. */
  readonly slopeVarianceDelta: number;
  /** Whole slope variance of the reference sea. */
  readonly slopeVariance: number;
}

export function buildReference(body: Body): Reference {
  const gravity = gravityOf(body);
  const phasors = new Float32Array(N * N * 8);
  const amplitudes = new Float32Array(N * N * 8);
  let held = 0;
  let seed = 1234;
  const random = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 7) / (1 << 24);
  };

  const peak = gravity * sqr(REFERENCE_AGE / REFERENCE_WIND);
  const cp = omega(gravity, peak) / peak;
  const z0 = ((3.7e-5 * sqr(REFERENCE_WIND)) / gravity) * Math.pow(REFERENCE_WIND / cp, 0.9);
  const am = (0.13 * ((0.41 * REFERENCE_WIND) / Math.log(10 / z0))) / CM;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = x >= N / 2 ? x - N : x;
      const j = y >= N / 2 ? y - N : y;
      for (let g = 0; g < 4; g++) {
        const dk = (2 * Math.PI) / GRIDS[g];
        const kx = i * dk;
        const ky = j * dk;
        const phi = random() * 2 * Math.PI;
        const at = (x + y * N) * 8 + 2 * g;
        phasors[at] = Math.cos(phi);
        phasors[at + 1] = Math.sin(phi);
        if (kx < 0 || (Math.abs(kx) < K_MIN[g] && Math.abs(ky) < K_MIN[g])) continue;
        const k = Math.hypot(kx, ky);
        // All waves in the half plane downwind, spread as cos 2φ about it.
        const c = omega(gravity, k) / k;
        const delta = Math.tanh(Math.log(2) / 4 + 4 * Math.pow(c / cp, 2.5) + am * Math.pow(CM / c, 2.5));
        const density = (spectrum(gravity, k, REFERENCE_WIND, REFERENCE_AGE) * (1 + delta * Math.cos(2 * Math.atan2(ky, kx)))) / (Math.PI * k);
        const h = Math.sqrt(density / 2) * dk;
        amplitudes[at] = h * phasors[at];
        amplitudes[at + 1] = h * phasors[at + 1];
        held += k * k * h * h * 2;
      }
    }
  }

  const slopeVariance = bands(body, REFERENCE_WIND, REFERENCE_AGE).slopes.reduce((a, b) => a + b);
  return { phasors, amplitudes, slopeVarianceDelta: 0.5 * (slopeVariance - held), slopeVariance };
}
