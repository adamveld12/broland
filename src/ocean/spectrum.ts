/**
 * Initial wave amplitudes: the unified wind-sea spectrum of Elfouhaily et al. 1997 (as used by
 * Bruneton, Neyret and Holzschuch 2010) plus a narrow swell, split into one wavenumber band per
 * cascade so that no energy is counted twice.
 */
export const N = 128;
/** Patch sides in metres, in non-simple ratios so that repeats do not line up. */
export const PATCHES = [1201, 157, 23, 3.1];
/** Highest wavenumber index a cascade holds; its band ends where the next one starts. */
const TOP = 56;

const G = 9.81;
const KM = 370;
const CM = 0.23;
const WIND = 8;
const INVERSE_WAVE_AGE = 0.84;
const WIND_ANGLE = 0.6;
const SWELL_ANGLE = WIND_ANGLE + 0.9;
const SWELL_K = (2 * Math.PI) / 140;
const SWELL_HEIGHT = 0.4;

/** Long and short wave curvature spectra, and the upwind-crosswind spreading ratio. */
function windSea(k: number): { curvature: number; spread: number } {
  const phase = (x: number) => Math.sqrt((G / x) * (1 + (x / KM) ** 2));
  const c = phase(k);
  const kp = G * (INVERSE_WAVE_AGE / WIND) ** 2;
  const cp = phase(kp);
  const z0 = 3.7e-5 * (WIND ** 2 / G) * (WIND / cp) ** 0.9;
  const friction = (0.41 * WIND) / Math.log(10 / z0);

  const pm = Math.exp(-1.25 * (kp / k) ** 2);
  const sigma = 0.08 * (1 + 4 / INVERSE_WAVE_AGE ** 3);
  const peak = 1.7 ** Math.exp(-((Math.sqrt(k / kp) - 1) ** 2) / (2 * sigma ** 2));
  const long = pm * peak * Math.exp(-(INVERSE_WAVE_AGE / Math.sqrt(10)) * (Math.sqrt(k / kp) - 1));
  const low = 0.5 * 0.006 * Math.sqrt(INVERSE_WAVE_AGE) * (cp / c) * long;

  const am = 0.01 * (1 + (friction < CM ? 1 : 3) * Math.log(friction / CM));
  const high = 0.5 * am * (CM / c) * Math.exp(-0.25 * (k / KM - 1) ** 2) * pm;

  const spread = Math.tanh(Math.log(2) / 4 + 4 * (c / cp) ** 2.5 + 0.13 * (friction / CM) * (CM / c) ** 2.5);
  return { curvature: low + high, spread };
}

export interface Spectrum {
  /** Per texel: h0(k) and conj(h0(-k)), cascade after cascade. */
  readonly amplitudes: Float32Array<ArrayBuffer>;
  /** Mean square slope held by each cascade. */
  readonly slopeVariance: number[];
  /** Mean square slope of the ripples too short for any cascade. */
  readonly tail: number;
  /** Variance of the surface height, in m². */
  readonly heightVariance: number;
}

export function buildSpectrum(): Spectrum {
  const amplitudes = new Float32Array(PATCHES.length * N * N * 4);
  const slopeVariance: number[] = [];
  let heightVariance = 0;
  let seed = 1;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  // The swell is only a few modes wide, so it is normalised to its height on the grid.
  const swell = new Map<number, number>();
  const dk0 = (2 * Math.PI) / PATCHES[0];
  let swellSum = 0;
  for (let z = -TOP; z <= TOP; z++) {
    for (let x = -TOP; x <= TOP; x++) {
      const k = Math.hypot(x, z) * dk0;
      const angle = Math.atan2(z, x) - SWELL_ANGLE;
      const off = Math.atan2(Math.sin(angle), Math.cos(angle));
      const weight = Math.exp(-0.5 * (((k - SWELL_K) / (0.12 * SWELL_K)) ** 2 + (off / 0.15) ** 2));
      if (weight < 1e-3) continue;
      swell.set(((z + N) % N) * N + ((x + N) % N), weight);
      swellSum += weight;
    }
  }

  let lower = 0;
  PATCHES.forEach((patch, cascade) => {
    const dk = (2 * Math.PI) / patch;
    const upper = TOP * dk;
    const variance = new Float64Array(N * N);
    let slopes = 0;
    for (let row = 0; row < N; row++) {
      for (let column = 0; column < N; column++) {
        const kx = (column < N / 2 ? column : column - N) * dk;
        const kz = (row < N / 2 ? row : row - N) * dk;
        const k = Math.hypot(kx, kz);
        if (k === 0 || k <= lower || k > upper) continue;
        const i = row * N + column;
        const phi = Math.atan2(kz, kx) - WIND_ANGLE;
        if (Math.cos(phi) > 0) {
          const { curvature, spread } = windSea(k);
          // Half-plane form of the directional spectrum (their equation 67).
          variance[i] = (curvature * (1 + spread * Math.cos(2 * phi)) * dk * dk) / (Math.PI * k ** 4);
        }
        if (cascade === 0) variance[i] += ((SWELL_HEIGHT / 4) ** 2 * (swell.get(i) ?? 0)) / swellSum;
        heightVariance += variance[i];
        slopes += variance[i] * k * k;
      }
    }
    const base = cascade * N * N * 4;
    for (let i = 0; i < N * N; i++) {
      // Fixed modulus and random phase: the variance of the sum is then exact.
      const modulus = Math.sqrt(variance[i] / 2);
      const phase = 2 * Math.PI * random();
      const re = modulus * Math.cos(phase);
      const im = modulus * Math.sin(phase);
      const mirror = ((N - Math.floor(i / N)) % N) * N + ((N - (i % N)) % N);
      amplitudes[base + i * 4] = re;
      amplitudes[base + i * 4 + 1] = im;
      amplitudes[base + mirror * 4 + 2] = re;
      amplitudes[base + mirror * 4 + 3] = -im;
    }
    slopeVariance.push(slopes);
    lower = upper;
  });

  let tail = 0;
  const step = 1.02;
  for (let k = lower; k < 2e4; k *= step) tail += windSea(k * Math.sqrt(step)).curvature * Math.log(step);

  return { amplitudes, slopeVariance, tail, heightVariance };
}
