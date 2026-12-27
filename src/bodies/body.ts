/** What a world is, as data, and where it goes round. Lengths in metres, times in seconds, angles in radians. */

import type { AridLand } from "../planet/arid.ts";

export const GRAVITATION = 6.6743e-11;

export interface Body {
  readonly name: string;
  /** What its land, climate and weather are made from. */
  readonly seed: number;
  /** At sea level, or the mean without a sea. */
  readonly radius: number;
  /** kg. Gravity follows from it: `gravityOf`. */
  readonly mass: number;
  /** One turn about its axis, eastward. */
  readonly day: number;
  /** Of the axis from the normal of its orbit. */
  readonly tilt: number;
  /** The land stays within these heights. */
  readonly minHeight: number;
  readonly maxHeight: number;
  /** Top of the air; 0 without any. */
  readonly airHeight: number;
  readonly sea: boolean;
  /** Where the great features lie on a world with air but no sea or life. */
  readonly arid?: AridLand;
}

/** An ellipse about the parent's centre, in the system's axes: x-y is its plane, z its north. */
export interface Orbit {
  /** Half the long axis. */
  readonly axis: number;
  readonly eccentricity: number;
  readonly inclination: number;
  /** Direction in which it crosses the plane northward, from x. */
  readonly node: number;
  /** From there to the nearest point, along the orbit. */
  readonly periapsis: number;
  /** Mean anomaly at time 0. */
  readonly anomaly: number;
}

export interface Star {
  readonly name: string;
  readonly radius: number;
  readonly mass: number;
  /** K, of its surface. */
  readonly temperature: number;
}

export interface Placed {
  readonly body: Body;
  /** Name of the body it goes round; the star if left out. */
  readonly parent?: string;
  readonly orbit: Orbit;
}

export interface System {
  readonly name: string;
  readonly star: Star;
  readonly bodies: readonly Placed[];
}

/** m/s² at its surface. */
export const gravityOf = ({ mass, radius }: Body): number => (GRAVITATION * mass) / radius ** 2;

/** Height from which the air is reckoned up: the sea, or without one the lowest ground. */
export const airFloor = ({ arid, minHeight }: Body): number => (arid ? minHeight : 0);

/** For shaders: put before the code that uses them, once a module. */
export const bodyWgsl = (body: Body): string =>
  `const body_RADIUS = ${body.radius.toFixed(1)};\nconst body_GRAVITY = ${gravityOf(body).toFixed(4)};\nconst body_AIR_FLOOR = ${airFloor(body).toFixed(1)};\n`;
