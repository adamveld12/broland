/** Mars, with what lies where on it: roughly the real places, whose shapes the generator makes. */
import { PRESETS } from "../sky/air.ts";
import type { Body } from "./body.ts";

const DEG = Math.PI / 180;

export const MARS: Body = {
  name: "Mars",
  seed: 4,
  radius: 3_389_500,
  mass: 6.4171e23,
  day: 88_775,
  tilt: 0.4396,
  minHeight: -9_800,
  maxHeight: 22_000,
  airHeight: 120_000,
  sea: false,
  arid: {
    haze: [0.42, 0.27, 0.16],
    ground: [0.26, 0.145, 0.08],
    colours: {
      dust: [0.4, 0.215, 0.105], dark: [0.12, 0.08, 0.057], rock: [0.15, 0.1, 0.075], sand: [0.095, 0.066, 0.052],
      frost: [0.86, 0.85, 0.83], veil: [0.52, 0.35, 0.24], wall: [0.21, 0.13, 0.085], strata: [0.52, 0.37, 0.27],
    },
    air: { ...PRESETS.mars, density: 0.1, dust: 9.5, dustColour: [0.95, 0.75, 0.565], glow: 0.642, glowTint: 0.183 },
    climate: { mean: 213, frost: 148, swing: 36, lapse: 0.0025, vapour: 0.12, pressure: 610, gas: 188.9 },
    high: 1_800,
    low: { lat: 67, lon: 208, long: 89 * DEG, short: 72 * DEG, height: -4_400 },
    // Tharsis.
    rise: { lat: -2, lon: 252, radius: 2_900_000, height: 6_500 },
    shields: [
      // Olympus, Ascraeus, Pavonis, Arsia, Alba and Elysium Mons.
      { lat: 18.65, lon: 226.2, radius: 310_000, rise: 25_300, scarp: 6_500, caldera: 40_000, pit: 3_000 },
      { lat: 11.92, lon: 255.9, radius: 230_000, rise: 15_500, scarp: 0, caldera: 25_000, pit: 3_200 },
      { lat: 1.48, lon: 247.04, radius: 190_000, rise: 9_500, scarp: 0, caldera: 23_000, pit: 4_200 },
      { lat: -8.35, lon: 239.91, radius: 220_000, rise: 12_500, scarp: 0, caldera: 58_000, pit: 1_300 },
      { lat: 40.5, lon: 250.4, radius: 620_000, rise: 5_500, scarp: 0, caldera: 50_000, pit: 1_000 },
      { lat: 25.02, lon: 147.21, radius: 220_000, rise: 14_500, scarp: 0, caldera: 8_000, pit: 600 },
    ],
    basins: [
      // Hellas, Argyre and Isidis.
      { lat: -42.4, lon: 70.5, radius: 1_150_000, depth: 9_000 },
      { lat: -49.7, lon: 316, radius: 480_000, depth: 4_800 },
      { lat: 12.9, lon: 87, radius: 620_000, depth: 4_300 },
    ],
    canyons: [
      // Valles Marineris: Ius, Melas and Coprates, then Eos and Capri and the way out to the north.
      { points: [[-6.8, 266, 11_000, 3_200], [-7.3, 273, 24_000, -300], [-8.4, 280.5, 31_000, -2_800], [-10.4, 287, 94_000, -4_600], [-12, 294, 48_000, -4_300], [-13.6, 301.5, 43_000, -4_200], [-14, 307.5, 62_000, -4_100]], sides: 15, slides: 6 },
      { points: [[-14, 307.5, 62_000, -4_100], [-12.5, 314.5, 114_000, -4_100], [-7, 320, 84_000, -4_000], [3, 322.5, 54_000, -4_000], [14, 325, 72_000, -4_300]], chaos: 1, sides: 3, slides: 1 },
      // Tithonium, Candor and Ophir.
      { points: [[-4.6, 268.5, 7_000, 3_500], [-4.8, 277, 18_000, 400], [-5.3, 284, 29_000, -2_200], [-6.6, 289, 70_000, -4_200], [-9.8, 287.5, 48_000, -4_500]], sides: 6, slides: 2 },
      { points: [[-3.9, 286, 36_000, -3_900], [-4.1, 290, 55_000, -4_000], [-6.6, 290, 48_000, -4_200]], slides: 3 },
      // Hebes, which has no way out, Juventae and Ganges.
      { points: [[-1, 282.2, 31_000, -2_800], [-1.2, 285.5, 31_000, -2_800]], slides: 1 },
      { points: [[-4.2, 298.3, 34_000, -3_500], [-1.5, 298.6, 29_000, -3_600]], sides: 1 },
      { points: [[-8.2, 309.5, 36_000, -3_800], [-7.6, 316, 55_000, -4_000], [-8, 320, 48_000, -4_000]], slides: 2 },
      // Noctis Labyrinthus.
      { points: [[-4.5, 257, 4_000, 5_200], [-6.8, 266, 9_000, 3_200]] },
      { points: [[-9.5, 258.5, 4_500, 5_000], [-7, 262, 6_000, 4_000], [-4.6, 268.5, 6_000, 3_500]] },
      { points: [[-6.5, 256, 4_000, 5_300], [-9, 262, 6_000, 4_300], [-7.1, 268, 8_000, 2_800]] },
      { points: [[-3.5, 261.5, 4_000, 4_800], [-10, 260.5, 4_000, 5_000]] },
      // Kasei, a flood's way from the rise to the lowlands.
      { points: [[3, 285, 18_000, -800], [14, 286, 26_000, -1_600], [23, 288.5, 34_000, -2_400], [26, 296, 40_000, -3_300], [27, 305, 50_000, -4_100]] },
      // Chasma Boreale, which cuts into the northern cap.
      { points: [[85.4, 360, 6_000, -3_600], [84.9, 335, 14_000, -4_300], [83.4, 316, 24_000, -4_700], [80.5, 306, 42_000, -4_850]] },
    ],
    caps: [
      { radius: 540_000, height: 2_900, base: -4_900, troughs: 620, ice: { lat: 90, lon: 0, radius: 550_000 } },
      { radius: 620_000, height: 3_000, base: 1_500, troughs: 420, ice: { lat: -86.6, lon: 315, radius: 215_000 } },
    ],
    dunes: [
      // Olympia Undae, then fields in Hellespontus, Syrtis, Ganges and the lowlands.
      ...[125, 143, 161, 179, 197, 215, 233].map((lon) => ({ lat: 80, lon, radius: 170_000 })),
      { lat: -46, lon: 38, radius: 90_000 }, { lat: -48.5, lon: 30, radius: 60_000 }, { lat: 8.8, lon: 67.3, radius: 55_000 },
      { lat: -7.7, lon: 315.5, radius: 45_000 }, { lat: -11, lon: 287, radius: 40_000 }, { lat: 27, lon: 330, radius: 70_000 },
    ],
    shades: [
      // Syrtis, Acidalia, the dark belt of the south and Utopia.
      { lat: 10, lon: 69, radius: 750_000, amount: 0.9 }, { lat: 44, lon: 330, radius: 1_150_000, amount: 0.84 },
      { lat: -28, lon: 350, radius: 1_300_000, amount: 0.63 }, { lat: -22, lon: 115, radius: 1_500_000, amount: 0.56 },
      { lat: -38, lon: 175, radius: 1_400_000, amount: 0.63 }, { lat: -45, lon: 235, radius: 1_200_000, amount: 0.49 },
      { lat: -12, lon: 300, radius: 700_000, amount: 0.42 }, { lat: 78, lon: 190, radius: 700_000, amount: 0.63 }, { lat: 50, lon: 105, radius: 900_000, amount: 0.49 },
      // Tharsis, Arabia, Elysium, Amazonis and Hellas lie under bright dust.
      { lat: 10, lon: 245, radius: 2_000_000, amount: -0.49 }, { lat: 22, lon: 25, radius: 1_500_000, amount: -0.63 },
      { lat: 22, lon: 160, radius: 1_200_000, amount: -0.63 }, { lat: 15, lon: 200, radius: 1_200_000, amount: -0.63 }, { lat: -43, lon: 70, radius: 1_000_000, amount: -0.7 },
    ],
  },
};
