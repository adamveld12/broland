/**
 * Between the keys and the kit's stick. The kit flies a plane as it would be, and
 * keys are all or nothing: this softens them, holds the plane straight while it
 * rolls, lets the brakes go before they tip it over, and flies the gentle descent.
 * With `assist` off the keys move the stick, the pedals and the brakes as they are.
 */
import type { Controls, PlaneState } from "./flight.ts";

/** What the keys ask for, each -1 to 1. */
export interface Keys { roll: number; pitch: number; yaw: number; throttle: number; brake: boolean }

/** What stays as it was last set. */
export interface Settings { flaps: number; trim: number; ignition: boolean; assist: boolean }

const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));

/** Flaps of the descent, of 1. */
const FLAPS = 0.5;

/** Airspeed a third above the stall with those flaps, m/s. */
function approach({ p, mass }: PlaneState): number {
  const { cl0, slope, stallDeg } = p.physics;
  const lift = cl0 + slope * ((stallDeg * Math.PI) / 180) + 0.65 * FLAPS;
  return 1.33 * Math.sqrt((2 * mass * 9.81) / (1.2 * p.area * lift));
}

const level = ({ roll, rates }: PlaneState): number => clamp(-4 * roll - 1.5 * rates[0], -1, 1);

/** Metres under the gear below which the plane is held straight and level, so that a hop does not turn it. */
const LOW = 3;

export class Pilot {
  /** The heading kept near the ground; null higher up. */
  private heading: number | null = null;

  /**
   * `height` is metres under the gear and `slope` how steeply the ground rises ahead, radians. `descending` flies down by
   * itself, except for `keys` that are held.
   */
  fly(state: PlaneState, keys: Keys, set: Settings, height: number, slope: number, down: boolean, descending: boolean): Controls {
    const { assist, ...kept } = set;
    if (!assist && !descending) {
      this.heading = null;
      return { ...kept, ...keys };
    }
    // The arrows steer on the ground, less at speed, where a sharp turn would tip the plane.
    const turn = keys.yaw || (down ? keys.roll : 0);
    const controls: Controls = { ...kept, roll: keys.roll, pitch: 0.5 * keys.pitch, yaw: turn * (state.v > 10 ? 0.4 : 1), throttle: keys.throttle, brake: false };
    if (keys.pitch > 0 && !down) {
      // Held back for good, the stick would stall the plane: ease it off before.
      const spare = 0.75 * ((state.p.physics.stallDeg * Math.PI) / 180) - state.alpha;
      controls.pitch = clamp(4 * spare - 0.8 * state.rates[1], -0.2, 0.5);
    }
    if (down || height < LOW) {
      if (turn || this.heading === null) this.heading = state.yaw;
      else {
        const off = this.heading - state.yaw;
        controls.yaw = clamp(3 * Math.atan2(Math.sin(off), Math.cos(off)) - 1.5 * state.rates[2], -1, 1);
      }
      // The wings can bank only as far as they are off the ground.
      const share = down || !keys.roll ? 0 : height / LOW;
      controls.roll = share * keys.roll + (1 - share) * level(state);
    } else this.heading = null;
    if (down) {
      // Parked with the engine idle, so that it does not roll down a slope.
      const parked = state.power === 0 && keys.throttle <= 0 && Math.hypot(...state.velocity) < 1.5;
      // With the tail up, brakes would put the plane on its nose.
      const tail = state.pitch - slope;
      controls.brake = (keys.brake || descending || parked) && tail > 0.03;
      // Kept down by the elevator, then the tail held on the ground.
      if (descending) Object.assign(controls, { throttle: -1, flaps: 0, trim: 0, pitch: state.v > 13 && tail > 0 ? -0.12 : 0.35 });
      return controls;
    }
    if (!descending) return controls;
    // Rounds out over the last metres. Higher up, sinks faster if that is what keeps the airspeed, as without the engine.
    const slow = clamp(approach(state) - state.v, 0, 6) * clamp((height - 5) / 10, 0, 1);
    const sink = clamp(0.5 + 0.14 * (height - 1.5), 0.5, 2.5) + slow;
    const climb = clamp((-sink - state.vz) / Math.max(state.v, 15), -0.15, 0.15);
    return {
      ...controls,
      roll: keys.roll && height > LOW ? 0.5 * keys.roll : level(state),
      pitch: clamp(4 * climb - 0.6 * state.rates[1] + 0.12, -0.5, 0.6),
      trim: 0,
      throttle: height < 2 ? -1 : clamp((approach(state) - state.v) * 0.4, -1, 1),
      flaps: Math.max(set.flaps, FLAPS),
    };
  }
}
