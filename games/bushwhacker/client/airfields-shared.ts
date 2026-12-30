/** What the game and the script that makes its world both know about airfields. */
import type { Vec3 } from "../../../src/contracts.ts";

export interface Airfield {
  readonly name: string;
  /** The biome it lies in, or "snow" for the lasting snow fields. */
  readonly biome: string;
  /** "ice" is a strip on a frozen lake. */
  readonly surface: "asphalt" | "gravel" | "dirt" | "water" | "snow" | "ice";
  /** The middle of the runway or water lane, degrees. */
  readonly lat: number;
  readonly lon: number;
  /** Degrees clockwise from north of the direction of takeoff. */
  readonly heading: number;
  readonly length: number;
  readonly width: number;
}

/** Metres of runway from which the jet and the transports can fly. */
export const LONG = 2000;

/** The name of the game's world, by which it knows whether the stored world is its own. */
export const WORLD_NAME = "Bush Planes airfields 3";

/** The unit direction `metres` along the runway from its middle and `side` metres to the right. */
export function along(radius: number, { lat, lon, heading }: Airfield, metres: number, side = 0): Vec3 {
  const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180, h = (heading * Math.PI) / 180;
  const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
  const east = [-Math.sin(lo), Math.cos(lo), 0];
  const north = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
  const e = (metres * Math.sin(h) + side * Math.cos(h)) / radius;
  const n = (metres * Math.cos(h) - side * Math.sin(h)) / radius;
  const p = up.map((u, i) => u + east[i] * e + north[i] * n);
  const length = Math.hypot(...p);
  return [p[0] / length, p[1] / length, p[2] / length];
}
