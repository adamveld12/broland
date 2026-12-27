/** Swept collision against the terrain (or water), the sun and other bodies. */
import type { Body } from "../bodies/body.ts";
import { upAt } from "../bodies/shape.ts";
import { DECK_STEP, type HeightField, type Vec3 } from "../contracts";
import { addScaled, copy, dot, length, normalize, scale, sub, type MVec3 } from "./math";

export const CLEARANCE = 1;
const MAX_SLIDE = 50;
const EPSILON = 1e-6;

const unit: MVec3 = [0, 0, 0];
const start: MVec3 = [0, 0, 0];
const delta: MVec3 = [0, 0, 0];
const probe: MVec3 = [0, 0, 0];
const rest: MVec3 = [0, 0, 0];
const up: MVec3 = [0, 0, 0];

/**
 * Distance from the centre of a body of `radius` to what is below `p` (surface frame): the
 * terrain, the water (`sea` is its height, -Infinity without any), or a bridge deck that `p` is at or
 * above, within DECK_STEP.
 */
export function groundRadius(radius: number, field: HeightField, p: Vec3, sea: number): number {
  normalize(p, unit);
  const deck = field.deckAt?.(unit) ?? -Infinity;
  if (length(p) - radius >= deck - DECK_STEP && deck > -Infinity) return radius + deck;
  return radius + Math.max(field.heightAt(unit), sea, field.waterAt?.(unit) ?? sea);
}

function clearance(radius: number, field: HeightField, p: Vec3, sea: number): number {
  return length(p) - groundRadius(radius, field, p, sea) - CLEARANCE;
}

function lift(radius: number, field: HeightField, p: MVec3, sea: number): void {
  const min = groundRadius(radius, field, p, sea) + CLEARANCE;
  const r = length(p);
  if (r < min) scale(p, min / r, p);
}

/**
 * Moves from `from` towards `to` (surface frame). Writes the reachable position
 * into `out` and returns true when the ground was in the way.
 */
export function sweepPlanet(body: Body, field: HeightField, from: Vec3, to: Vec3, out: MVec3, sea: number): boolean {
  const { radius, maxHeight } = body;
  const shell = radius + maxHeight + CLEARANCE;
  copy(from, start);
  let hit = clearance(radius, field, start, sea) < -EPSILON;
  if (hit) lift(radius, field, start, sea);
  sub(to, start, delta);
  const len = length(delta);
  const b = dot(start, delta);
  const c = dot(start, start) - shell * shell;
  let s = 0;
  if (c > 0) {
    const disc = b * b - len * len * c;
    s = b < 0 && disc >= 0 ? (-b - Math.sqrt(disc)) / (len * len) : 2;
  }
  if (len === 0 || s > 1) {
    copy(to, out);
    return hit;
  }

  let gap = clearance(radius, field, addScaled(start, delta, s, probe), sea);
  let blocked = false;
  for (let i = 0; s < 1; i++) {
    let next = Math.min(1, s + Math.max(gap * 0.5, 0.5) / len);
    const nextGap = clearance(radius, field, addScaled(start, delta, next, probe), sea);
    if (nextGap < -EPSILON) {
      for (let j = 0; j < 40; j++) {
        const mid = (s + next) / 2;
        if (clearance(radius, field, addScaled(start, delta, mid, probe), sea) < -EPSILON) next = mid;
        else s = mid;
      }
      blocked = true;
      break;
    }
    s = next;
    gap = nextGap;
    if (length(probe) > shell && dot(probe, delta) > 0) break;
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
  upAt(body, out, up);
  addScaled(rest, up, -dot(rest, up), rest);
  const slide = length(rest);
  addScaled(out, rest, slide > MAX_SLIDE ? MAX_SLIDE / slide : 1, out);
  lift(radius, field, out, sea);
  return true;
}

/** Same for a ball of radius `limit`, from its centre. */
export function sweepBall(limit: number, from: Vec3, to: Vec3, out: MVec3): boolean {
  sub(to, from, delta);
  const a = dot(delta, delta);
  const b = dot(from, delta);
  const c = dot(from, from) - limit * limit;
  const disc = b * b - a * c;
  if (c > 0 && b < 0 && disc >= 0) {
    const s = (-b - Math.sqrt(disc)) / a;
    if (s <= 1) {
      addScaled(from, delta, s, out);
      scale(out, limit / length(out), out);
      return true;
    }
  }
  copy(to, out);
  const r = length(out);
  if (r >= limit) return false;
  scale(out, limit / r, out);
  return true;
}
