/**
 * The air's pressure at sea level: belts by latitude, moved by the season, and
 * the round lows and highs of systems.ts. The wind is made from its slope, which
 * is a formula, so nothing samples its neighbours. pressure.wgsl has the same
 * arithmetic and must keep it.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { EQUINOX, type Season } from "./heat.ts";
import type { Weather } from "./index.ts";
import shader from "./pressure.wgsl" with { type: "text" };
import { STATE, SYSTEMS } from "./systems.ts";

/** hPa of calm air; everything else here is the difference from it. */
export const NORMAL = 1013;
/** kg/m3 at the sea. */
export const DENSITY = 1.2;
/** How far a centre reaches, in its radii. Its wind is strongest at 0.3 of that. */
const REACH = 2;
/** hPa, degrees of the middle and of the width of each belt; all but the first lie in both hemispheres. */
export const BELTS = [[-5, 0, 14], [8, 31, 13], [-24, 64, 15], [4, 90, 18]] as const;
/** Degrees that the belts follow the sun by at the height of summer. */
export const BELT_SHIFT = 6;
/** Numbers of one centre in `table`. */
export const CENTRE = 8;

/** What the wind needs of the pressure at a point. */
export interface Slope {
  /** Pa/m along the ground, surface axes. */
  readonly rise: [number, number, number];
  /** 1/s: how fast the planet turns the wind there, and the turning around centres; negative in the south. */
  turn: number;
  /** 0 to 1: how much of the slope is a low's or a tropical storm's. */
  storm: number;
}

export const newSlope = (): Slope => ({ rise: [0, 0, 0], turn: 0, storm: 0 });

export class Pressure {
  /**
   * CENTRE numbers of each centre: x, y, z, one over its reach in planet radii,
   * hPa in the middle, how fast the planet turns the wind there (1/s, positive),
   * the hemisphere's sign, and 1 if it counts as a storm.
   */
  readonly table = new Float64Array(SYSTEMS * CENTRE);
  /** Degrees north that the belts lie of their yearly mean. */
  shift = 0;
  private readonly states = new Float64Array(SYSTEMS * STATE);
  private drift = NaN;
  private seed = NaN;
  private warmth = NaN;
  private version = NaN;
  private season: Season = EQUINOX;

  constructor(private readonly body: Body, private readonly weather: Pick<Weather, "settings" | "season" | "systems">) {}

  /** Moves the centres to where they are once the winds have blown for `drift` seconds. */
  prepare(drift: number): void {
    const { settings: { seed, temperature }, season, systems } = this.weather;
    if (drift === this.drift && seed === this.seed && temperature === this.warmth && systems.version === this.version && season === this.season) return;
    this.drift = drift;
    this.seed = seed;
    this.warmth = temperature;
    this.version = systems.version;
    this.season = season;
    this.shift = BELT_SHIFT * season.sea;
    const { states, table } = this;
    systems.state(states, seed, drift, temperature, season);
    for (let i = 0; i < SYSTEMS; i++) {
      const from = i * STATE, at = i * CENTRE;
      const z = states[from + 2], kind = states[from + 7];
      for (let k = 0; k < 3; k++) table[at + k] = states[from + k];
      table[at + 3] = 1 / (REACH * states[from + 3]);
      table[at + 4] = states[from + 10];
      table[at + 5] = Math.abs(spinAt(this.body, z));
      table[at + 6] = Math.sign(kind);
      table[at + 7] = Math.abs(kind) < 2.5 ? 1 : 0;
    }
  }

  /** hPa over NORMAL, with the centres at `weight` of their depth. pressure_at. */
  at(dir: Vec3, weight = 1): number {
    const [x, y, z] = dir;
    const flat = Math.hypot(x, y);
    // The belts stay where they are at the poles, so that there is no kink there.
    const latitude = Math.atan2(z, flat) * DEGREES - this.shift * flat;
    let sum = belt(BELTS[0], latitude);
    for (let b = 1; b < BELTS.length; b++) sum += belt(BELTS[b], latitude) + belt(BELTS[b], -latitude);
    const { table } = this;
    for (let at = 0; at < table.length; at += CENTRE) {
      const dx = x - table[at], dy = y - table[at + 1], dz = z - table[at + 2], inverse = table[at + 3];
      const t = 1 - (dx * dx + dy * dy + dz * dz) * inverse * inverse;
      if (t > 0) sum += table[at + 4] * weight * t ** 6;
    }
    return sum;
  }

