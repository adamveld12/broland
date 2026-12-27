/**
 * Phobos and Deimos. Masses, mean radii and orbits as JPL gives them (ssd.jpl.nasa.gov/sats), half axes
 * after Willner et al. 2014 and Ernst et al. 2023, craters where the IAU's gazetteer has them.
 */
import type { Body } from "./body.ts";

export const PHOBOS: Body = {
  name: "Phobos",
  seed: 11,
  radius: 11_080,
  // The long one towards Mars.
  axes: [13_000, 11_400, 9_100],
  mass: 1.0618e16,
  // It keeps one side to Mars.
  day: 27_554,
  tilt: 0,
  minHeight: -3_600,
  maxHeight: 2_900,
  airHeight: 0,
  sea: false,
  moonlet: {
    uneven: 700,
    dust: 0.15,
    craters: [
      // Stickney, then Gulliver, Hall, Drunlo, Clustril, Reldresal, Grildrig, Todd, Roche, D'Arrest, Limtoc, Öpik, Shklovsky, Sharpless, Wendell, Skyresh and Flimnap.
      { lat: 1, lon: 311, radius: 4_500, depth: 1_250 },
      { lat: 62, lon: 197, radius: 2_750, depth: 600 }, { lat: -80, lon: 150, radius: 2_700, depth: 700 },
      { lat: 36.5, lon: 268, radius: 2_100, depth: 480 }, { lat: 60, lon: 269, radius: 1_700, depth: 420 },
      { lat: 41, lon: 321, radius: 1_450, depth: 330 }, { lat: 81, lon: 165, radius: 1_300, depth: 330 },
      { lat: -9, lon: 207, radius: 1_300, depth: 340 }, { lat: 53, lon: 177, radius: 1_150, depth: 300 },
      { lat: -39, lon: 181, radius: 1_050, depth: 270 }, { lat: -11, lon: 306, radius: 1_000, depth: 330 },
      { lat: -7, lon: 63, radius: 1_000, depth: 220 }, { lat: 24, lon: 112, radius: 1_000, depth: 230 },
      { lat: -27.5, lon: 206, radius: 900, depth: 230 }, { lat: -1, lon: 228, radius: 850, depth: 220 },
      { lat: 52.5, lon: 40, radius: 750, depth: 190 }, { lat: 60, lon: 10, radius: 750, depth: 190 },
    ],
    grooves: { sets: 7, each: 5 },
    // The blue unit on Stickney's north-eastern rim.
    pale: { lat: 14, lon: 334, radius: 4_800 },
    colours: { dust: [0.079, 0.068, 0.059], pale: [0.1, 0.095, 0.092] },
  },
};

export const DEIMOS: Body = {
  name: "Deimos",
  seed: 12,
  radius: 6_200,
  axes: [8_040, 5_890, 5_110],
  mass: 1.4413e15,
  day: 109_080,
  tilt: 0,
  minHeight: -2_600,
  maxHeight: 2_500,
  airHeight: 0,
  sea: false,
  moonlet: {
    uneven: 420,
    dust: 0.8,
    craters: [
      // The hollow at the south, then Voltaire and Swift.
      { lat: -72, lon: 200, radius: 4_600, depth: 850 },
      { lat: 22, lon: 356.5, radius: 950, depth: 130 }, { lat: 12.5, lon: 1.8, radius: 500, depth: 90 },
    ],
    grooves: { sets: 0, each: 0 },
    pale: { lat: -30, lon: 330, radius: 3_400 },
    colours: { dust: [0.083, 0.071, 0.061], pale: [0.105, 0.091, 0.079] },
  },
};
