/** What a world is, as data, and where it goes round. Lengths in metres, times in seconds, angles in radians. */

import type { Vec3 } from "../contracts.ts";
import type { AridLand } from "../planet/arid.ts";
import type { MoonletLand } from "../planet/moonlet.ts";

export const GRAVITATION = 6.6743e-11;

export interface Body {
  readonly name: string;
  /** What its land, climate and weather are made from. */
  readonly seed: number;
  /** At sea level, or the mean without a sea. */
  readonly radius: number;
  /** Half its length along its own x, y and z, if it is no ball. Heights are still above the ball of `radius`; level and up follow the ellipsoid: shape.ts. */
  readonly axes?: Vec3;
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
  /** The craters, grooves and dust of a small moon. */
  readonly moonlet?: MoonletLand;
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
export const airFloor = ({ arid, axes, minHeight }: Body): number => (arid || axes ? minHeight : 0);

/** `levelHeight` and `upAt` of shape.ts at the ground. `body_up` of a ball gives back what it is given. */
const shapeWgsl = ({ radius, axes }: Body): string =>
  axes
    ? `const body_ROUND = false;\nconst body_SQUARES = vec3f(${axes.map((axis) => ((radius / axis) ** 2).toFixed(7)).join(", ")});\n` +
      "fn body_up(dir: vec3f) -> vec3f { return normalize(dir * body_SQUARES); }\n" +
      "fn body_level(dir: vec3f) -> f32 { return body_RADIUS * (inverseSqrt(dot(dir * dir, body_SQUARES)) - 1.0); }\n"
    : "const body_ROUND = true;\nfn body_up(dir: vec3f) -> vec3f { return dir; }\nfn body_level(dir: vec3f) -> f32 { return 0.0; }\n";

/** For shaders: put before the code that uses them, once a module. */
export const bodyWgsl = (body: Body): string =>
  `const body_RADIUS = ${body.radius.toFixed(1)};\nconst body_GRAVITY = ${gravityOf(body).toFixed(4)};\nconst body_AIR_FLOOR = ${airFloor(body).toFixed(1)};\n${shapeWgsl(body)}`;
