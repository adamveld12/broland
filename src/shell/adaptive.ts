const MAX_STEP = 10;
/** Frames per decision. */
const WINDOW = 30;
/** Slowest frames ignored in each window, so hitches do not change the resolution. */
const OUTLIERS = 3;
/** Frames skipped after a change: GPU timings arrive a few frames late. */
const SETTLE = 8;
/** Good windows needed before stepping up. */
const PATIENCE = 4;
/** Longest wait, in windows, between blind attempts to step up. */
const MAX_PROBE_PATIENCE = 96;

export class AdaptiveResolution {
  /** Least share it goes down to. */
  lowest = 0.5;
  private readonly targetMs: number;
  private readonly samples = new Float64Array(WINDOW);
  private count = 0;
  private skip = SETTLE;
  private step = MAX_STEP;
  private good = 0;
  private probePatience = PATIENCE;
  /** Windows left in which a slowdown counts against the last step up. */
  private trial = 0;

  constructor(options: { targetMs?: number } = {}) {
    this.targetMs = options.targetMs ?? 16.6;
  }

  /**
   * GPU time is preferred because vsync hides headroom in the frame interval. Without it,
   * stepping up is trial and error, tried less often each time it fails.
   */
  update(frameMs: number, gpuMs: number | null): number {
    if (this.skip > 0) {
      this.skip--;
      return this.step / MAX_STEP;
    }
    this.samples[this.count++] = gpuMs ?? frameMs;
    if (this.count < WINDOW) return this.step / MAX_STEP;
    this.count = 0;

    this.samples.sort();
    let load = 0;
    for (let i = 0; i < WINDOW - OUTLIERS; i++) load += this.samples[i];
    load /= WINDOW - OUTLIERS;

    if (gpuMs === null) this.stepByInterval(load);
    else this.stepByGpuTime(load);
    return this.step / MAX_STEP;
  }

  private stepByGpuTime(load: number): void {
    if (load > this.targetMs) {
      // Cost is taken as proportional to pixel count.
      const fit = Math.floor(this.step * Math.sqrt(this.targetMs / load));
      this.change(Math.min(this.step - 1, fit));
    } else if (load * ((this.step + 1) / this.step) ** 2 < 0.9 * this.targetMs) {
      if (++this.good >= PATIENCE) this.change(this.step + 1);
    } else {
      this.good = 0;
    }
  }

  private stepByInterval(load: number): void {
    if (load > 1.1 * this.targetMs) {
      if (this.trial > 0) this.probePatience = Math.min(2 * this.probePatience, MAX_PROBE_PATIENCE);
      this.trial = 0;
      this.change(this.step - 1);
      return;
    }
    if (this.trial > 0 && --this.trial === 0) this.probePatience = PATIENCE;
    if (load > 1.05 * this.targetMs) this.good = 0;
    else if (++this.good >= this.probePatience && this.step < MAX_STEP) {
      this.trial = 2;
      this.change(this.step + 1);
    }
  }

  private change(step: number): void {
    const next = Math.max(Math.ceil(this.lowest * MAX_STEP), Math.min(MAX_STEP, step));
    this.good = 0;
    if (next === this.step) return;
    this.step = next;
    this.skip = SETTLE;
  }
}
