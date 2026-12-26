/** What is the boat's own: its model and moving parts, and where the cameras sit aboard. */
import { loadGlb, type Model, type Part } from "../shared/model.ts";

/** What motion.js, loaded before this script, offers; see assets/INTEGRATION.md. */
export interface Motion {
  engineRpm: number; propRpm: number; propAngle: number; rudder: number; wheel: number;
  main: number; genoa: number; yaw: number; rotor: number; rpm: number; watts: number; wh: number;
}
declare const BorealMotion: {
  matrix(name: string, pivot: readonly number[], motion: Motion): number[];
  shown(name: string, controls: object, cut: boolean): boolean;
};

/** The readings each moving node's matrix is made from; the other nodes stay where the GLB has them. */
const MOVES: Partial<Record<string, readonly (keyof Motion)[]>> = {
  Propeller: ["propAngle"], Rudder: ["rudder"], WheelPort: ["wheel"], WheelStarboard: ["wheel"],
  Boom: ["main"], Mainsail: ["main"], MainSheet: ["main"], Genoa: ["genoa"], GenoaSheet: ["genoa"],
  TurbineYaw: ["yaw"], TurbineRotor: ["yaw", "rotor"],
};

/** The helmsman's eye in the model's axes, x forward, y up, z starboard: behind the starboard wheel. */
export const HELM = [-6.9, 2.9, 1.2];

/**
 * Close cameras carried by the boat. Each looks at a point of the model from
 * `distance` m away: `from` degrees round from the bow towards starboard,
 * `above` degrees up. `cut` takes the deck off.
 */
export const CLOSE: Partial<Record<string, { at: number[]; from: number; above: number; distance: number; cut?: boolean }>> = {
  Wheels: { at: [-5, 1.6, 0], from: 180, above: 22, distance: 4.2 },
  Propeller: { at: [-5, -0.6, 0], from: 123, above: -3, distance: 2.8 },
  Turbine: { at: [-6.75, 4.7, -1.59], from: 235, above: 8, distance: 3.2 },
  Interior: { at: [-0.5, 0.3, 0], from: 140, above: 52, distance: 13, cut: true },
};

/** The hull as the sea knows it, metres. */
export const HULL = { length: 14.4, beam: 4.4, draught: 2.5 };

/** The kit's boat as a model that can be posed; `paint` is shared/model.ts's. */
export async function loadBoat(paint: (parts: Part[]) => Model) {
  const parts = await loadGlb("Boreal-47-2.glb");
  const model = paint(parts);
  // Every view of the game travels with the boat.
  model.ridesCamera = true;
  const matrix = new Float32Array(16);
  /** The wind turbine's rotor, as it is turned now, and how far a disc has taken over from its blades. */
  const turbine = { part: parts.find((part) => part.name === "TurbineRotor")!, node: new Float32Array(16), spin: 0 };
  // `was` holds the readings of the matrix in place.
  const moving = parts.flatMap(({ name, pivot }) => {
    const by = MOVES[name];
    return by ? [{ name, pivot: pivot!, by, was: [] as number[] }] : [];
  });
  return Object.assign(model, {
    turbine,
    /** Puts every part where the driver's `motion` and `controls` have it. */
    pose(motion: Motion, controls: object, cut: boolean): void {
      for (const part of moving) {
        if (part.by.every((key, i) => motion[key] === part.was[i])) continue;
        part.by.forEach((key, i) => (part.was[i] = motion[key]));
        matrix.set(BorealMotion.matrix(part.name, part.pivot, motion));
        model.move(part.name, matrix);
        if (part.name === "TurbineRotor") turbine.node.set(matrix);
      }
      for (const { name } of parts) {
        if (BorealMotion.shown(name, controls, cut)) model.hidden.delete(name);
        else model.hidden.add(name);
      }
      turbine.spin = Math.min(1, Math.max(0, (motion.rpm - 90) / 120));
      if (turbine.spin > 0.5) model.hidden.add("TurbineRotor");
    },
  });
}
