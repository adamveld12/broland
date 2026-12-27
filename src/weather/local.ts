/**
 * Temperature and humidity of the air at a point, as a function of place, time and
 * the controls. Both start from the climate, and the temperature from the season
 * on top of it. It then swings over the
 * day: most in dry air under a clear sky, hardly at all over the sea, from a low
 * near sunrise to a peak three hours after noon. The dew point stays, so that the
 * same air is dry in the afternoon and damp at dawn. Cloud and rain are the
 * camera's for every point. local.wgsl has the same formulas for the GPU.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { Precipitation } from "../precipitation/index.ts";
import { seasonAt } from "./heat.ts";
import type { Weather } from "./index.ts";
import type { Climate } from "./systems.ts";

export interface AirState {
  /** C. */
  readonly temperature: number;
  /** C; at most the temperature. */
  readonly dewPoint: number;
  /** Relative, 0 to 1. */
  readonly humidity: number;
}

/** What was looked up of a place, kept by the caller while its point stays near. */
export interface Place {
  readonly at: Float64Array;
  /** performance.now() of the lookup, as the ground may be painted since. */
  time: number;
  /** Of the climate at sea level, C, and at the ground, 0 to 1. */
  temperature: number;
  moisture: number;
  /** Metres above the sea; 0 at sea. */
  ground: number;
  /** The lowest ground around. */
  low: number;
  /** Of the few kilometres around, 0 to 1. */
  land: number;
}

export const newPlace = (): Place => ({ at: new Float64Array([NaN, 0, 0]), time: 0, temperature: 0, moisture: 0, ground: 0, low: 0, land: 0 });

const LAPSE = 0.0065;
/** Metres of the tropopause, above which it gets no colder. */
const TOP = 11_000;
/** A lookup is made again past this many metres or milliseconds. */
const STEP = 200;
const AGE = 1000;
/** Metres around a point in which land counts. */
const AROUND = 2500;
/** Degrees either side of the day's mean at the equator: over the sea, and over the driest and the wettest land. */
const SWING_SEA = 0.5;
const SWING_LAND = [11, 4] as const;
/** Metres above the ground in which the swing falls to a third. */
const SWING_HEIGHT = 800;
/** Radians the warmest hour lags noon by. */
const LAG = Math.PI / 4;
/** Degrees between temperature and dew point over the sea, and at most anywhere. */
const GAP_SEA = 3.5;
const GAP_MOST = 30;
/** Metres that rising air climbs for each degree of that gap. */
const RISE = 125;
/** Gaps between which fog forms. */
const FOG = [3.5, 1] as const;

/** Pressure of saturated vapour, Pa, after Magnus. */
export const vapourPressure = (celsius: number): number => 611.2 * Math.exp((17.62 * celsius) / (243.1 + celsius));

/** Share of what falls that is snow; precip_snow_of in precipitation.wgsl. */
export const snowShare = (celsius: number): number => 1 - smoothstep(0.5, 2, celsius);

/** Horizontal part of a direction to the sun, in surface axes, turned to where it is warmest. */
export function warmest([x, y, z]: Vec3): [number, number] {
  const size = Math.hypot(x, y, z), c = Math.cos(LAG), s = Math.sin(LAG);
  return [(x * c - y * s) / size, (x * s + y * c) / size];
}

export class LocalAir {
  /** Horizontal part of the direction to the sun, turned to where it is warmest. */
  private warmest: readonly [number, number] = [0, 0];

  constructor(
    private readonly body: Body,
    private readonly climateAt: Climate,
    private readonly heightAt: (dir: Vec3) => number,
    private readonly weather: Pick<Weather, "settings" | "season">,
    private readonly precipitation: Pick<Precipitation, "here">,
  ) {}

  /** Call once a frame, before `at`, with the direction to the sun in surface axes. */
  update(sun: Vec3): void {
    this.warmest = warmest(sun);
  }

