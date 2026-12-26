/**
 * A deck along a stretch of a path: slab, edge beams, supports and abutments,
 * drawn by roads.wgsl with the road's vertex layout. Why the road is up there
 * is not its business: src/vector/bridge.ts decides that.
 */
import { PLANET, type Vec3 } from "../contracts.ts";
import { addScaled, cross, normalize, type MVec3 } from "../nav/math.ts";
import { DECK_DEPTH } from "../vector/bridge.ts";
import type { CurveRecord } from "../vector/network.ts";
import { VERTEX, type Build, type Heights } from "./mesh.ts";
import { frameAt, rightOf, type Path } from "./plan.ts";

/** The deck is drawn to twice this distance, metres, fading out over the second half. As in roads.wgsl. */
export const BRIDGE_FADE = 4000;
/** Kind and part, as in roads.wgsl: a deck shares the rails' kind. */
const KIND_RAIL = 3;
const DECK_PART = 4;

const R = PLANET.radius;
/** Longest step along a deck between cross-sections, metres, on top of the path's bends. */
const STEP = 6;
/** Metres the deck reaches past the pavement to each side, and the width and height of its edge beam. */
const EDGE = 0.9;
const KERB = 0.2;
const KERB_HEIGHT = 0.15;
const BEAM = 0.45;
const SLAB = 0.35;
/**
 * How far an abutment reaches in under its deck, metres: past where the ground
 * of src/vector/shape.ts has fallen away, so that its face is concrete.
 */
const ABUTMENT = 4.5;
/** Supports stand this far apart, metres, or up to the longer to keep out of water. */
const SPAN = 30;
const LONG_SPAN = 45;
/** Metres between the places looked at for water, and from a shore to the support beside it. */
const LOOK = 2;

export interface DeckRun {
  /** Metres along the path. */
  readonly from: number;
  readonly to: number;
  /** Whether it meets the bank at each end, rather than the next section's deck. */
  readonly abutments: readonly [boolean, boolean];
}

/** A road's decks, along its path. */
export interface Decks {
  readonly runs: readonly { readonly from: number; readonly to: number }[];
  /** The road's height where it is on a deck. */
  height(s: number): number | undefined;
}

export function decksOf(record: CurveRecord, path: Path): Decks | undefined {
  const { deck, u, z } = record;
  if (!deck) return undefined;
  const scale = path.length / u[u.length - 1];
  const runs: { from: number; to: number }[] = [];
  for (let i = 0; i < deck.length; i++) {
    if (!deck[i]) continue;
    const first = i;
    while (deck[i]) i++;
    runs.push({ from: u[first] * scale, to: u[i] * scale });
  }
  return {
    runs,
    height(s) {
      if (!runs.some((r) => s > r.from - 0.02 && s < r.to + 0.02)) return undefined;
      const at = s / scale;
      let low = 0, high = u.length - 1;
      while (high - low > 1) {
        const mid = (low + high) >> 1;
        if (u[mid] > at) high = mid;
        else low = mid;
      }
      const t = Math.max(0, Math.min(1, (at - u[low]) / (u[high] - u[low] || 1)));
      return z[low] + (z[high] - z[low]) * t;
    },
  };
}

/**
 * Metres along the path of the supports of a deck. Water no wider than a long
 * span is cleared from shore to shore, and wider water keeps a clear channel
 * in its middle; between those, supports stand evenly.
 */
