/** Moves what moves on a plane: the kit says how each part stands, this puts it there. */
import type { Model } from "../../../examples/shared/model.ts";
import { rigInputs, type PlaneState } from "./flight.ts";
import { createAirframe } from "./assets/airframe.mjs";

export interface Lamps { nav: boolean; strobe: boolean; taxi: boolean; landing: boolean }

export interface Rig {
  step(state: PlaneState, lamps: Lamps, dt: number): void;
  /** Where each moving part was last put, by the name of its node. */
  placed: ReadonlyMap<string, Float32Array<ArrayBuffer>>;
}

const WHITE = [1, 0.94, 0.8], COLOURS: Record<string, number[]> = { NavL: [1, 0.01, 0.02], NavR: [0.01, 1, 0.13] };
/** The linear colour of a lamp, by the name of its node. */
export const lampColour = (name: string): number[] => COLOURS[name] ?? WHITE;

/**
 * Returns what moves the parts of `model` to the state's controls, gear, wheels and
 * skis, and lights its lamps; and where each moving part was last put.
 */
export function rig(model: Model, plane: PlaneState["p"]): Rig {
  const airframe = createAirframe(plane);
  const placed = new Map<string, Float32Array<ArrayBuffer>>();
  const matrix = new Float32Array(16);
  matrix[15] = 1;
  return {
    placed,
    step(state, { nav, strobe, taxi, landing }, dt) {
      const pose = airframe.step({ ...rigInputs(state), nav, strobe, taxi, landing }, dt);
      for (const [name, part] of Object.entries(plane.rig)) {
        const { x, y, z, lit, lift = 0, visible } = pose[name];
        if (part.light) {
          model.glow(name, lit ? lampColour(name) : null);
          continue;
        }
        if (visible !== undefined) model.hidden[visible ? "delete" : "add"](name);
        // About z, then x, then y, at the node's place.
        const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
        const [px, py, pz] = part.pivot;
        matrix.set([
          cy * cz + sy * sx * sz, cx * sz, cy * sx * sz - sy * cz, 0,
          sy * sx * cz - cy * sz, cx * cz, sy * sz + cy * sx * cz, 0,
          cx * sy, -sx, cx * cy, 0,
          px, py + lift, pz,
        ]);
        let last = placed.get(name);
        if (!last) placed.set(name, (last = new Float32Array(16)));
        else if (matrix.every((value, i) => value === last![i])) continue;
        last.set(matrix);
        model.move(name, last);
      }
    },
  };
}
