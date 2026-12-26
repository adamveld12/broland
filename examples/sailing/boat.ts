/** What is the boat's own: its model, its two sails and where the helmsman sits. */
import { loadGlb, type Model, type Part } from "../shared/model.ts";

/** The helmsman's eye in the model's axes, x forward, y up, z starboard: behind the starboard wheel. */
export const HELM = [-6.9, 2.9, 1.2];

export const SAILS = { main: "Mainsail", genoa: "Genoa" } as const;

/** The kit's boat as a model; `paint` is shared/model.ts's. */
export async function loadBoat(paint: (parts: Part[]) => Model): Promise<Model> {
  return paint(await loadGlb("Boreal-47-2.glb"));
}
