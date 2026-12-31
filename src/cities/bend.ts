/**
 * How the streets of a city bend. They are planned as a straight grid, see
 * layout.ts, and this maps the ground to that plan: smoothly, so that no block
 * tears, and turning so that streets run along the rivers, lakes, shores and
 * slopes that they come by. The plan minus the ground, in metres along the
 * city's axes, is a cubic B-spline over a square of control points.
 */
import type { Vec3 } from "../contracts.ts";
import { hash } from "../planet/noise.ts";
import type { AreaRecord, CurveRecord } from "../vector/network.ts";
import type { Town } from "./sites.ts";

export interface Bend {
  /** Control points along each side, and metres between them. Their square has the city's middle in its own. */
  readonly side: number;
  readonly spacing: number;
  /** Along x and along y for each point, rows along x, in steps of 1 / FINE metres. */
  readonly points: Int16Array;
}

/** The most control points along a side; shaders have room for as many. */
export const SIDE = 48;
export const FINE = 4;
/** Metres between control points: at least this, or the smallest towns would curl up. */
const NARROWEST = 260;
/** How much streets may be squeezed and stretched, crosswise or lengthwise. */
const TIGHTEST = 0.7;
const WIDEST = 1.45;
/** Radians from the axes that streets may turn, and what they do of their own accord on open ground. */
const TURN = 1.1;
const WANDER = 0.35;
/** Weights of water beside a point, of a slope, of open ground, and of neighbours turning alike. */
const WATER = 4;
const SLOPE = 1;
const OPEN = 0.05;
const ALIKE = 0.8;
/** Metres of a bank that streets take for straight. */
const CHORD = 450;
/** The slopes that streets begin to follow, and that they follow as they do water. */
const GENTLE = 0.04;
const STEEP = 0.14;

/** What bends the streets of a basin's cities. */
export interface Lie {
  readonly radius: number;
  /** Samples of the ground, `side` a row. */
  readonly position: readonly Vec3[];
  readonly height: Float64Array;
  readonly side: number;
  readonly rivers: Iterable<CurveRecord>;
  readonly areas: Iterable<AreaRecord>;
}

const out = { x: 0, y: 0, xx: 0, xy: 0, yx: 0, yy: 0 };

/** The plan at (x, y) metres on the ground, and its slopes: `xy` is that of x along y. Overwritten by the next call. `city_bend` in plan.wgsl is the same. */
export function planAt({ side, spacing, points }: Bend, x: number, y: number): Readonly<typeof out> {
  const u = x / spacing + (side - 1) / 2, v = y / spacing + (side - 1) / 2;
  const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j;
  out.x = out.y = out.xx = out.xy = out.yx = out.yy = 0;
  for (let b = 0; b < 4; b++) {
    const wy = weight(b, g), sy = slope(b, g), row = Math.max(0, Math.min(side - 1, j + b - 1)) * side;
    for (let a = 0; a < 4; a++) {
      const wx = weight(a, f), sx = slope(a, f), n = 2 * (row + Math.max(0, Math.min(side - 1, i + a - 1)));
      const px = points[n] / FINE, py = points[n + 1] / FINE;
      out.x += wx * wy * px;
      out.y += wx * wy * py;
      out.xx += sx * wy * px;
      out.xy += wx * sy * px;
      out.yx += sx * wy * py;
      out.yy += wx * sy * py;
    }
  }
  out.x += x;
  out.y += y;
  out.xx = 1 + out.xx / spacing;
  out.xy /= spacing;
  out.yx /= spacing;
  out.yy = 1 + out.yy / spacing;
  return out;
}

