/** The Settings tab: how the page runs, kept in this browser and not in the world. */
import type { FramePacer } from "../shell/index.ts";
import { element } from "../shell/dom.ts";
import { switchRow } from "./controls.ts";
import type { Tab } from "./types.ts";

export class SettingsTab implements Tab {
  readonly id = "settings";
  readonly title = "Settings";

  constructor(private readonly pacer: FramePacer) {}

  mount(body: HTMLElement): void {
    switchRow(body, "Save memory (60 fps)", (on) => (this.pacer.saveMemory = on)).set(this.pacer.saveMemory);
    element(
      body, "p", "studio-note",
      "Turn on if the page reloads by itself after a while, as in Tern. Frames wait for the graphics card and stop at 60 a second.",
    );
  }
}
