/** Water surfaces built from resolved banks and lake outlines. */
import type { Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { ResolvedArea, ResolvedCurve } from "../vector/types.ts";
import { lakeDepth, Segments, tangentBasis, toMetres, type Flow } from "./flow.ts";

/** Floats per vertex: centre 3, across 3, side, extension, half width, depth, speed, foam. */
export const VERTEX = 12;
/** Columns across a river, as shares of the half width; the outer two reach under the banks. */
const ACROSS = [-1, -1, -0.7, 0, 0.7, 1, 1];
/** Rings of the rounded ends, as shares of the half width; the last reaches under the bank. */
const CAP_RINGS = [0, 0.7, 1, 1];
/** Slices of a rounded end. */
const CAP_SLICES = 8;
/** Where lake depth is sampled about a vertex, metres: the point and a ring of eight. */
const AROUND = [[0, 0], ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [10 * Math.cos((i * Math.PI) / 4), 10 * Math.sin((i * Math.PI) / 4)])];
/** The same seen from far off, where depth across the river does not show. */
const ACROSS_FAR = [-1, 0, 1];
/** Longest lake triangle edge at the shore, metres; further out the depth is flatter and edges may grow. */
const LAKE_EDGE = 16;

export interface MeshData {
  /** Vertex positions are offsets from this point, metres. */
  origin: Vec3;
  radius: number;
  vertices: Float32Array;
  indices: Uint32Array;
}

/**
 * `others` is the water around, without this curve: depths are the union where
 * they overlap. The outline may be `error` metres off. Yields often, as does `lakeMesh`.
 */
