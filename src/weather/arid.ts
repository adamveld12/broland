/**
 * Air temperature and wind on a world with thin air and no sea: functions of the
 * place, the height, the clock and the sun alone. The ground warms and cools the
 * air by more than anything else, so both follow the time of day.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import { noise } from "../planet/noise.ts";
import type { WindOptions } from "../wind/index.ts";
import { vapourPressure, warmest, type AirState } from "./local.ts";

export interface AridClimate {
  /** K: of the day's mean where the sun stands overhead at noon at an equinox, and the coldest it gets. */
  readonly mean: number;
  readonly frost: number;
  /** K that the day is warmer and the night colder than its mean there. */
  readonly swing: number;
  /** K a metre. */
  readonly lapse: number;
  /** Pressure of the vapour in the air, Pa. */
  readonly vapour: number;
  /** Pa at height 0, and J/(kg K). */
  readonly pressure: number;
  readonly gas: number;
}

type Out = [number, number, number];

const KELVIN = 273.15;
/** Metres above the ground in which the day's swing falls to a third. */
const SWING_HEIGHT = 1500;
/** Metres either side at which the slope of the ground is read, the slope that gives the full wind along it, m/s, and the height at which that has gone. */
const REACH = 1500;
const STEEP = 0.12;
const SLOPE_WIND = 11;
const SLOPE_HEIGHT = 2500;
/** Winds that turn over some days, m/s, and the metres and seconds they span. */
const EDDY = 8;
const EDDY_SIZE = 900_000;
const EDDY_TIME = 150_000;
/** The westerlies of the winter side, and what follows the sun round, m/s. */
const WESTERLIES = 10;
const TIDE = 4;
/** Gusts: metres and seconds, and their share of the wind, by night and by day. */
const GUST_SIZE = 350;
const GUST_TIME = 9;
const GUSTS = [0.15, 0.5] as const;
/** Metres at which the wind near the ground is given; higher it grows with the logarithm, up to a jet. */
const LOW = 10;
const ROUGHNESS = 0.03;
const JET = [8_000, 30_000] as const;

/** e-folds of vapour pressure to degrees C, after Magnus. */
const dewPointOf = (pressure: number): number => {
  const x = Math.log(pressure / 611.2);
  return (243.1 * x) / (17.62 - x);
};

export class AridWeather {
  /** To the sun, and where it is warmest. */
  private sun: Vec3 = [1, 0, 0];
  private warm: readonly [number, number] = [1, 0];

  constructor(
    private readonly body: Body,
    private readonly climate: AridClimate,
    private readonly heightAt: (dir: Vec3) => number,
    private readonly clock: { readonly time: number },
  ) {}

  /** Call once a frame with the direction to the sun in surface axes. */
  update(sun: Vec3): void {
    const size = Math.hypot(...sun);
    this.sun = [sun[0] / size, sun[1] / size, sun[2] / size];
    this.warm = warmest(sun);
  }

  /** The hour's part of the day's swing, -1 to 1. */
  private hour(dir: Vec3): number {
    return dir[0] * this.warm[0] + dir[1] * this.warm[1];
  }

  readonly air = {
    at: (dir: Vec3, altitude: number): AirState => {
      const { mean, frost, swing, lapse, vapour } = this.climate;
      // Sunlight over the whole day, and what is as warm as radiates it.
      const across = Math.hypot(dir[0], dir[1]), sunAcross = Math.hypot(this.sun[0], this.sun[1]);
      const rise = Math.acos(Math.max(-1, Math.min(1, -(dir[2] * this.sun[2]) / Math.max(across * sunAcross, 1e-9))));
      const day = rise * dir[2] * this.sun[2] + across * sunAcross * Math.sin(rise);
      const above = Math.max(0, altitude - this.heightAt(dir));
      const kelvin = mean * Math.max(day, 0) ** 0.25 - lapse * altitude + swing * this.hour(dir) * Math.exp(-above / SWING_HEIGHT);
      const temperature = Math.max(kelvin, frost) - KELVIN;
      const dewPoint = Math.min(temperature, dewPointOf(vapour));
      return { temperature, dewPoint, humidity: vapourPressure(dewPoint) / vapourPressure(temperature) };
    },
  };

  readonly wind = {
    /** In surface axes, m/s. */
    at: (dir: Vec3, altitude: number, options?: WindOptions, out: Out = [0, 0, 0]): Out => {
      const { radius, seed, tilt } = this.body;
      const time = this.clock.time - (options?.secondsAgo ?? 0);
      const [x, y, z] = dir;
      const flat = Math.hypot(x, y);
      const ex = flat > 1e-9 ? -y / flat : 0, ey = flat > 1e-9 ? x / flat : 1;
      const nx = -z * ey, ny = z * ex, nz = x * ey - y * ex;
      const hour = this.hour(dir);
      const k = radius / EDDY_SIZE, t = time / EDDY_TIME;
      let east = EDDY * noise(x * k + t, y * k, z * k, seed ^ 0x57494e44) - TIDE * hour
        + WESTERLIES * Math.max(0, (-this.sun[2] * z) / Math.sin(tilt)) * smoothstep(0.35, 0.7, Math.abs(z)) * smoothstep(1, 0.9, Math.abs(z));
      let north = EDDY * noise(x * k, y * k + t, z * k, seed ^ 0x4e4f5254);
      let above = altitude;
      if (options?.terrain !== false) {
        above -= this.heightAt(dir);
        // By day air climbs the slopes, by night it runs down them.
        const step = REACH / radius;
        const beside = (e: number, n: number): number => {
          const px = x + e * ex + n * nx, py = y + e * ey + n * ny, pz = z + n * nz, size = Math.hypot(px, py, pz);
          return this.heightAt([px / size, py / size, pz / size]);
        };
        const near = Math.exp(-Math.max(above, 0) / SLOPE_HEIGHT);
        const se = (beside(step, 0) - beside(-step, 0)) / (2 * REACH), sn = (beside(0, step) - beside(0, -step)) / (2 * REACH);
        const drive = (SLOPE_WIND * near * hour) / Math.max(STEEP, Math.hypot(se, sn));
        east += se * drive;
        north += sn * drive;
      }
      above = Math.max(above, 0.2);
      const higher = Math.max(0, Math.log(above / ROUGHNESS) / Math.log(LOW / ROUGHNESS));
      const factor = Math.min(higher, 1.8) * (1 + 1.5 * smoothstep(...JET, above)) * (1 - smoothstep(0.6, 1, altitude / this.body.airHeight));
      east *= factor;
      north *= factor;
      let up = 0;
      if (options?.gusts !== false) {
        const g = radius / GUST_SIZE, s = time / GUST_TIME;
        const size = (GUSTS[0] + (GUSTS[1] - GUSTS[0]) * Math.max(0, hour)) * (2 + Math.hypot(east, north)) * Math.exp(-above / 6000);
        const gx = x * g, gy = y * g, gz = z * g;
        east += size * noise(gx + s, gy, gz, seed ^ 1);
        north += size * noise(gx, gy + s, gz, seed ^ 2);
        up = 0.5 * size * noise(gx, gy, gz + s, seed ^ 3) * Math.min(1, above / 50);
      }
      out[0] = east * ex + north * nx + up * x;
      out[1] = east * ey + north * ny + up * y;
      out[2] = north * nz + up * z;
      return out;
    },
  };
}
