/** The mark in the world over the chosen goal, and the arrow at the screen's edge that points to it. */
import type { ViewState } from "../../../src/contracts.ts";
import { MarkLayer } from "../../../src/shell/markers.ts";
import type { Simulators } from "../../../src/sim/index.ts";
import { along, type Airfield } from "./airfields-shared.ts";

/** Metres the mark stands above the ground or water. */
const LIFT = 30;
/** Seconds between looks at the ground under it. */
const AGAIN = 1;
/** How far an edge arrow keeps from a card, half a label's width and some. */
const CLEAR = 68;

export function goalMark(sim: Simulators, ui: HTMLElement) {
  const layer = new MarkLayer(ui);
  // The game hides the engine's marks, not this.
  layer.element.classList.add("goal");
  const marker = layer.add("");
  const probe = sim.probe();
  // The cards at the bottom corners, which an arrow must not go under.
  const left = ui.querySelector<HTMLElement>(":scope > .readout")!;
  const right = ui.querySelector<HTMLElement>(":scope > .keys")!;
  let field: Airfield | null = null, height = 0, looked = 0, texts = 0;
  const position: [number, number, number] = [0, 0, 0];

  return {
    /** Call each frame. */
    draw(view: ViewState, goal: Airfield | null): void {
      const now = performance.now();
      marker.visible = goal !== null;
      if (goal) {
        if (goal !== field || now - looked > AGAIN * 1000) {
          if (goal !== field) marker.rename(goal.name);
          const up = along(sim.body.radius, goal, 0);
          const [sample] = probe.sample([up.map((c) => c * sim.body.radius) as unknown as [number, number, number]]);
          height = sim.body.radius + Math.max(sample.ground, sample.water?.height ?? -Infinity) + LIFT;
          for (let i = 0; i < 3; i++) position[i] = up[i] * height;
          field = goal;
          looked = now;
        }
        const s = view.surfacePos;
        layer.place(marker, view.orientation, view.fovY, position[0] - s[0], position[1] - s[1], position[2] - s[2]);
        const { point } = marker;
        if (!point.onScreen) {
          if (point.y > left.offsetTop - CLEAR) point.x = Math.max(point.x, left.offsetLeft + left.offsetWidth + CLEAR);
          if (point.y > right.offsetTop - CLEAR) point.x = Math.min(point.x, right.offsetLeft - CLEAR);
        }
      }
      const textDue = now - texts >= 100;
      if (textDue) texts = now;
      layer.draw(textDue);
    },
  };
}