function supports(path: Path, run: DeckRun, wet: (dir: Vec3) => boolean): number[] {
  /** Places that get a support, and whether the span that follows is a channel to leave clear. */
  const fixed: { s: number; channel: boolean }[] = [{ s: run.from, channel: false }];
  let shore = -1;
  for (let s = run.from; s <= run.to + LOOK; s += LOOK) {
    const inWater = s <= run.to && wet(normalize(frameAt(path, s).p));
    if (inWater && shore < 0) shore = s;
    if (inWater || shore < 0) continue;
    const near = shore - LOOK, far = s;
    const clear = far - near <= LONG_SPAN ? [near, far] : [(near + far - LONG_SPAN) / 2, (near + far + LONG_SPAN) / 2];
    // No support crowds an end of the deck or the one before.
    for (const [i, at] of clear.entries()) {
      const last = fixed[fixed.length - 1];
      if (at - last.s > SPAN / 3 && run.to - at > SPAN / 3) fixed.push({ s: at, channel: i === 0 });
    }
    shore = -1;
  }
  fixed.push({ s: run.to, channel: false });
  const found: number[] = [];
  for (let i = 0; i + 1 < fixed.length; i++) {
    const { s, channel } = fixed[i], next = fixed[i + 1].s;
    const spans = channel && next - s <= LONG_SPAN + 1 ? 1 : Math.ceil((next - s) / SPAN);
    for (let k = 1; k <= spans; k++) if (s + ((next - s) * k) / spans < run.to) found.push(s + ((next - s) * k) / spans);
  }
  return found;
}

/**
 * The part of a deck between `low` and `high` metres along the path. `half` is
 * the pavement's half width and `top` its height. The first `cast` indices are
 * what shades the ground: the underside and the supports.
 */