export function* riverMesh(curve: ResolvedCurve, others: Flow, error: number): Generator<void, MeshData> {
  const r = curve.curve.width / 2;
  const reach = Math.max(0, 0.3 * (curve.curve.footprintWidth / 2 - r));
  // Ribs: the resolved points, without those a straight piece stands in for,
  // and with long pieces split.
  const ribs: { p: number[]; z: number; segment: number }[] = [];
  const points = curve.points.map((p) => toMetres(others.body.radius, p));
  const longest = Math.max(20, Math.min(80, r * 4), 40 * error);
  const kept = simplify(points, curve.z, error, curve.buried);
  for (let i = 0; i + 1 < kept.length; i++) {
    const from = kept[i], to = kept[i + 1];
    const a = points[from], b = points[to];
    // Where curves join, depths come from each other: sample them closely there.
    const end = curve.u[from] < 4 * r || curve.u[curve.u.length - 1] - curve.u[to] < 4 * r;
    const spacing = end && error <= 0.5 * r ? Math.max(3, 0.5 * r) : longest;
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / spacing));
    for (let j = i === 0 ? 0 : 1; j <= steps; j++) {
      const t = j / steps;
      ribs.push({ p: a.map((v, k) => v + (b[k] - v) * t), z: curve.z[from] + (curve.z[to] - curve.z[from]) * t, segment: from });
    }
  }

  const origin = surfacePoint(others.body.radius, ribs[ribs.length >> 1].p, 0);
  const across = error > 0.5 * r ? ACROSS_FAR : ACROSS;
  const columns = across.length;
  // The terrain's channel ends round, and so do the joins between curves.
  const caps = across === ACROSS_FAR ? [] : [0, ribs.length - 1];
  const capVertices = (CAP_SLICES + 1) * CAP_RINGS.length;
  const vertices = new Float32Array((ribs.length * columns + caps.length * capVertices) * VERTEX);
  const speed = curve.flow / Math.max(curve.depth * curve.curve.width * 0.67, 0.1);
  let radius = 0, o = 0;
  /** One vertex: rib `p` at height `level`, `side` half widths along `left`. */
  const put = (p: number[], level: number, left: number[], side: number, extension: number, shared: boolean, foam: number, cap = false): void => {
    const lat = side * r;
    const x = p[0] + left[0] * lat, y = p[1] + left[1] * lat, z = p[2] + left[2] * lat;
    const water = shared ? others.sample(x, y, z) : null;
    const depth = water?.depth ?? 0;
    // Over other water that lies lower, the surface comes down to it. A rounded
    // end comes down to the water next to it too, as past the top of a fall it
    // would else hang in the air, and so does the part under the bank.
    let height = water && (depth > 0 || (cap && water.z > 0)) ? Math.min(level, water.z) : level;
    if (shared && extension !== 0) {
      const beyond = others.sample(x + left[0] * extension, y + left[1] * extension, z + left[2] * extension);
      if (beyond.depth > 0 || beyond.z > 0) height = Math.min(height, beyond.z);
    }
    // Well inside a lake its surface alone is drawn, with the river's channel in
    // its depths; up to there both are, so that neither outline leaves a gap,
    // and the river is still so that they look the same.
    const lake = shared ? others.lakeAt(x, y, z) : null;
    const lakeDeep = lake?.depth ?? 0;
    const moving = 1 - smoothstep(0, 1, lakeDeep);
    const covered = smoothstep(2.5, 4, lakeDeep);
    const centre = surfacePoint(others.body.radius, p, height);
    for (let k = 0; k < 3; k++) {
      vertices[o + k] = centre[k] - origin[k];
      vertices[o + 3 + k] = left[k];
    }
    vertices[o + 6] = side;
    vertices[o + 7] = extension;
    vertices[o + 8] = r;
    vertices[o + 9] = Math.max(depth, curve.depth * Math.max(0, 1 - side * side)) * (1 - covered);
    vertices[o + 10] = speed * moving;
    vertices[o + 11] = foam * moving;
    o += VERTEX;
  };
  for (let i = 0; i < ribs.length; i++) {
    if (i % 16 === 15) yield;
    const { p, z } = ribs[i];
    const before = ribs[Math.max(i - 1, 0)], after = ribs[Math.min(i + 1, ribs.length - 1)];
    const t = [after.p[0] - before.p[0], after.p[1] - before.p[1], after.p[2] - before.p[2]];
    const left = normalized([p[1] * t[2] - p[2] * t[1], p[2] * t[0] - p[0] * t[2], p[0] * t[1] - p[1] * t[0]]);

    // On the inside of a sharp bend the strip would fold over itself.
    const inner = [r + reach, r + reach];
    const u = normalized([p[0] - before.p[0], p[1] - before.p[1], p[2] - before.p[2]]);
    const v = normalized([after.p[0] - p[0], after.p[1] - p[1], after.p[2] - p[2]]);
    const turn = (v[0] - u[0]) * left[0] + (v[1] - u[1]) * left[1] + (v[2] - u[2]) * left[2];
    if (Math.abs(turn) > 1e-6 && i > 0 && i < ribs.length - 1) {
      const spacing = 0.5 * Math.hypot(t[0], t[1], t[2]);
      inner[turn > 0 ? 1 : 0] = Math.max(0.3 * r, (0.95 * spacing) / Math.abs(turn));
    }

    const next = Math.min(curve.z.length - 1, ribs[i].segment + 1);
    const slope = (curve.z[ribs[i].segment] - curve.z[next]) / Math.max(curve.u[next] - curve.u[ribs[i].segment], 1);
    // White water needs both speed and a fall.
    // It also dies out towards the ends, where another curve's water takes over without it.
    const at = curve.u[ribs[i].segment];
    const foam = smoothstep(0.012, 0.08, slope) * smoothstep(0.6, 2.5, speed)
      * smoothstep(r, 4 * r, Math.min(at, curve.u[curve.u.length - 1] - at));

    const centre = surfacePoint(others.body.radius, p, z);
    const shared = others.touches(p[0], p[1], p[2], r + reach);
    for (let c = 0; c < columns; c++) {
      const limit = inner[c < columns / 2 - 0.5 ? 0 : 1];
      const side = Math.max(-limit / r, Math.min(limit / r, across[c]));
      const extension = c === 0 || c === columns - 1 ? Math.min(reach, Math.max(0, limit - r)) * Math.sign(across[c]) : 0;
      put(p, z, left, side, extension, shared, foam);
    }
    radius = Math.max(radius, Math.hypot(centre[0] - origin[0], centre[1] - origin[1], centre[2] - origin[2]) + r + reach);
  }

  const indices = new Uint32Array(((ribs.length - 1) * (columns - 1) + caps.length * CAP_SLICES * (CAP_RINGS.length - 1)) * 6);
  let n = 0;
  for (const end of caps) {
    const { p, z, segment } = ribs[end];
    // Nothing under the land is drawn: its indices stay degenerate.
    if (curve.buried?.[end === 0 ? segment : curve.z.length - 1]) continue;
    const inward = ribs[end === 0 ? 1 : end - 1].p;
    const out = normalized([p[0] - inward[0], p[1] - inward[1], p[2] - inward[2]]);
    const side = normalized([p[1] * out[2] - p[2] * out[1], p[2] * out[0] - p[0] * out[2], p[0] * out[1] - p[1] * out[0]]);
    const shared = others.touches(p[0], p[1], p[2], r + reach);
    const first = o / VERTEX;
    for (let slice = 0; slice <= CAP_SLICES; slice++) {
      const angle = (slice / CAP_SLICES - 0.5) * Math.PI;
      const spoke = [0, 1, 2].map((k) => out[k] * Math.cos(angle) + side[k] * Math.sin(angle));
      CAP_RINGS.forEach((ring, k) => put(p, z, spoke, ring, k === CAP_RINGS.length - 1 ? reach : 0, shared, 0, true));
    }
    for (let slice = 0; slice < CAP_SLICES; slice++) {
      for (let k = 0; k + 1 < CAP_RINGS.length; k++) {
        const a = first + slice * CAP_RINGS.length + k, b = a + 1, d = a + CAP_RINGS.length, e = d + 1;
        indices.set([a, d, b, b, d, e], n);
        n += 6;
      }
    }
  }
  for (let i = 0; i + 1 < ribs.length; i++) {
    if (curve.buried?.[ribs[i + 1].segment]) continue;
    for (let c = 0; c + 1 < columns; c++) {
      const a = i * columns + c, b = a + 1, d = a + columns, e = d + 1;
      indices.set([a, d, b, b, d, e], n);
      n += 6;
    }
  }
  return { origin, radius, vertices, indices };
}

