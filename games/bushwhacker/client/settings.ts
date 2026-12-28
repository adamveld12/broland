/** The settings over a flight, and the gear beside the engine's card that opens them. */
import type { Broland } from "../../../examples/shared/broland.ts";
import { button, card, element } from "../../../src/shell/dom.ts";

/** Milliseconds between looks at the engine's settings while they show. */
const AGAIN = 500;

const COG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M10.3 3h3.4l.5 2.4 1.7.7 2.1-1.3 2.4 2.4-1.3 2.1.7 1.7 2.2.5v3.4l-2.2.5-.7 1.7 1.3 2.1-2.4 2.4-2.1-1.3-1.7.7-.5 2.2h-3.4l-.5-2.2-1.7-.7-2.1 1.3L3.6 17.3l1.3-2.1-.7-1.7L2 13v-3l2.2-.5.7-1.7-1.3-2.1L6 3.3l2.1 1.3 1.7-.7z" transform="translate(0 .2)"/></svg>';

/** `opened` is called when the settings open: the player's plane is to stand still. */
export function settingsPanel(ui: HTMLElement, broland: Broland, opened: () => void) {
  const corner = element(ui, "section", "h-card gear");
  const gear = button(corner, "", () => show(root.hidden !== false), "");
  gear.innerHTML = COG;
  gear.setAttribute("aria-label", "Settings");
  gear.title = "Settings";

  const root = element(ui, "div", "settings");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Settings");
  root.hidden = true;
  const { root: panel, body } = card(root, "", "Settings");
  button(panel.querySelector("header")!, "Close", () => show(false));

  const engine = broland.settings(body);
  let timer = 0;

  function show(open: boolean): void {
    if (open === !root.hidden) return;
    root.hidden = !open;
    clearInterval(timer);
    if (!open) return;
    opened();
    engine.refresh();
    timer = window.setInterval(() => engine.refresh(), AGAIN);
  }

  return {
    get open(): boolean {
      return !root.hidden;
    },
    close: (): void => show(false),
  };
}
