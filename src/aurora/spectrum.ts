/**
 * What an aurora sheds at each height, as linear sRGB, from the lines and bands
 * that make up its light. Altitudes in km, wavelengths in nm.
 */

interface Line {
  readonly wavelength: number;
  /** CIE 1931 2 degree observer at that wavelength. */
  readonly xyz: readonly [number, number, number];
  /** Photons shed over all heights, against those of the green line. */
  readonly photons: number;
  /** Shape over the altitude for electrons that stop at `foot`, before it is scaled to `photons`. */
  readonly shape: (altitude: number, foot: number) => number;
}

/** Below its foot the light goes within a few km, as the air thickens; above it thins out over `rise`. */
const curtain = (altitude: number, foot: number, edge: number, rise: number): number =>
  Math.exp(-Math.exp(-(altitude - foot) / edge) - Math.max(0, altitude - foot) / rise);

const LINES: readonly Line[] = [
  // Atomic oxygen, green, held back below 95 km by the air that takes its energy first.
  { wavelength: 557.7, xyz: [0.557, 0.998, 0.005], photons: 1, shape: (h, foot) => curtain(h, foot + 3, 4, 36) },
  // Ionised nitrogen, violet and blue: where the electrons stop.
  { wavelength: 427.8, xyz: [0.2535, 0.0097, 1.233], photons: 0.22, shape: (h, foot) => curtain(h, foot, 3, 28) },
  { wavelength: 470.9, xyz: [0.19, 0.094, 1.26], photons: 0.05, shape: (h, foot) => curtain(h, foot, 3, 28) },
  // Atomic oxygen, red: it takes 110 s to shed, so only thin air above 200 km leaves it be.
  { wavelength: 630, xyz: [0.6424, 0.265, 0], photons: 0.16, shape: (h) => curtain(h, 215, 22, 60) },
  // Molecular nitrogen, deep red: with the violet it makes the pink hem of a strong aurora, below the green.
  { wavelength: 655, xyz: [0.224, 0.0835, 0], photons: 0.2, shape: (h, foot) => curtain(h, foot, 2.5, 7) * (1 - smooth(95, 108, foot)) },
];

/** Altitudes that the table spans, and the lower edge for the softest and the hardest electrons. */
export const BOTTOM = 85;
export const TOP = 400;
const FEET = [120, 96] as const;
export const HEIGHTS = 128;
export const ENERGIES = 8;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Light per km of height of a curtain that sheds one unit of luminance in the
 * green line, over its whole height: rows of ENERGIES, columns of HEIGHTS, four
 * numbers each, the last its luminance.
 */
export function auroraTable(): Float32Array {
  const out = new Float32Array(HEIGHTS * ENERGIES * 4);
  const altitude = (i: number): number => heightAt((i + 0.5) / HEIGHTS);
  const green = LINES[0].xyz[1] / LINES[0].wavelength;
  for (let e = 0; e < ENERGIES; e++) {
    const foot = FEET[0] + (FEET[1] - FEET[0]) * (e / (ENERGIES - 1));
    for (const { wavelength, xyz, photons, shape } of LINES) {
      let whole = 0;
      for (let h = BOTTOM; h < 700; h++) whole += shape(h, foot);
      if (whole < 1e-6) continue;
      for (let i = 0; i < HEIGHTS; i++) {
        const share = (photons * shape(altitude(i), foot)) / whole / wavelength / green;
        const [x, y, z] = xyz.map((c) => c * share);
        const at = (e * HEIGHTS + i) * 4;
        out[at] += 3.2406 * x - 1.5372 * y - 0.4986 * z;
        out[at + 1] += -0.9689 * x + 1.8758 * y + 0.0415 * z;
        out[at + 2] += 0.0557 * x - 0.204 * y + 1.057 * z;
        out[at + 3] += y;
      }
    }
  }
  // Pure lines lie outside of what a screen can show: what it lacks is cut off, which keeps the green from turning to lime.
  return out.map((value) => Math.max(0, value));
}

/** The table is closer packed lower down; matches aurora_row in aurora.wgsl. */
const heightAt = (x: number): number => BOTTOM + (TOP - BOTTOM) * x * x;
