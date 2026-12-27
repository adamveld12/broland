/** The wheel moves a game's camera in and out, from a third of its distance up to `FARTHEST`. */

/** Metres: the farthest the wheel takes a camera from what it looks at. */
const FARTHEST = 4000;
const NEAREST = 1 / 3;

export class Zoom {
  private factor = 1;
  /** Metres more that a camera so zoomed keeps off the ground, or a hill behind would leave it looking at the hill. */
  lift = 0;

  /** `active`: the game has the camera. While not, the wheel keeps the engine's meaning, the flying speed. */
  listen(canvas: HTMLCanvasElement, active: () => boolean): void {
    // Ahead of the engine's wheel listener on the canvas.
    window.addEventListener("wheel", (event) => {
      if (event.target !== canvas || !active()) return;
      event.preventDefault();
      event.stopPropagation();
      this.factor *= Math.exp(event.deltaY * 0.002);
    }, { capture: true, passive: false });
  }

  reset(): void {
    this.factor = 1;
    this.lift = 0;
  }

  /** A camera `base` metres out, zoomed. */
  distance(base: number): number {
    this.factor = Math.min(FARTHEST / base, Math.max(NEAREST, this.factor));
    this.lift = 0.15 * Math.max(0, base * (this.factor - 1));
    return base * this.factor;
  }
}
