/** Target following: what can be followed and the route back to the start. */
import type { Body, Star } from "../bodies/body.ts";
import type { HeightField, Vec3 } from "../contracts";
import { groundRadius } from "./collide";
import { addScaled, cross, dot, length, normalize, scale, type MVec3 } from "./math";

export type Target = "sun" | "planet" | "start";

/** In radii from the centre: where forward flight towards a body comes to rest. */
const STOP = 3;
/** Where the route ends: beside the start and above it, so it stays in view. */
const STANDOFF = 12;
const HOVER = 6;
/** Height gained per metre of ground still to cover. */
const GLIDE = 0.5;
/** Ground clearance at which a route stops climbing straight up: above any terrain around. */
const CLEAR = 20_000;
/** Terrain is checked at geometrically spaced distances along the way to the start. */
const FIRST_SAMPLE = 10;
const SAMPLE_GROWTH = 1.4;
const SAMPLE_RANGE = 60_000;

const u: MVec3 = [0, 0, 0];
const s: MVec3 = [0, 0, 0];
const goal: MVec3 = [0, 0, 0];
const along: MVec3 = [0, 0, 0];
const ahead: MVec3 = [0, 0, 0];

/** Unit vector at right angles to `up`, towards `to` where that is defined. */
function tangent(to: Vec3, up: Vec3, out: MVec3): MVec3 {
  normalize(addScaled(to, up, -dot(to, up), out), out);
  if (length(out) > 0) return out;
  return normalize(cross(up, Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], out), out);
}

/**
 * Writes into `out` the unit direction to fly forward from `pos` while following
 * `target`, and returns the distance left to travel. `point` is the sun's centre
 * or the start; everything is in the surface frame. No water is higher than `sea`.
 */
export function route(body: Body, star: Star, field: HeightField, target: Target, point: Vec3, pos: Vec3, out: MVec3, sea: number): number {
  const { radius } = body;
  if (target === "start") return routeToStart(radius, field, point, pos, out, sea);
  // A line passing below this counts as running into the body.
  const obstacle = radius + body.maxHeight;
  const r = length(pos);
  normalize(pos, u);
  if (target === "planet") {
    scale(u, r < STOP * radius ? 1 : -1, out);
    return Math.abs(r - STOP * radius);
  }

  const distance = length(addScaled(point, pos, -1, out));
  scale(out, 1 / distance, out);
  const elevation = dot(out, u);
  const hidden = elevation < (r > obstacle ? -Math.sqrt(1 - (obstacle / r) ** 2) : 0);
  if (hidden) {
    // Round the limb, gaining height first so that less of the way round is needed.
    const climb = Math.max(0, Math.min(1, (1.5 * radius - r) / (0.5 * radius)));
    normalize(addScaled(tangent(out, u, along), u, climb, out), out);
  }
  const x = Math.max(0, Math.min(1, (r - groundRadius(radius, field, u, Math.min(sea, 0))) / CLEAR));
  const blend = x * x * (3 - 2 * x);
  normalize(addScaled(scale(u, 1 - blend, ahead), out, blend, out), out);
  return distance - STOP * star.radius;
}

/**
 * The way back stays outside the planet: the height kept above the terrain
 * shrinks with the ground distance, so a long way round is flown high and fast,
 * and terrain in the way is climbed over.
 */
function routeToStart(radius: number, field: HeightField, start: Vec3, pos: Vec3, out: MVec3, sea: number): number {
  const r = length(pos);
  normalize(pos, u);
  normalize(start, s);

  // Stop on the camera's side of the start, never passing over it.
  const away = Math.atan2(length(cross(u, s, goal)), dot(u, s)) * radius;
  if (away > STANDOFF) normalize(addScaled(s, tangent(u, s, goal), STANDOFF / radius, goal), goal);
  else scale(u, 1, goal);

  const angle = Math.atan2(length(cross(u, goal, along)), dot(u, goal));
  tangent(goal, u, along);
  const half = angle / 2;
  addScaled(scale(u, Math.cos(half), ahead), along, Math.sin(half), ahead);
  const ground = Math.max(groundRadius(radius, field, u, sea), groundRadius(radius, field, ahead, sea));
  const height = HOVER + Math.min(radius, half * radius * GLIDE);
  normalize(addScaled(scale(u, ground + height - r, out), along, half * r, out), out);

  const arc = angle * radius;
  const altitude = r - groundRadius(radius, field, u, sea);
  if (altitude < CLEAR) {
    // The climb angle that clears everything sampled, keeping less margin near either end.
    let required = altitude < Math.min(30, arc * 0.2) ? Math.PI / 3 : -Math.PI / 2;
    for (let d = FIRST_SAMPLE; d < Math.min(arc, SAMPLE_RANGE); d *= SAMPLE_GROWTH) {
      const a = d / radius;
      addScaled(scale(u, Math.cos(a), ahead), along, Math.sin(a), ahead);
      const height = groundRadius(radius, field, ahead, sea) + Math.min(50, 0.2 * d, 1 + 0.2 * (arc - d));
      required = Math.max(required, Math.atan2(height * Math.cos(a) - r, height * Math.sin(a)));
    }
    if (required > Math.asin(Math.max(-1, Math.min(1, dot(out, u))))) {
      addScaled(scale(u, Math.sin(required), out), along, Math.cos(required), out);
    }
  }

  return length(addScaled(scale(goal, groundRadius(radius, field, goal, Math.min(sea, 0)) + HOVER, ahead), pos, -1, ahead));
}
