import { button, element, onKey, press } from "./dom";

const SCALES = [1, 60, 600, 3600];

export class TimeControl {
  private index = 0;
  private paused = false;
  private readonly pause: HTMLButtonElement;
  private readonly speeds: HTMLButtonElement[];

  /** A `game` can only be paused. */
  constructor(parent: HTMLElement, game: boolean) {
    const bar = element(parent, "div", "actions time-control");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Time speed");
    this.pause = button(bar, "Pause", () => this.togglePause());
    this.pause.title = game ? "Pause" : "Pause time (P)";
    this.speeds = game ? [] : SCALES.map((scale, index) => button(bar, `${scale}×`, () => this.select(index)));
    if (!game) {
      onKey((code) => {
        if (code === "BracketLeft") this.select(this.index - 1);
        else if (code === "BracketRight") this.select(this.index + 1);
        else if (code === "KeyP") this.togglePause();
      });
    }
    this.render();
  }

  get timeScale(): number {
    return this.paused ? 0 : SCALES[this.index];
  }

  private select(index: number): void {
    this.index = Math.max(0, Math.min(SCALES.length - 1, index));
    this.paused = false;
    this.render();
  }

  private togglePause(): void {
    this.paused = !this.paused;
    this.render();
  }

  private render(): void {
    press(this.pause, this.paused);
    this.speeds.forEach((node, index) => press(node, !this.paused && index === this.index));
  }
}
