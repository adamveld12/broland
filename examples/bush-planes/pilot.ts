/**
 * Between the keys and the kit's stick. The kit flies a plane as it would be, and
 * keys are all or nothing: this softens them, holds the plane straight while it
 * rolls, lets the brakes go before they tip it over, and flies the gentle descent.
 * With `assist` off the keys move the stick, the pedals and the brakes as they are.
 */
import type { Controls, PlaneState } from "./flight.ts";

/** What the keys ask for, each -1 to 1. */
export interface Keys { roll: number; pitch: number; yaw: number; throttle: number; brake: boolean }

/**
 * The controls that stay as they were last set. Those that have a switch in the
 * cockpit are named as the model names them, in `extras.switch`.
 */
export interface Switches {
  nav: boolean; strobe: boolean; taxi: boolean; landing: boolean;
  /** The master switch, the engines of one side, and each of the transports' four. */
  ignition: boolean; ignitionL: boolean; ignitionR: boolean;
  ignition1: boolean; ignition2: boolean; ignition3: boolean; ignition4: boolean;
  /** The parking brake. */
  brake: boolean;
  /** 0 to 1, and -1 to 1. */
  flaps: number; trim: number; rollTrim: number; rudderTrim: number;
  /** True to have the gear down, and the skis on it. */
  gear: boolean; skisDown: boolean;
  spoilersArmed: boolean; rampOpen: boolean;
  /** The speed it holds is the one it was switched on at, m/s. */
  autoThrottle: boolean; targetMps: number;
}

export type Channel = Exclude<keyof Switches, "targetMps">;

/** As a plane is found at a start. */
export const switches = (): Switches => ({
  nav: true, strobe: true, taxi: false, landing: false,
  ignition: true, ignitionL: true, ignitionR: true, ignition1: true, ignition2: true, ignition3: true, ignition4: true,
  brake: false, flaps: 0, trim: 0, rollTrim: 0, rudderTrim: 0,
  gear: true, skisDown: false, spoilersArmed: true, rampOpen: false, autoThrottle: false, targetMps: 0,
});

const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));

/** Of the flaps and the pitch trim, a click of their switches. */
const FLAP_STEP = 0.125, TRIM_STEP = 0.05;

/** Whether the plane has what a switch works. */
export function fitted(channel: Channel, { p: { physics: { jet, transport, skiGear } } }: PlaneState): boolean {
  switch (channel) {
    case "gear": case "spoilersArmed": case "ignitionL": case "ignitionR": return !!(jet || transport);
    case "autoThrottle": return !!jet;
    case "rampOpen": case "ignition1": case "ignition2": case "ignition3": case "ignition4": return !!transport;
    case "skisDown": return !!skiGear;
    default: return true;
  }
}

/**
 * A click on the switch of `channel`; `reverse` steps flaps and trim the other way.
 * Returns why nothing happened, or "".
 */
export function flip(set: Switches, channel: Channel, reverse: boolean, state: PlaneState): string {
  if (!fitted(channel, state)) return "";
  if (channel === "flaps") {
    set.flaps = reverse ? (set.flaps <= 0 ? 1 : clamp(set.flaps - FLAP_STEP, 0, 1)) : set.flaps >= 1 ? 0 : clamp(set.flaps + FLAP_STEP, 0, 1);
  } else if (channel === "trim" || channel === "rollTrim" || channel === "rudderTrim") {
    set[channel] = clamp(set[channel] + (reverse ? -TRIM_STEP : TRIM_STEP), -1, 1);
  } else {
    // The kit would keep the command, and fold the gear up as the plane left the ground.
    if (channel === "gear" && set.gear && state.contact) return "The gear stays down on the ground.";
    set[channel] = !set[channel];
    if (channel === "autoThrottle") set.targetMps = clamp(state.v, 65, 217);
  }
  return "";
}

/** What the softening of the keys needs of the switches. */
export interface Settings { flaps: number; trim: number; ignition: boolean; assist: boolean }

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
