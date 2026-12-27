/** Keyboard, pointer-lock mouse and wheel state. */
export class Input {
  private readonly keys = new Set<string>();
  /** Mouse travel in pixels since the last `consume`. */
  mouseX = 0;
  mouseY = 0;
  /** Wheel-controlled speed multiplier. */
  multiplier = 1;
  private toggles = 0;
  private followKey = 0;
  /** Off while the editor owns the left button; the right button turns the view then. */
  pointerLook = true;
  /** While the editor owns the left button: it has this press to turn the view. */
  leftTurns = false;

  constructor(canvas: HTMLCanvasElement) {
    const locked = () => document.pointerLockElement === canvas;
    canvas.addEventListener("click", () => {
      // Browsers may refuse the lock; dragging still turns the view.
      if (this.pointerLook && !locked()) Promise.resolve(canvas.requestPointerLock()).catch(() => {});
    });
    document.addEventListener("mousemove", (e) => {
      const dragging = e.target === canvas && (e.buttons & (this.pointerLook ? 1 : this.leftTurns ? 3 : 2)) !== 0;
      if (!locked() && !dragging) return;
      this.mouseX += e.movementX;
      this.mouseY += e.movementY;
    });
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.multiplier = Math.min(4, Math.max(0.001, this.multiplier * Math.exp(-e.deltaY * 0.002)));
    }, { passive: false });
    window.addEventListener("keydown", (e) => {
      const target = e.target as { tagName?: string } | null;
      if (e.metaKey || e.ctrlKey || target?.tagName === "INPUT" || target?.tagName === "SELECT") return;
      if (e.code === "Space") {
        // It presses what the keyboard has reached; the mouse leaves no focus behind.
        if (target?.tagName === "BUTTON" || target?.tagName === "SUMMARY") return;
        e.preventDefault();
      }
      if (e.code === "KeyF" && !e.repeat) this.toggles++;
      const digit = /^(?:Digit|Numpad)([123])$/.exec(e.code);
      if (digit && !e.repeat) this.followKey = Number(digit[1]);
      // A released Space stays released while it only repeats.
      if (!(e.code === "Space" && e.repeat && !this.keys.has(e.code))) this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => {
      // macOS drops keyup events for keys released while Command is held.
      if (e.code.startsWith("Meta")) this.keys.clear();
      else this.keys.delete(e.code);
    });
    window.addEventListener("blur", () => this.keys.clear());
  }

  /** Forgets a key that is held, until it is pressed again. */
  release(code: string): void {
    this.keys.delete(code);
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }

  /** +1, -1 or 0 from a pair of opposing keys. */
  axis(positive: string, negative: string): number {
    return Number(this.keys.has(positive)) - Number(this.keys.has(negative));
  }

  get boost(): boolean {
    return this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
  }

  /** True once per odd number of F presses. */
  takeToggle(): boolean {
    const odd = this.toggles % 2 === 1;
    this.toggles = 0;
    return odd;
  }

  /** The last of keys 1 to 3 pressed since the previous call, or 0. */
  takeFollow(): number {
    const key = this.followKey;
    this.followKey = 0;
    return key;
  }

  consume(): void {
    this.mouseX = 0;
    this.mouseY = 0;
  }
}