/** Indices of the points to keep so that none lies further than `error` from the line, sideways, or a tenth as far in height. */
function simplify(points: number[][], z: ArrayLike<number>, error: number, buried?: Uint8Array): number[] {
  const kept = [0];
  let from = 0;
  for (let to = 2; to < points.length; to++) {
    const a = points[from], b = points[to];
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
    const square = ex * ex + ey * ey + ez * ez || 1;
    // Only the latest few points are tested again, which bounds the cost of long straights.
    let fits = to - from <= 24 && (!buried || buried[to] === buried[from]);
    for (let i = from + 1; fits && i < to; i++) {
      const px = points[i][0] - a[0], py = points[i][1] - a[1], pz = points[i][2] - a[2];
      const t = (px * ex + py * ey + pz * ez) / square;
      const qx = px - ex * t, qy = py - ey * t, qz = pz - ez * t;
      fits = qx * qx + qy * qy + qz * qz <= error * error && Math.abs(z[i] - z[from] - (z[to] - z[from]) * t) <= Math.max(0.1, 0.1 * error);
    }
    if (!fits) kept.push((from = to - 1));
  }
  kept.push(points.length - 1);
  return kept;
}

export function* lakeMesh(area: ResolvedArea, others: Flow, error: number): Generator<void, MeshData> {
  const closed = area.points.map((p) => toMetres(others.body.radius, p));
  closed.push(closed[0]);
  const kept = simplify(closed, new Float64Array(closed.length), error);
  kept.pop();
  // Ear clipping is cubic in the worst case, so long outlines are thinned
  // further, but not where a river's surface hands over to the lake's.
  const every = Math.ceil(kept.length / 192);
  const meets = (p: number[]): boolean => error < 2 && others.touches(p[0], p[1], p[2], 20);
  const near: boolean[] = [];
  for (let i = 0; i + 1 < closed.length; i++) {
    if (i % 64 === 63) yield;
    near.push(meets(closed[i]));
  }
  const chosen = new Set(kept.filter((i, k) => k % every === 0 && !near[i]));
  near.forEach((at, i) => { if (at) chosen.add(i); });
  const points = [...chosen].sort((a, b) => a - b).map((i) => closed[i]);
  // A lake thinned to a line keeps its corners.
  if (points.length < 8) points.splice(0, points.length, ...closed.filter((_, i) => i % Math.ceil(closed.length / 8) === 0));
  const centre = [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);
  const { east, north } = tangentBasis(centre);
  const flat = points.map((p) => {
    const d = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
    return [d[0] * east[0] + d[1] * east[1] + d[2] * east[2], d[0] * north[0] + d[1] * north[1] + d[2] * north[2]];
  });
  const n = flat.length;
  let area2 = 0;
  for (let i = 0; i < n; i++) area2 += flat[i][0] * flat[(i + 1) % n][1] - flat[(i + 1) % n][0] * flat[i][1];
  if (area2 < 0) flat.reverse();

  // Push the outline out under the banks, where the terrain cuts it.
  const margin = Math.min(0.3 * area.area.bankWidth, 3);
  const grown = flat.map((p, i) => {
    const a = flat[(i + n - 1) % n], b = flat[(i + 1) % n];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const k = margin / (Math.hypot(tx, ty) || 1);
    return [p[0] + ty * k, p[1] - tx * k];
  });

  const shore = new Segments();
  points.forEach((p, i) => shore.add(p, points[(i + 1) % n]));
  const world = (x: number, y: number): number[] => [0, 1, 2].map((k) => centre[k] + east[k] * x + north[k] * y);

  // Large lakes are seen from far, where metres of depth error cannot.
  const reach = Math.max(...flat.map((p) => Math.hypot(p[0], p[1])));
  const finest = Math.max(LAKE_EDGE, 8 * error, reach / 24);
  // Where a river runs in; in step with the lake, as wide water may cover all of it.
  const channel = Math.max(4, reach / 128);
  const coords: number[][] = grown.slice();
  const midpoints = new Map<string, number>();
  const whole = new Set<string>();
  const triangles: number[] = [];
  const length = (i: number, j: number): number => Math.hypot(coords[i][0] - coords[j][0], coords[i][1] - coords[j][1]);
  // Whether an edge is split depends on the edge alone, so shared edges agree and there are no cracks.
  const long = (i: number, j: number): boolean => {
    const size = length(i, j);
    if (size <= channel) return false;
    const key = i < j ? `${i}:${j}` : `${j}:${i}`;
    if (whole.has(key)) return false;
    const p = world((coords[i][0] + coords[j][0]) / 2, (coords[i][1] + coords[j][1]) / 2);
    if (size > finest && shore.distance(p[0], p[1], p[2], size) < size) return true;
    // Sample a river's channel closely, or its depth shows as creases where the two meet.
    if (error < 2 && others.touches(p[0], p[1], p[2], size / 2)) return true;
    whole.add(key);
    return false;
  };
  const split = (a: number, b: number, c: number, level: number): void => {
    const sides = [[a, b, c], [b, c, a], [c, a, b]].filter(([i, j]) => long(i, j));
    if (sides.length === 0 || level > 24) {
      triangles.push(a, b, c);
      return;
    }
    [a, b, c] = sides.reduce((most, side) => (length(side[0], side[1]) > length(most[0], most[1]) ? side : most));
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    let m = midpoints.get(key);
    if (m === undefined) {
      m = coords.push([(coords[a][0] + coords[b][0]) / 2, (coords[a][1] + coords[b][1]) / 2]) - 1;
      midpoints.set(key, m);
    }
    split(a, m, c, level + 1);
    split(m, b, c, level + 1);
  };
  yield;
  for (const [a, b, c] of earClip(grown)) {
    yield;
    split(a, b, c, 0);
  }

  // Depth by distance to the shore has sharp ridges, which the water's colour
  // would show as lines running out from the corners of the outline, so it is
  // averaged over the ground around each wet vertex.
  const own = new Float32Array(coords.length);
  for (let i = 0; i < coords.length; i++) {
    if (i % 16 === 15) yield;
    const [x, y] = coords[i];
    // Outside the outline is the margin under the bank.
    if (!inside(flat, x, y)) continue;
    const p = world(x, y);
    // No shore within reach of any point around it: all are as deep as the lake gets.
    if (shore.distance(p[0], p[1], p[2], 50) >= 50) {
      own[i] = lakeDepth(40);
      continue;
    }
    for (const [dx, dy] of AROUND) {
      if (!inside(flat, x + dx, y + dy)) continue;
      const q = world(x + dx, y + dy);
      own[i] += lakeDepth(shore.distance(q[0], q[1], q[2], 40)) / AROUND.length;
    }
    // Near a river, never shallower than the bed there: a thin layer shows it.
    if (others.touches(p[0], p[1], p[2], 20)) own[i] = Math.max(own[i], lakeDepth(shore.distance(p[0], p[1], p[2], 40)));
  }

  const origin = surfacePoint(others.body.radius, centre, 0);
  const vertices = new Float32Array(coords.length * VERTEX);
  let radius = 0;
  coords.forEach(([x, y], i) => {
    const p = world(x, y);
    const at = surfacePoint(others.body.radius, p, area.z);
    const o = i * VERTEX;
    for (let k = 0; k < 3; k++) vertices[o + k] = at[k] - origin[k];
    // No across direction: a lake is never widened.
    vertices[o + 8] = 200;
    vertices[o + 9] = others.touches(p[0], p[1], p[2], 0) ? Math.max(own[i], others.sample(p[0], p[1], p[2]).depth) : own[i];
    radius = Math.max(radius, Math.hypot(at[0] - origin[0], at[1] - origin[1], at[2] - origin[2]));
  });
  return { origin, radius, vertices, indices: new Uint32Array(triangles) };
}