export function* deckMesh(
  path: Path, run: DeckRun, low: number, high: number, half: (s: number) => number, top: (s: number) => number,
  profile: number, heights: Heights,
): Build {
  const vertices: number[] = [], shading: number[] = [], rest: number[] = [];
  const middle = normalize(frameAt(path, (low + high) / 2).p);
  const base = R + top((low + high) / 2);
  const origin: MVec3 = [middle[0] * base, middle[1] * base, middle[2] * base];
  let radius = 0;

  /** The point `x` metres right of the path, `along` metres on from `s`, at height `height`. */
  const point = (s: number, x: number, height: number, along = 0): MVec3 => {
    const frame = frameAt(path, s);
    const dir = normalize(addScaled(addScaled(frame.p, rightOf(frame), x), frame.d, along));
    const r = R + height;
    return [dir[0] * r - origin[0], dir[1] * r - origin[1], dir[2] * r - origin[2]];
  };
  const vertex = (p: MVec3, u: number, v: number, n: Vec3): number => {
    radius = Math.max(radius, Math.hypot(p[0], p[1], p[2]));
    return vertices.push(p[0], p[1], p[2], u, v, n[0], n[1], n[2], DECK_PART, 0, profile * 16 + KIND_RAIL, 0, 0) / VERTEX - 1;
  };
  const quad = (list: number[], a: number, b: number, c: number, d: number): void => {
    list.push(a, b, c, c, b, d);
  };

  /** Cross-section of one side, as metres beyond the pavement's edge (null: the middle) and below the road. */
  const faces: readonly (readonly [x: number | null, y: number, x2: number | null, y2: number, nx: number, ny: number])[] = [
    [-0.4, -0.03, EDGE - KERB, -0.03, 0, 1],
    [EDGE - KERB, -0.03, EDGE - KERB, KERB_HEIGHT, -1, 0],
    [EDGE - KERB, KERB_HEIGHT, EDGE, KERB_HEIGHT, 0, 1],
    [EDGE, KERB_HEIGHT, EDGE, -DECK_DEPTH, 1, 0],
    [EDGE, -DECK_DEPTH, EDGE - BEAM, -DECK_DEPTH, 0, -1],
    [EDGE - BEAM, -DECK_DEPTH, EDGE - BEAM, -SLAB, -1, 0],
    [EDGE - BEAM, -SLAB, null, -SLAB, 0, -1],
  ];
  const ribs = [low];
  for (const f of path.frames) if (f.s > low + 0.5 && f.s < high - 0.5) ribs.push(f.s);
  ribs.push(high);
  for (let i = ribs.length - 1; i > 0; i--) {
    const steps = Math.ceil((ribs[i] - ribs[i - 1]) / STEP);
    for (let k = steps - 1; k > 0; k--) ribs.splice(i, 0, ribs[i - 1] + ((ribs[i] - ribs[i - 1]) * k) / steps);
  }

  let before: number[] | null = null;
  for (const s of ribs) {
    const frame = frameAt(path, s);
    const right = rightOf(frame), up = normalize(frame.p);
    const w = half(s), z = top(s);
    const row: number[] = [];
    for (const side of [1, -1]) {
      for (const [x, y, x2, y2, nx, ny] of faces) {
        const n = addScaled([right[0] * nx * side, right[1] * nx * side, right[2] * nx * side], up, ny);
        for (const [a, b] of [[x, y], [x2, y2]] as const) {
          const out = a === null ? 0 : (w + a) * side;
          row.push(vertex(point(s, out, z + b), out + b, s, n));
        }
      }
    }
    if (before) {
      for (let k = 0; k < row.length; k += 2) {
        // Beam's underside and slab's: what the sun sees from above, one layer.
        const face = (k / 2) % faces.length;
        quad(face === 4 || face === 6 ? shading : rest, before[k], before[k + 1], row[k], row[k + 1]);
      }
    }
    before = row;
    yield;
  }

  /** A block square to the path at `s`, `long` metres along it. */
  const block = (list: number[], s: number, width: number, long: number, bottom: number, head: number): void => {
    const frame = frameAt(path, s);
    const right = rightOf(frame), up = normalize(frame.p);
    const along = normalize(cross(up, right));
    const minus = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
    const x = width / 2, a = long / 2;
    const side = (n: Vec3, x0: number, a0: number, x1: number, a1: number): void => {
      const q = [[x0, a0, bottom], [x1, a1, bottom], [x0, a0, head], [x1, a1, head]].map(([xx, aa, h]) =>
        vertex(point(s, xx, h, aa), xx + aa, h, n));
      quad(list, q[0], q[1], q[2], q[3]);
    };
    // `along` may run against the path; both ends are drawn either way.
    side(right, x, -a, x, a);
    side(minus(right), -x, a, -x, -a);
    side(along, -x, a, x, a);
    side(minus(along), -x, -a, x, -a);
    const q = [[-x, -a], [x, -a], [-x, a], [x, a]].map(([xx, aa]) => vertex(point(s, xx, bottom, aa), xx, aa, minus(up)));
    quad(list, q[0], q[1], q[2], q[3]);
  };

  // Rivers and lakes; the sea has no channel to keep, and looking for its bed costs more.
  for (const s of supports(path, run, (dir) => heights.water(dir) > -Infinity)) {
    if (s < low || s >= high) continue;
    const width = 2 * (half(s) + EDGE);
    const head = top(s) - DECK_DEPTH;
    const ground = heights.exact(normalize(frameAt(path, s).p));
    if (head - ground < 0.3) continue;
    // A head across the deck on a narrower wall.
    block(shading, s, width - 0.6, 1.3, head - 0.5, head + DECK_DEPTH - SLAB);
    if (head - 0.5 > ground) block(shading, s, Math.max(1.2, width * 0.45), 0.9, ground - 0.5, head - 0.5);
    yield;
  }
  for (let e = 0; e < 2; e++) {
    const s = e === 0 ? run.from : run.to;
    if (!run.abutments[e] || s < low - 0.01 || s > high + 0.01) continue;
    const inward = e === 0 ? 1 : -1;
    const long = Math.min(ABUTMENT, (run.to - run.from) / 3);
    const w = half(s) + EDGE;
    // Down to the lowest ground about its face, and no higher than the deck's underside at it.
    let ground = top(s);
    for (const off of [long, long + 3]) {
      const frame = frameAt(path, s + inward * off);
      for (const x of [-w, 0, w]) ground = Math.min(ground, heights.exact(normalize(addScaled(frame.p, rightOf(frame), x))));
    }
    const head = Math.min(top(s), top(s + inward * long)) - 0.05;
    if (head - ground > 0.2) block(rest, s + (inward * (long - 0.3)) / 2, 2 * w + 0.3, long + 0.3, ground - 0.8, head);
    yield;
  }
  return {
    origin, radius, vertices: new Float32Array(vertices), indices: new Uint32Array(shading.concat(rest)), cast: shading.length,
  };
}
