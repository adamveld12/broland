/** The weathers a solo flight may choose. The first is the world's own, which is also what all who join have. */
import type { Sky } from "../../../src/world/index.ts";

export const SKIES: readonly { readonly name: string; readonly sky: Sky | null }[] = [
  { name: "Fair (as always)", sky: null },
  // Ten in the morning, as the world starts: 6 m/s along Alder Field, scattered cloud.
  { name: "Windy", sky: { time: -10582, weather: { seed: 487, humidity: -0.2, temperature: 0, stability: 0.3, wind: 1 } } },
  // Ten in the morning: 13 m/s over open ground, overcast, an hour in, when it rains at the first airfields.
  { name: "Stormy", sky: { time: -10582, weather: { seed: 2517, humidity: 0.9, temperature: 0, stability: -0.7, wind: 1 }, weatherTime: 3600 } },
  // Eleven at night at Alder Field: a full moon, clear and calm.
  { name: "Night", sky: { time: 36320, weather: { seed: 2839, humidity: -0.8, temperature: 0, stability: 0.3, wind: 1.2 } } },
];
