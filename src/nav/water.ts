/** What navigation knows about the waves: one delayed height at the camera, filtered. */

/** A swimmer's eye floats this far above the waves and is never let closer than MIN_FREEBOARD. */
const FREEBOARD = 0.5;
const MIN_FREEBOARD = 0.25;
/** How far ahead the height is extrapolated, to make up for its age. */
const LEAD = 0.1;
const RATE_TIME = 0.05;
/** A faster change is a jump between places or a first reading, not a wave. */
const MAX_RATE = 4;
const STIFFNESS = 12;
/** Long enough that waves barely move the surface used for speed limits and altitude. */
const MEAN_TIME = 8;

export class Water {
  /** The latest wave height, above sea level. */
  level = 0;
  private previous = 0;
  private rate = 0;
  private eyeRate = 0;
  /** No wave is higher than this. */
  max = 0;
  /** Smoothed surface, metres above sea level. */
  mean = 0;
  /** Lowest height above sea level for a floating eye. */
  eye = FREEBOARD;

  step(dt: number): void {
    if (dt <= 0) return;
    const raw = Math.max(-MAX_RATE, Math.min(MAX_RATE, (this.level - this.previous) / dt));
    this.previous = this.level;
    this.rate += (raw - this.rate) * (1 - Math.exp(-dt / RATE_TIME));
    this.mean += (this.level - this.mean) * (1 - Math.exp(-dt / MEAN_TIME));

    // Critically damped towards the moving surface, integrated implicitly so long frames stay stable.
    const goal = this.level + this.rate * LEAD + FREEBOARD;
    const damping = 2 * STIFFNESS;
    const spring = STIFFNESS * STIFFNESS;
    this.eyeRate =
      (this.eyeRate + dt * (spring * (goal - this.eye) + damping * this.rate)) / (1 + dt * damping + dt * dt * spring);
    this.eye += this.eyeRate * dt;
    const floor = this.level + Math.max(0, this.rate) * LEAD + MIN_FREEBOARD;
    if (this.eye < floor) {
      this.eye = floor;
      this.eyeRate = Math.max(this.eyeRate, this.rate);
    }
  }
}