  /** How much fog lies on the ground in calm air, 0 to 1. Rain washes it out, so it does not count. */
  fog(dir: Vec3, place: Place): number {
    this.look(dir, place);
    return place.land * smoothstep(...FOG, this.surface(dir, place).gap);
  }

  /** The day's swing at the ground, and the gap between temperature and dew point there without rain. */
  private surface(dir: Vec3, { land, moisture }: Place): { swing: number; gap: number } {
    const cover = this.precipitation.here?.cover ?? 0.3;
    const [x, y] = this.warmest;
    const along = dir[0] * x + dir[1] * y;
    const size = Math.hypot(dir[0], dir[1]) * Math.hypot(x, y) + 1e-6;
    // Warms from sunrise in nine hours and cools in fifteen.
    const hour = Math.atan2(x * dir[1] - y * dir[0], along) - 0.365 * (1 - along / size);
    const dry = SWING_LAND[0] + (SWING_LAND[1] - SWING_LAND[0]) * smoothstep(0.1, 0.8, moisture);
    const swing = (SWING_SEA + (dry - SWING_SEA) * land) * (1 - 0.6 * cover) * size * Math.cos(hour);
    // More in deserts and less in wet forests.
    const inland = 10.4 - 6 * (moisture - 0.65) - 3 * (Math.min(cover, 0.6) - 0.1)
      + 6 * (1 - smoothstep(0.1, 0.5, moisture)) - 4.5 * smoothstep(0.4, 1, moisture);
    return { swing, gap: Math.max(0.3, GAP_SEA + (inland - GAP_SEA) * land - 4 * this.weather.settings.humidity + swing) };
  }

  at(dir: Vec3, altitude: number, place: Place): AirState {
    this.look(dir, place);
    const here = this.precipitation.here;
    const { ground } = place;
    const above = Math.max(0, altitude - ground);
    const { swing, gap: below } = this.surface(dir, place);
    const temperature = place.temperature + seasonAt(dir[2], place.land, this.weather.season) + this.weather.settings.temperature
      - LAPSE * Math.min(TOP, Math.max(0, altitude)) + swing * Math.exp(-above / SWING_HEIGHT);
    // It closes up to the cloud's base and opens again above it.
    const base = Math.max(300, (here?.base ?? ground + 1300) - ground);
    let gap = above < base ? below * (1 - above / base) : (above - base) / RISE;
    gap = Math.min(gap, GAP_MOST) * (1 - 0.85 * smoothstep(0, 2, here?.rate ?? 0));
    const dewPoint = temperature - gap;
    return { temperature, dewPoint, humidity: vapourPressure(dewPoint) / vapourPressure(temperature) };
  }

  private look(dir: Vec3, place: Place): void {
    const { at } = place;
    const now = performance.now();
    const moved = Math.hypot(dir[0] - at[0], dir[1] - at[1], dir[2] - at[2]) * this.body.radius;
    if (moved < STEP && now - place.time < AGE) return;
    at.set(dir);
    place.time = now;
    place.ground = Math.max(0, this.heightAt(dir));
    place.temperature = this.climateAt(dir, 0).temperature;
    place.moisture = this.climateAt(dir, place.ground).moisture;
    // The point and eight around it, so that nothing jumps at the shore.
    let land = place.ground > 0 ? 1 : 0;
    place.low = place.ground;
    const flat = Math.hypot(dir[0], dir[1]) || 1;
    const east = [-dir[1] / flat, dir[0] / flat];
    for (let i = 0; i < 8; i++) {
      const r = ((i % 2 ? 1 : 0.5) * AROUND) / this.body.radius;
      const e = r * Math.cos((i * Math.PI) / 4), n = r * Math.sin((i * Math.PI) / 4);
      const x = dir[0] + e * east[0] - n * dir[2] * east[1], y = dir[1] + e * east[1] + n * dir[2] * east[0], z = dir[2] + n * flat;
      const size = Math.hypot(x, y, z);
      const height = this.heightAt([x / size, y / size, z / size]);
      if (height > 0) land++;
      place.low = Math.max(0, Math.min(place.low, height));
    }
    place.land = land / 9;
  }
}