  /** The slope there, with the centres at `weight` of their depth. pressure_slope. */
  slope(dir: Vec3, weight: number, out: Slope): Slope {
    const { table, body: { radius } } = this;
    const [x, y, z] = dir;
    const flat = Math.max(Math.hypot(x, y), 1e-6);
    const latitude = Math.atan2(z, flat) * DEGREES - this.shift * flat;
    let fall = beltSlope(BELTS[0], latitude);
    for (let b = 1; b < BELTS.length; b++) fall += beltSlope(BELTS[b], latitude) - beltSlope(BELTS[b], -latitude);
    // Pa/m towards the north.
    const north = ((100 * fall * DEGREES) / radius) * (1 + (this.shift / DEGREES) * z);
    let rx = (-z * x * north) / flat, ry = (-z * y * north) / flat, rz = flat * north;
    let fast = 0, slow = 0, storm = 0;
    for (let at = 0; at < table.length; at += CENTRE) {
      const cx = table[at], cy = table[at + 1], cz = table[at + 2], inverse = table[at + 3];
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const t = 1 - (dx * dx + dy * dy + dz * dz) * inverse * inverse;
      const depth = table[at + 4] * weight;
      if (t <= 0 || depth === 0) continue;
      const t2 = t * t;
      // Pa/m for each unit of the way to the centre.
      const push = (1200 * depth * t2 * t2 * t * inverse * inverse) / radius;
      const along = cx * x + cy * y + cz * z;
      rx += push * (cx - along * x);
      ry += push * (cy - along * y);
      rz += push * (cz - along * z);
      // The wind's turning around the centre, from the balance of slope, spin and its own circling.
      const f = table[at + 5];
      const k = Math.max(-push / (DENSITY * radius), -0.25 * f * f);
      const around = (table[at + 6] * 2 * k) / Math.max(f + Math.sqrt(Math.max(f * f + 4 * k, 0)), 1e-9);
      if (k > 0) fast += around;
      else slow += around;
      storm += table[at + 7] * Math.min(1, -depth / 20) * t2 * t;
    }
    out.rise[0] = rx;
    out.rise[1] = ry;
    out.rise[2] = rz;
    // Highs change the turning by no more than half of the planet's. Lows keep
    // theirs, also across the equator, where the planet does not turn the wind.
    const spin = spinAt(this.body, z);
    const most = 0.5 * Math.abs(spin);
    out.turn = spin + Math.min(most, Math.max(-most, slow)) + fast;
    out.storm = Math.min(1, storm);
    return out;
  }
}

const DEGREES = 180 / Math.PI;

/** How fast the planet turns the wind at the sine of a latitude, 1/s. */
export const spinAt = ({ day }: Body, z: number): number => ((4 * Math.PI) / day) * z;

/** pressure.wgsl with its numbers, in front of `code`. `body`'s bodyWgsl goes before. */
export function withPressure(body: Body, code: string): string {
  const float = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));
  const values: Record<string, string> = {
    BELT_COUNT: String(BELTS.length),
    PRESSURE_BELTS: BELTS.map((b) => `vec3f(${b.map(float).join(", ")})`).join(", "),
    SYSTEMS: String(SYSTEMS),
    SPIN: float(spinAt(body, 1)),
    DENSITY: float(DENSITY),
  };
  return shader.replace(/\$\{(\w+)\}/g, (_, name: string) => values[name]) + code;
}

type Belt = (typeof BELTS)[number];

function belt([depth, middle, width]: Belt, latitude: number): number {
  const x = (latitude - middle) / width;
  return depth * Math.exp(-x * x);
}

/** hPa for each degree north. */
const beltSlope = (b: Belt, latitude: number): number => (-2 * (latitude - b[1]) * belt(b, latitude)) / (b[2] * b[2]);
