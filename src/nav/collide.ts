/** Swept collision against the terrain (or water) and the sun. */
import { DECK_STEP, PLANET, SUN, type HeightField, type Vec3 } from "../contracts";
import { addScaled, copy, dot, length, normalize, scale, sub, type MVec3 } from "./math";

export const CLEARANCE = 1;
const SUN_LIMIT = SUN.radius + 1000;
const SHELL = PLANET.radius + PLANET.maxHeight + CLEARANCE;
const MAX_SLIDE = 50;
const EPSILON = 1e-6;

const unit: MVec3 = [0, 0, 0];
const start: MVec3 = [0, 0, 0];
const delta: MVec3 = [0, 0, 0];
const probe: MVec3 = [0, 0, 0];
const rest: MVec3 = [0, 0, 0];
const up: MVec3 = [0, 0, 0];

/**
 * Distance from the planet centre to what is below `p` (surface frame): the
 * terrain, the water (`sea` is its height), or a bridge deck that `p` is at or
 * above, within DECK_STEP.
 */
export function groundRadius(field: HeightField, p: Vec3, sea = 0): number {
  normalize(p, unit);
  const deck = field.deckAt?.(unit) ?? -Infinity;
  if (length(p) - PLANET.radius >= deck - DECK_STEP && deck > -Infinity) return PLANET.radius + deck;
  return PLANET.radius + Math.max(field.heightAt(unit), sea, field.waterAt?.(unit) ?? sea);
}

function clearance(field: HeightField, p: Vec3, sea: number): number {
  return length(p) - groundRadius(field, p, sea) - CLEARANCE;
}

function lift(field: HeightField, p: MVec3, sea: number): void {
  const min = groundRadius(field, p, sea) + CLEARANCE;
  const r = length(p);
  if (r < min) scale(p, min / r, p);
}

/**
 * Moves from `from` towards `to` (surface frame). Writes the reachable position
 * into `out` and returns true when the ground was in the way.
 */
export function sweepPlanet(field: HeightField, from: Vec3, to: Vec3, out: MVec3, sea = 0): boolean {
  copy(from, start);
  let hit = clearance(field, start, sea) < -EPSILON;
  if (hit) lift(field, start, sea);
  sub(to, start, delta);
  const len = length(delta);
  const b = dot(start, delta);
  const c = dot(start, start) - SHELL * SHELL;
  let s = 0;
  if (c > 0) {
    const disc = b * b - len * len * c;
    s = b < 0 && disc >= 0 ? (-b - Math.sqrt(disc)) / (len * len) : 2;
  }
  if (len === 0 || s > 1) {
    copy(to, out);
    return hit;
  }

  let gap = clearance(field, addScaled(start, delta, s, probe), sea);
  let blocked = false;
  for (let i = 0; s < 1; i++) {
    let next = Math.min(1, s + Math.max(gap * 0.5, 0.5) / len);
    const nextGap = clearance(field, addScaled(start, delta, next, probe), sea);
    if (nextGap < -EPSILON) {
      for (let j = 0; j < 40; j++) {
        const mid = (s + next) / 2;
        if (clearance(field, addScaled(start, delta, mid, probe), sea) < -EPSILON) next = mid;
        else s = mid;
      }
      blocked = true;
      break;
    }
    s = next;
    gap = nextGap;
    if (length(probe) > SHELL && dot(probe, delta) > 0) break;
    // Out of steps: stop short rather than skip unchecked ground.
    if (i === 1000 && s < 1) {
      blocked = true;
      break;
    }
  }
  if (!blocked) {
    copy(to, out);
    return hit;
  }

  addScaled(start, delta, s, out);
  sub(to, out, rest);
  normalize(out, up);
  addScaled(rest, up, -dot(rest, up), rest);
  const slide = length(rest);
  addScaled(out, rest, slide > MAX_SLIDE ? MAX_SLIDE / slide : 1, out);
  lift(field, out, sea);
  return true;
}

/** Same for the sun, in the system frame. */
export function sweepSun(from: Vec3, to: Vec3, out: MVec3): boolean {
  sub(to, from, delta);
  const a = dot(delta, delta);
  const b = dot(from, delta);
  const c = dot(from, from) - SUN_LIMIT * SUN_LIMIT;
  const disc = b * b - a * c;
  if (c > 0 && b < 0 && disc >= 0) {
    const s = (-b - Math.sqrt(disc)) / a;
    if (s <= 1) {
      addScaled(from, delta, s, out);
      scale(out, SUN_LIMIT / length(out), out);
      return true;
    }
  }
  copy(to, out);
  const r = length(out);
  if (r >= SUN_LIMIT) return false;
  scale(out, SUN_LIMIT / r, out);
  return true;
}
