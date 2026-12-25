import { PLANET, type Vec3 } from "../contracts.ts";
import { hash, makeOctave, sample, type Octave } from "../planet/noise.ts";

/**
 * A ridged massif as a share of its peak height, at `dir` within a brush of
 * `radius` metres. The noise is fixed to the ground, so the dabs of one stroke
 * join into a range.
 */
export function mountainShape(seed: number, radius: number, finest: number): (dir: Vec3, distance: number) => number {
  const octaves: Octave[] = [];
  for (let w = radius * 0.8; w >= finest && octaves.length < 8; w /= 2) octaves.push(makeOctave(w, hash(octaves.length, seed, 0, 0x6d74)));
  const outline = makeOctave(radius * 0.7, hash(99, seed, 0, 0x6d74));
  return (dir, distance) => {
    const x = dir[0] * PLANET.radius, y = dir[1] * PLANET.radius, z = dir[2] * PLANET.radius;
    const d = (distance / radius) * (1 + 0.5 * sample(outline, x, y, z));
    // Zero at the brush's rim, whatever the outline does.
    const rim = Math.max(0, 1 - (distance / radius) ** 2);
    const mass = Math.max(0, 1 - d * d);
    if (mass <= 0 || rim <= 0) return 0;
    let ridges = 0, weight = 1, amplitude = 0.55;
    for (const octave of octaves) {
      let v = Math.max(1 - Math.abs(2 * sample(octave, x, y, z)), 0);
      v = v * v * weight;
      ridges += amplitude * v;
      weight = Math.min(1, v * 1.7);
      amplitude *= 0.5;
    }
    return mass * Math.min(1, 3 * rim) * Math.sqrt(mass) * (0.35 + 0.75 * ridges);
  };
}
