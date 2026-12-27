/** Moves what moves on a plane: the kit says how each part stands, this puts it there. */
import type { Model } from "../shared/model.ts";
import { rigInputs, type PlaneState } from "./flight.ts";
import { createAirframe } from "./assets/airframe.mjs";

export interface Lamps { nav: boolean; strobe: boolean; taxi: boolean; landing: boolean }

const WHITE = [1, 0.94, 0.8], COLOURS: Record<string, number[]> = { NavL: [1, 0.01, 0.02], NavR: [0.01, 1, 0.13] };

/** Returns what moves the parts of `model` to the state's controls, wheels and skis, and lights its lamps. */
export function rig(model: Model, { rig: parts }: PlaneState["p"]): (state: PlaneState, lamps: Lamps, dt: number) => void {
  const airframe = createAirframe({ rig: parts });
  const matrix = new Float32Array(16);
  matrix[15] = 1;
  return (state, lamps, dt) => {
    const pose = airframe.step({ ...rigInputs(state), ...lamps }, dt);
    for (const [name, part] of Object.entries(parts)) {
      const { x, y, z, lit } = pose[name];
      if (part.light) {
        model.glow(name, lit ? (COLOURS[name] ?? WHITE) : null);
        continue;
      }
      // About z, then x, then y, at the node's place.
      const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
      matrix.set([
        cy * cz + sy * sx * sz, cx * sz, cy * sx * sz - sy * cz, 0,
        sy * sx * cz - cy * sz, cx * cz, sy * sz + cy * sx * cz, 0,
        cx * sy, -sx, cx * cy, 0,
        ...part.pivot,
      ]);
      model.move(name, matrix);
    }
  };
}
