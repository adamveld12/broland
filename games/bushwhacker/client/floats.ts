/** The floats in the water: a wake behind each, the water kept out of them, and splashes. */
import type { Vec3 } from "../../../src/contracts.ts";
import type { Simulators } from "../../../src/sim/index.ts";
import type { Pose } from "./flight.ts";

/** Metres of a float below the water at rest, and across. */
const DRAUGHT = 0.4, BEAM = 0.75;
/** Slowest fall onto the water that splashes, m/s, and seconds until the next splash. */
const FALL = 0.8, AGAIN = 0.4;

export class Floats {
  private hulls: { hull: ReturnType<Simulators["hull"]>; points: number[]; wet: boolean; waited: number }[] = [];

  constructor(private readonly sim: Simulators) {}

  /** Call every step. A plane without floats has none in the water. */
  follow({ position, forward, right, up, state, samples, step }: Pose): void {
    const { points } = state.p;
    if (!this.hulls.length) {
      for (const side of [-1, 1]) {
        const under = points.flatMap(({ role, fru }, i) => (role === "float" && Math.sign(fru[1]) === side ? [i] : []));
        if (!under.length) return;
        const ahead = under.map((i) => points[i].fru[0]);
        const hull = this.sim.hull({ length: Math.max(...ahead) - Math.min(...ahead) + 0.8, beam: BEAM, draught: DRAUGHT, wake: 0.7 });
        this.hulls.push({ hull, points: under, wet: false, waited: 0 });
      }
    }
    const vertical = Math.hypot(...position);
    for (const float of this.hulls) {
      const mean = (of: (i: number) => number): number => float.points.reduce((sum, i) => sum + of(i), 0) / float.points.length;
      const [f, r, u] = [0, 1, 2].map((axis) => mean((i) => points[i].fru[axis]));
      const at = position.map((c, i) => c + f * forward[i] + r * right[i] + u * up[i]);
      const water = mean((i) => samples[i].water?.height ?? -Infinity);
      const low = Math.hypot(...at) - this.sim.body.radius;
      const wet = low < water + 0.05;
      float.waited += step.dt;
      if (wet) {
        // The middle of its waterline.
        const lift = 1 + (water - low) / vertical;
        const line = at.map((c) => c * lift) as unknown as Vec3;
        const fall = -state.vz + mean((i) => samples[i].water?.rise ?? 0);
        if (!float.wet && fall > FALL && float.waited > AGAIN) {
          this.sim.splash(line, { radius: 1.5, height: Math.min(1.5, 0.35 * fall) });
          float.waited = 0;
        }
        float.hull.move(line, forward, up);
      } else if (float.wet) float.hull.lift();
      float.wet = wet;
    }
  }

  close(): void {
    for (const { hull } of this.hulls) hull.close();
    this.hulls = [];
  }
}