function inside(p: number[][], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, ay] = p[i], [bx, by] = p[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
}

/** Triangles of a simple counterclockwise polygon. */
function earClip(p: number[][]): [number, number, number][] {
  const left = p.map((_, i) => i);
  const out: [number, number, number][] = [];
  const cross = (a: number, b: number, c: number): number =>
    (p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0]);
  let i = 0, stuck = 0;
  while (left.length > 3) {
    const n = left.length;
    const a = left[(i + n - 1) % n], b = left[i % n], c = left[(i + 1) % n];
    // A polygon that crosses itself has no ears; clip anyway to finish.
    const ear = stuck > n || (cross(a, b, c) > 0 &&
      !left.some((q) => q !== a && q !== b && q !== c && cross(a, b, q) >= 0 && cross(b, c, q) >= 0 && cross(c, a, q) >= 0));
    if (ear) {
      out.push([a, b, c]);
      left.splice(i % n, 1);
      stuck = 0;
    } else {
      i++;
      stuck++;
    }
  }
  out.push([left[0], left[1], left[2]]);
  return out;
}

function surfacePoint(radius: number, p: ArrayLike<number>, z: number): [number, number, number] {
  const k = (radius + z) / Math.hypot(p[0], p[1], p[2]);
  return [p[0] * k, p[1] * k, p[2] * k];
}

function normalized(v: number[]): number[] {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

