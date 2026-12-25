/**
 * Wave spectrum, initial amplitudes and slope variance totals, ported from
 * Main.cpp of Bruneton, Neyret and Holzschuch 2010 (see LICENSE). The spectrum
 * is that of Elfouhaily et al. 1997, "A unified directional spectrum for long
 * and short wind-driven waves". The wind blows along x.
 */
export const N = 256;
/** Sides of the four grids, metres. */
export const GRIDS = [5488, 392, 28, 2];

const WIND = 5; // m/s, 10 m above the surface
const OMEGA = 0.84; // inverse wave age
const A = 1;
const CM = 0.23;
const KM = 370;

const sqr = (x: number) => x * x;
const omega = (k: number) => Math.sqrt(9.81 * k * (1 + sqr(k / KM)));

/** Directional spectrum, or with `omni` the one integrated over all directions. kx, ky in rad/m. */
export function spectrum(kx: number, ky: number, omni = false): number {
  const U10 = WIND;
  const k = Math.sqrt(kx * kx + ky * ky);
  const c = omega(k) / k;

  const kp = 9.81 * sqr(OMEGA / U10);
  const cp = omega(kp) / kp;

  const z0 = ((3.7e-5 * sqr(U10)) / 9.81) * Math.pow(U10 / cp, 0.9);
  const uStar = (0.41 * U10) / Math.log(10 / z0);

  const Lpm = Math.exp((-5 / 4) * sqr(kp / k));
  const gamma = OMEGA < 1 ? 1.7 : 1.7 + 6 * Math.log(OMEGA);
  const sigma = 0.08 * (1 + 4 / Math.pow(OMEGA, 3));
  const Gamma = Math.exp((-1 / (2 * sqr(sigma))) * sqr(Math.sqrt(k / kp) - 1));
  const Jp = Math.pow(gamma, Gamma);
  const Fp = Lpm * Jp * Math.exp((-OMEGA / Math.sqrt(10)) * (Math.sqrt(k / kp) - 1));
  const alphap = 0.006 * Math.sqrt(OMEGA);
  let Bl = ((0.5 * alphap * cp) / c) * Fp;

  const alpham = 0.01 * (uStar < CM ? 1 + Math.log(uStar / CM) : 1 + 3 * Math.log(uStar / CM));
  const Fm = Math.exp(-0.25 * sqr(k / KM - 1));
  let Bh = ((0.5 * alpham * CM) / c) * Fm * Lpm;

  if (omni) return (A * (Bl + Bh)) / (k * sqr(k));

  const a0 = Math.log(2) / 4;
  const am = (0.13 * uStar) / CM;
  const Delta = Math.tanh(a0 + 4 * Math.pow(c / cp, 2.5) + am * Math.pow(CM / c, 2.5));
  const phi = Math.atan2(ky, kx);

  if (kx < 0) return 0;
  Bl *= 2;
  Bh *= 2;

  return (A * (Bl + Bh) * (1 + Delta * Math.cos(2 * phi))) / (2 * Math.PI * sqr(sqr(k)));
}

export interface Spectrum {
  /** Per texel, h0(k) of grid 1, 2, 3 and 4 as complex numbers. */
  readonly amplitudes: Float32Array<ArrayBuffer>;
  /** Added to each filtered slope variance, for the waves no grid holds. */
  readonly slopeVarianceDelta: number;
  /** Share of the whole slope variance carried by each grid; the finest also carries the rest. */
  readonly slopeShare: number[];
  /** Standard deviation of the surface height, metres. */
  readonly heightDeviation: number;
}

export function buildSpectrum(): Spectrum {
  const amplitudes = new Float32Array(N * N * 8);
  const slopes = [0, 0, 0, 0];
  let heightVariance = 0;
  let seed = 1234;
  const random = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 7) / (1 << 24);
  };
  // Each grid starts where the one before it runs out of frequencies.
  const kMin = GRIDS.map((_, g) => (g === 0 ? Math.PI / GRIDS[0] : (Math.PI * N) / GRIDS[g - 1]));

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = x >= N / 2 ? x - N : x;
      const j = y >= N / 2 ? y - N : y;
      for (let g = 0; g < 4; g++) {
        const dk = (2 * Math.PI) / GRIDS[g];
        const kx = i * dk;
        const ky = j * dk;
        if (Math.abs(kx) < kMin[g] && Math.abs(ky) < kMin[g]) continue;
        const h = Math.sqrt(spectrum(kx, ky) / 2) * dk;
        const phi = random() * 2 * Math.PI;
        const at = (x + y * N) * 8 + 2 * g;
        amplitudes[at] = h * Math.cos(phi);
        amplitudes[at + 1] = h * Math.sin(phi);
        slopes[g] += (kx * kx + ky * ky) * h * h * 2;
        heightVariance += h * h * 2;
      }
    }
  }

  let theoretic = 0;
  for (let k = 5e-3; k < 1e3; k *= 1.001) theoretic += k * k * spectrum(k, 0, true) * (k * 1.001 - k);
  const total = slopes.reduce((a, b) => a + b);
  const slopeVarianceDelta = 0.5 * (theoretic - total);
  // The delta is added along and across the wind.
  slopes[3] += 2 * slopeVarianceDelta;
  const whole = total + 2 * slopeVarianceDelta;

  return {
    amplitudes,
    slopeVarianceDelta,
    slopeShare: slopes.map((s) => s / whole),
    heightDeviation: Math.sqrt(heightVariance),
  };
}
