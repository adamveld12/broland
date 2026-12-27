/**
 * One body hiding the star from another, from the overlap of the two discs as
 * seen from the point lit. eclipse.wgsl is the same for shaders.
 */
import { AU, SUN, type Vec3 } from "../contracts.ts";
import { length } from "../nav/math.ts";
import type { Body } from "./body.ts";
import type { Neighbour } from "./neighbours.ts";

/** Share of the star's disc (angular radius `star`) that a disc of radius `other` covers, `apart` between their centres; all in radians. */
export function discCovered(star: number, other: number, apart: number): number {
  if (apart >= star + other) return 0;
  if (apart <= Math.abs(star - other)) return other >= star ? 1 : (other / star) ** 2;
  const a = Math.acos(Math.max(-1, Math.min(1, (apart * apart + star * star - other * other) / (2 * apart * star))));
  const b = Math.acos(Math.max(-1, Math.min(1, (apart * apart + other * other - star * star) / (2 * apart * other))));
  const lens = star * star * (a - Math.sin(2 * a) / 2) + other * other * (b - Math.sin(2 * b) / 2);
  return lens / (Math.PI * star * star);
}

/** Share of the star hidden from a point by a ball: `toStar` unit, `to` from the point to the ball's centre, m. */
export function hiddenShare(toStar: Vec3, starAngle: number, to: Vec3, radius: number): number {
  const distance = length(to);
  const along = (toStar[0] * to[0] + toStar[1] * to[1] + toStar[2] * to[2]) / distance;
  return discCovered(starAngle, Math.asin(Math.min(1, radius / distance)), Math.acos(Math.max(-1, Math.min(1, along))));
}

/** What is left of the light in the middle of a shadow: an air bends a copper glow into it. */
export const umbra = ({ airHeight }: Body): Vec3 => (airHeight > 0 ? [0.06, 0.018, 0.008] : [0, 0, 0]);

/** An air makes the shadow a little wider than the ground. */
export const shadowRadius = ({ radius, airHeight }: Body): number => (airHeight > 0 ? radius * 1.015 : radius);

/**
 * The share of sunlight, by colour, that reaches another body past the one `at`
 * from which its `centre` is measured: 1 outside its shadow, copper in the middle of Terra's. For the
 * ball as a whole; a shader can do the same for each of its points.
 */
export function eclipsedLight({ centre, toStar }: Pick<Neighbour, "centre" | "toStar">, at: Body, out: [number, number, number] = [1, 1, 1]): [number, number, number] {
  // The star is all but equally far from every body of a planet's family.
  const share = hiddenShare(toStar, Math.asin(SUN.radius / AU), [-centre[0], -centre[1], -centre[2]], shadowRadius(at));
  const left = umbra(at);
  for (let i = 0; i < 3; i++) out[i] = 1 + (left[i] - 1) * share;
  return out;
}
