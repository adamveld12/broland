/** The gear beside the engine's card, which opens the engine's video settings. */
import type { Broland } from "../../../examples/shared/broland.ts";
import { button, element } from "../../../src/shell/dom.ts";

const COG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M10.3 3h3.4l.5 2.4 1.7.7 2.1-1.3 2.4 2.4-1.3 2.1.7 1.7 2.2.5v3.4l-2.2.5-.7 1.7 1.3 2.1-2.4 2.4-2.1-1.3-1.7.7-.5 2.2h-3.4l-.5-2.2-1.7-.7-2.1 1.3L3.6 17.3l1.3-2.1-.7-1.7L2 13v-3l2.2-.5.7-1.7-1.3-2.1L6 3.3l2.1 1.3 1.7-.7z" transform="translate(0 .2)"/></svg>';

export function gearButton(ui: HTMLElement, broland: Broland): void {
  const corner = element(ui, "section", "h-card gear");
  const gear = button(corner, "", () => broland.settings.show(!broland.settings.open), "");
  gear.innerHTML = COG;
  gear.setAttribute("aria-label", "Settings");
  gear.title = "Settings (\\)";
}
