import { requestTestFrame, TESTING } from "../testing.ts";

/** Decides when the next frame starts. */
const STORAGE_KEY = "save-memory";
const INTERVAL = 1000 / 60;
/** Refreshes come a little early or late, and must not cost a whole one. */
const TOLERANCE = 2;
/**
 * Frames on the GPU at most. Without a bound, a WebKit view that is off screen
 * never frees the canvas's surfaces once the GPU falls behind.
 */
const FRAMES_AHEAD = 2;

export class FramePacer {
  /**
   * At most 60 frames a second, each begun once the GPU has finished the last.
   * Some WebKit builds never free data that is uploaded while the GPU is busy,
   * until the browser ends the page.
   */
  private saving = localStorage.getItem(STORAGE_KEY) === "1";
  /** Frames submitted that the GPU has not finished. */
  private flying = 0;
  /** When the next frame is due. */
  private due = 0;
  private waiting: FrameRequestCallback | null = null;

  constructor(private readonly queue: GPUQueue) {}

  get saveMemory(): boolean {
    return this.saving;
  }

  set saveMemory(on: boolean) {
    this.saving = on;
    localStorage.setItem(STORAGE_KEY, on ? "1" : "0");
  }

  /** Call after the frame's last submit. */
  next(frame: FrameRequestCallback): void {
    this.flying++;
    void this.queue.onSubmittedWorkDone().then(() => {
      this.flying--;
      const { waiting } = this;
      if (!waiting || this.full) return;
      this.waiting = null;
      // Late already: waiting for another refresh would halve the frame rate.
      this.run(waiting, performance.now());
    });
    this.request(frame);
  }

  private get full(): boolean {
    return this.flying >= (this.saving ? 1 : FRAMES_AHEAD);
  }

  private request(frame: FrameRequestCallback): void {
    (TESTING ? requestTestFrame : requestAnimationFrame)((now) => {
      if (now < this.due - TOLERANCE && this.saving) this.request(frame);
      else if (this.full) this.waiting = frame;
      else this.run(frame, now);
    });
  }

  private run(frame: FrameRequestCallback, now: number): void {
    // Uncapped frames must not add up to a due time in the future.
    this.due = this.saving ? Math.max(this.due + INTERVAL, now) : now;
    frame(now);
  }
}