const weight = (k: number, t: number): number =>
  k === 0 ? (1 - t) ** 3 / 6 : k === 1 ? (3 * t * t * t - 6 * t * t + 4) / 6 : k === 2 ? (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6 : (t * t * t) / 6;
const slope = (k: number, t: number): number =>
  k === 0 ? -((1 - t) ** 2) / 2 : k === 1 ? (3 * t * t - 4 * t) / 2 : k === 2 ? (-3 * t * t + 2 * t + 1) / 2 : (t * t) / 2;

/** Where (x, y) of the plan lies on the ground, metres along the city's axes. A place near it that is known makes it quicker. */
export function groundAt(bend: Bend, x: number, y: number, near: readonly [number, number] = [x, y]): [number, number] {
  let [a, b] = near;
  for (let k = 0; k < 24; k++) {
    const p = planAt(bend, a, b), dx = x - p.x, dy = y - p.y;
    if (dx * dx + dy * dy < 1e-4) break;
    const area = p.xx * p.yy - p.xy * p.yx;
    let sx = (dx * p.yy - dy * p.xy) / area, sy = (dy * p.xx - dx * p.yx) / area;
    // No farther at once than the slopes hold.
    const far = Math.hypot(sx, sy) / (3 * bend.spacing);
    if (far > 1) { sx /= far; sy /= far; }
    a += sx;
    b += sy;
  }
  return [a, b];
}

/** A rectangle on the ground: its middle, the cosine and sine of its turn from the city's axes, and its sides. */
export interface Footprint {
  readonly x: number;
  readonly y: number;
  readonly cos: number;
  readonly sin: number;
  readonly width: number;
  readonly depth: number;
}

/** Where a building of the plan stands: turned with its street, and as much narrower or wider as its block. */
export function footprintOf(bend: Bend, at: { readonly x: number; readonly y: number; readonly width: number; readonly depth: number }, near: readonly [number, number]): Footprint {
  const [x, y] = groundAt(bend, at.x, at.y, near), { xx, xy, yx, yy } = planAt(bend, x, y), area = xx * yy - xy * yx;
  // Metres on the ground for one of the plan, along its width and along its depth.
  const wide = Math.hypot(yy, yx) / area, deep = Math.hypot(xy, xx) / area;
  const cos = yy / wide + xx / deep, sin = -yx / wide + xy / deep, l = Math.hypot(cos, sin);
  return { x, y, cos: cos / l, sin: sin / l, width: at.width * wide, depth: at.depth * deep };
}

/** Streets as they would be without anything to follow. */
const straight = (side: number, spacing: number): Bend => ({ side, spacing, points: new Int16Array(2 * side * side) });

/** Bends the streets of a city that goes on to `reach` metres from its middle. */
export function bendOf({ centre: c, x, y, radius, seed }: Town, reach: number, lie: Lie): Bend {
  const R = lie.radius;
  const spacing = Math.max(NARROWEST, (2 * reach) / (SIDE - 4)), side = Math.min(SIDE, Math.ceil((2 * reach) / spacing) + 4), count = side * side;
  const place = (k: number): number => (k - (side - 1) / 2) * spacing;
  const local = (px: number, py: number, pz: number): [number, number] => {
    const a = px - c[0], b = py - c[1], d = pz - c[2];
    return [(a * x[0] + b * x[1] + d * x[2]) * R, (a * y[0] + b * y[1] + d * y[2]) * R];
  };

  // What each point has to follow, as four times the angle: a street runs along either axis.
  const cos = new Float64Array(count), sin = new Float64Array(count);
  const near = 1.7 * spacing, all = place(side - 1) + near;
  /** `length` metres of something at (px, py) that goes in the direction of (dx, dy). */
  const follow = (px: number, py: number, dx: number, dy: number, length: number, much: number): void => {
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return;
    // cos and sin of twice the angle, and of four times.
    const c2 = (dx * dx - dy * dy) / l2, s2 = (2 * dx * dy) / l2, c4 = c2 * c2 - s2 * s2, s4 = 2 * c2 * s2;
    const u = px / spacing + (side - 1) / 2, v = py / spacing + (side - 1) / 2;
    for (let j = Math.max(0, Math.ceil(v - 1.7)); j <= Math.min(side - 1, v + 1.7); j++) {
      for (let i = Math.max(0, Math.ceil(u - 1.7)); i <= Math.min(side - 1, u + 1.7); i++) {
        const d2 = ((i - u) ** 2 + (j - v) ** 2) / (1.7 * 1.7);
        if (d2 >= 1) continue;
        const w = (much * length * (1 - d2) ** 2) / near;
        cos[j * side + i] += w * c4;
        sin[j * side + i] += w * s4;
      }
    }
  };
  const line = (m: Float64Array, much: number, closed: boolean): void => {
    let last = closed ? local(m[m.length - 3] / R, m[m.length - 2] / R, m[m.length - 1] / R) : null;
    for (let k = 0; k < m.length; k += 3) {
      const p = local(m[k] / R, m[k + 1] / R, m[k + 2] / R);
      if (last) {
        const dx = p[0] - last[0], dy = p[1] - last[1], length = Math.hypot(dx, dy);
        // From bend to bend: what a river does in between would undo itself.
        if (length < CHORD && k + 3 < m.length) continue;
        if (Math.abs(p[0]) < all && Math.abs(p[1]) < all) follow(p[0] - dx / 2, p[1] - dy / 2, dx, dy, length, much);
      }
      last = p;
    }
  };
  const close = (b: Float64Array): boolean => Math.hypot(b[0] - c[0] * R, b[1] - c[1] * R, b[2] - c[2] * R) < b[3] + 1.5 * all;
  for (const { curve, m, bounds } of lie.rivers) if (curve.kind === "river" && curve.width >= 6 && close(bounds)) line(m, WATER * Math.min(1, curve.width / 25), false);
  for (const { m, bounds } of lie.areas) if (close(bounds)) line(m, WATER, true);
  for (let n = 0; n < lie.position.length; n++) {
    const i = n % lie.side, j = (n - i) / lie.side, h = lie.height[n];
    if (i === 0 || j === 0 || i === lie.side - 1 || j === lie.side - 1) continue;
    const at = lie.position[n], [px, py] = local(at[0], at[1], at[2]);
    if (Math.abs(px) > all || Math.abs(py) > all || at[0] * c[0] + at[1] * c[1] + at[2] * c[2] < 0) continue;
    const ends = [n - 1, n + 1, n - lie.side, n + lie.side], [w, e, s, t] = ends.map((k) => local(lie.position[k][0], lie.position[k][1], lie.position[k][2]));
    const shore = ends.some((k) => lie.height[k] < 0 !== h < 0);
    if (h < 0 && !shore) continue;
    const ax = e[0] - w[0], ay = e[1] - w[1], bx = t[0] - s[0], by = t[1] - s[1], area = ax * by - ay * bx;
    const p = lie.height[n + 1] - lie.height[n - 1], q = lie.height[n + lie.side] - lie.height[n - lie.side];
    const gx = (p * by - q * ay) / area, gy = (q * ax - p * bx) / area;
    const rise = Math.min(1, Math.max(0, (Math.hypot(gx, gy) - GENTLE) / (STEEP - GENTLE)));
    follow(px, py, -gy, gx, Math.hypot(ax, ay) / 2, shore ? WATER : SLOPE * rise);
  }

  // Turns that follow all that as well as neighbours can agree on.
  const turn = new Float64Array(count), wander = new Float64Array(count), much = new Float64Array(count), aim = new Float64Array(count);
  const phase = (hash(0, 0, 950, seed) / 4294967296) * 2 * Math.PI, sway = (hash(0, 0, 951, seed) / 4294967296) * 2 * Math.PI;
  for (let n = 0; n < count; n++) {
    const px = place(n % side), py = place(Math.floor(n / side)), r = Math.hypot(px, py);
    much[n] = Math.min(5, Math.hypot(cos[n], sin[n]));
    aim[n] = Math.atan2(sin[n], cos[n]) / 4;
    wander[n] = WANDER * Math.min(1, r / 3000) * Math.sin(px / 1900 + phase + 1.3 * Math.sin(py / 2600 + sway));
    // Downtown keeps to its own water.
    if (r < 0.7 * radius) { much[n] = 3; aim[n] = 0; }
  }
  for (let pass = 0; pass < 4; pass++) {
    // The nearest of the four ways round from where they turn by now.
    if (pass > 0) for (let n = 0; n < count; n++) aim[n] += Math.round((turn[n] - aim[n]) / (Math.PI / 2)) * (Math.PI / 2);
    for (let sweep = 0; sweep < 50; sweep++) {
      for (let n = 0; n < count; n++) {
        const i = n % side;
        let sum = much[n] * aim[n] + OPEN * wander[n], of = much[n] + OPEN;
        if (i > 0) { sum += ALIKE * turn[n - 1]; of += ALIKE; }
        if (i < side - 1) { sum += ALIKE * turn[n + 1]; of += ALIKE; }
        if (n >= side) { sum += ALIKE * turn[n - side]; of += ALIKE; }
        if (n < count - side) { sum += ALIKE * turn[n + side]; of += ALIKE; }
        turn[n] = Math.max(-TURN, Math.min(TURN, sum / of));
      }
    }
  }

  // Less of a turn where the blocks would be out of shape.
  for (let share = 1; share > 0.1; share *= 0.85) {
    const bend = laid(side, spacing, turn, share);
    if (fits(bend, 1.05 * reach)) return bend;
  }
  return straight(side, spacing);
}

/** The plan whose streets turn by these angles, as nearly as can be with blocks that meet. */
function laid(side: number, spacing: number, turn: Float64Array, share: number): Bend {
  const count = side * side, px = new Float64Array(count), py = new Float64Array(count);
  // Along x and along y from each point to the next.
  const ax = new Float64Array(count), ay = new Float64Array(count), bx = new Float64Array(count), by = new Float64Array(count);
  for (let n = 0; n < count; n++) {
    if (n % side < side - 1) {
      const t = (share * (turn[n] + turn[n + 1])) / 2;
      ax[n] = (Math.cos(t) - 1) * spacing;
      ay[n] = -Math.sin(t) * spacing;
    }
    if (n < count - side) {
      const t = (share * (turn[n] + turn[n + side])) / 2;
      bx[n] = Math.sin(t) * spacing;
      by[n] = (Math.cos(t) - 1) * spacing;
    }
  }
  for (let sweep = 0; sweep < 200; sweep++) {
    for (let n = 0; n < count; n++) {
      const i = n % side;
      let x = 0, y = 0, of = 0;
      if (i > 0) { x += px[n - 1] + ax[n - 1]; y += py[n - 1] + ay[n - 1]; of++; }
      if (i < side - 1) { x += px[n + 1] - ax[n]; y += py[n + 1] - ay[n]; of++; }
      if (n >= side) { x += px[n - side] + bx[n - side]; y += py[n - side] + by[n - side]; of++; }
      if (n < count - side) { x += px[n + side] - bx[n]; y += py[n + side] - by[n]; of++; }
      px[n] += 1.85 * (x / of - px[n]);
      py[n] += 1.85 * (y / of - py[n]);
    }
  }
  const bend = straight(side, spacing), { points } = bend;
  const write = (dx: number, dy: number): void => {
    for (let n = 0; n < count; n++) {
      points[2 * n] = Math.max(-32767, Math.min(32767, Math.round((px[n] - dx) * FINE)));
      points[2 * n + 1] = Math.max(-32767, Math.min(32767, Math.round((py[n] - dy) * FINE)));
    }
  };
  const mid = side * (side >> 1) + (side >> 1);
  write(px[mid], py[mid]);
  // The middle of the plan is that of the city.
  const { x, y } = planAt(bend, 0, 0);
  write(px[mid] + x, py[mid] + y);
  return bend;
}

/** Whether no block within `reach` is squeezed or stretched too far. */
function fits(bend: Bend, reach: number): boolean {
  const step = bend.spacing / 2;
  for (let y = -reach; y <= reach; y += step) {
    for (let x = -reach; x <= reach; x += step) {
      if (x * x + y * y > reach * reach) continue;
      const { xx, xy, yx, yy } = planAt(bend, x, y);
      const sum = xx * xx + xy * xy + yx * yx + yy * yy, area = xx * yy - xy * yx, root = Math.sqrt(Math.max(0, sum * sum - 4 * area * area));
      // The plan's scales are the other way round: a wide block has a small slope.
      if (area <= 0 || Math.sqrt((sum + root) / 2) > 1 / TIGHTEST || Math.sqrt((sum - root) / 2) < 1 / WIDEST) return false;
    }
  }
  return true;
}
