/**
 * The video settings over the view, shown and hidden by the backslash key. Like
 * the debug HUD it needs nothing of the engine: a page without it says what the
 * card holds. While it shows, keys work its controls and nothing else.
 */
import { button, card, isTyping, tabKey } from "./dom.ts";

/** Milliseconds between looks at what the card shows. */
const AGAIN = 500;

export class VideoScreen {
  private readonly root: HTMLElement;
  private readonly content: { refresh(): void };
  private timer = 0;

  /** `fill` builds the card's content, and returns what brings it up to date. */
  constructor(parent: HTMLElement, fill: (body: HTMLElement) => { refresh(): void }) {
    this.root = document.createElement("div");
    this.root.className = "video-screen";
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-label", "Video settings");
    this.root.hidden = true;
    parent.append(this.root);
    const { root: panel, body } = card(this.root, "", "Video settings (\\)");
    button(panel.querySelector("header")!, "Close", () => this.show(false));
    this.content = fill(body);
    // Before a game's listeners and the engine's, which are then to hear nothing.
    window.addEventListener("keydown", (event) => this.key(event), true);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  show(open: boolean): void {
    if (open === this.open) return;
    this.root.hidden = !open;
    clearInterval(this.timer);
    if (!open) return;
    // The card is worked with the mouse.
    document.exitPointerLock?.();
    this.content.refresh();
    this.timer = window.setInterval(() => this.content.refresh(), AGAIN);
  }

  private key(event: KeyboardEvent): void {
    // The browser's own shortcuts, and text being typed elsewhere.
    if (event.ctrlKey || event.metaKey || event.altKey || (isTyping(event.target) && !this.root.contains(event.target as Node))) return;
    if (event.code === "Backslash") {
      if (!event.repeat) this.show(!this.open);
    } else if (!this.open) return;
    // H goes on, to hide the rest of the interface with it.
    else if (event.code === "KeyH") return this.show(false);
    else if (event.code === "Escape") this.show(false);
    else if ((event.target as Element).getAttribute?.("role") === "tab") tabKey(event);
    // Only stopped, not prevented: the controls still answer.
    event.stopImmediatePropagation();
  }
}
