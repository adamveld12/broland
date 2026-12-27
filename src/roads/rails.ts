/**
 * Guardrails: where they stand, and their mesh. A galvanised W-beam on posts
 * just outside the shoulder, drawn by roads.wgsl with the road's vertex layout.
 */
import { type Vec3 } from "../contracts.ts";
import { addScaled, cross, dot, normalize, sub, type MVec3 } from "../nav/math.ts";
import { sectionAt, VERTEX, type Build, type Heights } from "./mesh.ts";
import { frameAt, rightOf, type NodePlan, type Path } from "./plan.ts";
import { halfOf, type Rails } from "./profile.ts";

/** Metres from the camera beyond which no rail shows; roads.wgsl fades them out before. */
export const RAIL_REACH = 500;
/** Rank of a rail mesh: drawn after every road, whose surface its shadows lie on. */
export const RAIL_RANK = 4;

/** A straight stretch of guardrail. */
export interface Rail {
  /** Its ends at the foot of the rail, on the face towards the road, surface axes, metres. */
  readonly a: Vec3;
  readonly b: Vec3;
  /** Metres from the foot to the top of the beam. */
  readonly height: number;
}
const KIND_RAIL = 3;
/** Parts, as in roads.wgsl. */
const BEAM = 0, POST = 1, CONTACT = 2, SHADOW = 3;

/** Metres between posts, at most. */
const SPACING = 2;
/** Metres from the pavement's edge to the valley of the beam, behind which the post stands. */
const OFFSET = 0.55;
/** Height of the beam's middle above the pavement's edge. */
const CENTRE = 0.6;
/** Metres over which an end turns down, to this height. */
const TERMINAL = 4;
const BURIED = -0.2;
/** Metres of harmless roadside that a rail bridges, and the shortest rail worth putting up. */
const GAP = 24;
const SHORTEST = 20;
/** The shortest piece left between two openings. */
const STUB = 8;
/** Metres past a mesh's ends that are judged too, so that neighbouring meshes agree. */
const MARGIN = 48;
/** Metres kept clear before a junction's mouth, and between two roads that run side by side. */
const MOUTH = 3;
const BETWEEN = 5;
/** Metres beyond the rail, and how far below the pavement the ground there calls for one. */
const PROBES: readonly (readonly [number, number])[] = [[1.5, 0.8], [4, 1.4], [8, 2.2], [14, 4]];
/** Water within reach of the probes and less than this below the road calls for one too. */
const WATER_DEPTH = 6;

/** The W-section from top to bottom: metres towards the road from the valley, and up from the middle. */
const W: readonly (readonly [number, number])[] = [
  [0, 0.156], [0.012, 0.15], [0.082, 0.1], [0.082, 0.07], [0, 0.016], [0, -0.016], [0.082, -0.07], [0.082, -0.1], [0.012, -0.15], [0, -0.156],
];
/** Half the steel's thickness, a little over true so that its edges show. */
const SHEET = 0.003;
/** Metres the beam stands out from its valley towards the road, and half its height. */
const [DEPTH, HALF_HEIGHT] = [W[2][0], W[0][1]];
/** A rail turned down to less than this stops nothing. */
const LOWEST = 0.25;

/** Of each point of the section, the normal of its front face: towards the road. */
const W_NORMALS = W.map((_, i): [number, number] => {
  let u = 0, v = 0;
  for (const j of [i - 1, i]) {
    if (j < 0 || j + 1 >= W.length) continue;
    const du = W[j + 1][0] - W[j][0], dv = W[j + 1][1] - W[j][1];
    const l = Math.hypot(du, dv);
    u -= dv / l;
    v += du / l;
  }
  const l = Math.hypot(u, v);
  return [u / l, v / l];
});

/** The point `height` metres above sea level over `at`. */
const raise = (radius: number, at: MVec3, height: number): MVec3 => {
  const [x, y, z] = normalize(at), r = radius + height;
  return [x * r, y * r, z * r];
};

/** A rib of the beam and of its shadows, `i` stations along: the first vertex of each. */
interface Cut {
  readonly i: number;
  readonly beam: number;
  readonly shade: number;
}

/** Which stations of a row have a rail, without gaps under `gap` or pieces under `shortest` stations. */
function tidy(want: boolean[], gap: number, shortest: number, openLow: boolean, openHigh: boolean): void {
  let last = -1;
  for (let i = 0; i < want.length; i++) {
    if (!want[i]) continue;
    if (last >= 0 && i - last - 1 <= gap) want.fill(true, last + 1, i);
    last = i;
  }
  for (let i = 0; i < want.length; i++) {
    if (!want[i]) continue;
    let end = i;
    while (want[end + 1]) end++;
    // A piece that runs on past what was judged may be long.
    if (end - i < shortest && !(openLow && i === 0) && !(openHigh && end === want.length - 1)) want.fill(false, i, end + 1);
    i = end;
  }
}

/** A stretch of another road's centreline; `whole` marks the ends of that road, whose caps do not count. */
interface Near {
  readonly a: MVec3;
  readonly b: MVec3;
  readonly half: number;
  /** Distance along the rail's own path, for which the stretch next to a station does not count. */
  readonly own: number;
  readonly startsRoad: boolean;
  readonly endsRoad: boolean;
}

interface Station {
  /** Where the post stands, on the sea-level sphere. */
  readonly at: MVec3;
  readonly up: MVec3;
  /** Away from the road. */
  readonly out: MVec3;
  /** Heights above sea level of the pavement's edge and of the ground under the post. */
  readonly edge: number;
  readonly ground: number;
}

/**
 * The rails of the part of a path from `from` to `to` metres. `mode` "auto"
 * puts them where the ground falls away or water lies below; "both" on both
 * sides throughout. A `deck` has them whatever the mode. `others` are the
 * roads around.
 */
export function* railMesh(
  path: Path, plans: readonly [NodePlan, NodePlan], arms: readonly [number, number],
  from: number, to: number, heights: Heights, others: readonly Path[], deck?: (s: number) => number | undefined,
): Build {
  const mode: Rails = path.profile.rails ?? "none";
  const ends = [plans[0].ends[arms[0]], plans[1].ends[arms[1]]] as const;
  const junction = plans.map((p) => p.outline.length > 0);
  // Where the road runs on into another, so does its rail.
  const runsOn = plans.map((p, e) => !junction[e] && p.ends.length > 1);
  const low = junction[0] ? ends[0].trim + MOUTH : 0;
  const high = path.length - (junction[1] ? ends[1].trim + MOUTH : 0);
  const count = Math.ceil((high - low) / SPACING);
  const step = (high - low) / count;
  const station = (s: number): number => Math.max(0, Math.min(count, Math.ceil((s - low) / step)));
  const first = from === -Infinity ? 0 : station(from), last = to === Infinity ? count : station(to);
  const vertices: number[] = [], solid: number[] = [], soft: number[] = [];
  const rails: Rail[] = [];
  const origin: MVec3 = [0, 0, 0];
  let radius = 0;
  const done = () => ({ origin, radius, vertices: new Float32Array(vertices), indices: new Uint32Array(solid.concat(soft)), rails });
  if ((mode === "none" && !deck) || high - low < STUB || first >= last) return done();

  const margin = Math.ceil(MARGIN / step);
  const begin = runsOn[0] ? first - margin : Math.max(0, first - margin);
  const end = runsOn[1] ? last + margin : Math.min(count, last + margin);
  const openLow = runsOn[0] || begin > 0, openHigh = runsOn[1] || end < count;

  const middle = frameAt(path, low + step * ((first + last) / 2)).p;
  const unit = normalize(middle);
  const base = path.radius + heights.level(unit);
  for (let c = 0; c < 3; c++) origin[c] = unit[c] * base;

  const reach = step * ((end - begin) / 2 + 2) + 60;
  const near: Near[] = [];
  for (const other of others) {
    const own = other.curve === path.curve;
    const half = halfOf(other.cross), f = other.frames;
    for (let j = 1; j < f.length; j++) {
      if (Math.hypot(...sub(f[j].p, middle)) > reach) continue;
      near.push({ a: f[j - 1].p, b: f[j].p, half, own: own ? f[j].s : NaN, startsRoad: j === 1, endsRoad: j === f.length - 1 });
    }
  }

  const stations = new Map<string, Station>();
  const stationAt = (i: number, side: number): Station => {
    const key = `${i}:${side}`;
    let out = stations.get(key);
    if (!out) {
      const s = low + step * i;
      const frame = frameAt(path, s);
      const right = rightOf(frame);
      const half = halfOf(sectionAt(path, ends, s));
      const at = addScaled(frame.p, right, side * (half + OFFSET));
      const up = normalize(at);
      const above = deck?.(s);
      out = {
        at, up, out: [right[0] * side, right[1] * side, right[2] * side],
        edge: above ?? heights.level(normalize(addScaled(frame.p, right, side * half))),
        ground: above ?? heights.exact(up),
      };
      stations.set(key, out);
    }
    return out;
  };

  const dangerous = (i: number, side: number): boolean => {
    const { at, out, edge } = stationAt(i, side);
    return PROBES.some(([beyond, drop]) => {
      const dir = normalize(addScaled(at, out, beyond));
      const ground = heights.exact(dir);
      if (edge - ground > drop) return true;
      const water = Math.max(0, heights.water(dir));
      return ground < water && edge - water < WATER_DEPTH;
    });
  };

  /** On another road, or between this one and one alongside at its level. */
  const blocked = (i: number, side: number): boolean => {
    const s = low + step * i;
    if (s < 0 || s > path.length) return false;
    const { at, out, edge } = stationAt(i, side);
    return near.some(({ a, b, half, own, startsRoad, endsRoad }) => {
      if (Math.abs(own - s) < 40) return false;
      const d = sub(b, a);
      const t = dot(sub(at, a), d) / (dot(d, d) || 1);
      if ((t < 0 && startsRoad) || (t > 1 && endsRoad)) return false;
      const closest = addScaled(a, d, Math.max(0, Math.min(1, t)));
      const towards = sub(closest, at);
      const distance = Math.hypot(...towards);
      if (distance < half + 0.2) return true;
      return distance < half + BETWEEN && dot(towards, out) > 0.5 * distance && Math.abs(heights.level(normalize(closest)) - edge) < 1.5;
    });
  };

  const vertex = (p: Vec3, a: number, b: number, n: Vec3, part: number, above: number, z = 0): number => {
    const x = p[0] - origin[0], y = p[1] - origin[1], w = p[2] - origin[2];
    radius = Math.max(radius, Math.hypot(x, y, w));
    return vertices.push(x, y, w, a, b, n[0], n[1], n[2], part, above, KIND_RAIL, z, 0) / VERTEX - 1;
  };
  const quad = (list: number[], a: number, b: number, c: number, d: number): void => {
    list.push(a, b, c, c, b, d);
  };

  for (const side of [1, -1]) {
    const want: boolean[] = [];
    for (let i = begin; i <= end; i++) {
      // Every other station is judged, the same ones in every mesh.
      const s = low + step * i;
      // On a deck, and on past its ends to where they turn down.
      const onDeck = deck !== undefined && (deck(s) ?? deck(s - TERMINAL) ?? deck(s + TERMINAL)) !== undefined;
      if (onDeck || mode === "both") want.push(true);
      else want.push(mode === "auto" && dangerous(i - (i & 1), side));
      if (!(i & 1)) yield;
    }
    tidy(want, Math.round(GAP / step), Math.round(SHORTEST / step), openLow, openHigh);
    for (let i = begin; i <= end; i++) if (want[i - begin] && blocked(i, side)) want[i - begin] = false;
    yield;
    tidy(want, 0, Math.round(STUB / step), openLow, openHigh);
    const has = (i: number): boolean => (i < begin ? openLow : i > end ? openHigh : want[i - begin]);
    const terminal = Math.ceil(TERMINAL / step);
    /** Height of the beam's middle at a station, or between two. */
    const centreAt = (i: number): number => {
      let distance = terminal;
      for (let k = 0; k < terminal; k++) {
        if (!has(Math.floor(i) - k)) distance = Math.min(distance, i - (Math.floor(i) - k + 1));
        if (!has(Math.ceil(i) + k)) distance = Math.min(distance, Math.ceil(i) + k - 1 - i);
      }
      const t = Math.max(0, Math.min(1, (distance * step) / TERMINAL));
      return BURIED + (CENTRE - BURIED) * t * (2 - t);
    };

    /** The beam's line at a station: where it is, and its directions along, to the road and up. */
    const line = (i: number) => {
      const s = stationAt(i, side);
      // A bank that rises beyond the edge lifts the rail a little with it.
      const foot = Math.max(s.edge, Math.min(s.ground, s.edge + 0.5));
      return { s, foot, p: raise(path.radius, s.at, foot) };
    };
    const rib = (i: number) => {
      const a = line(Math.floor(i)), f = i - Math.floor(i);
      let p = a.p, foot = a.foot, ground = a.s.ground;
      const before = line(Math.floor(i) - (f ? 0 : 1)).p, after = line(Math.floor(i) + 1).p;
      if (f) {
        const b = line(Math.floor(i) + 1);
        p = addScaled(a.p, sub(b.p, a.p), f);
        foot += (b.foot - foot) * f;
        ground += (b.s.ground - ground) * f;
      }
      const along = normalize(sub(after, before));
      let inward = normalize(cross(a.s.up, along));
      if (dot(inward, a.s.out) > 0) inward = [-inward[0], -inward[1], -inward[2]];
      let above = cross(along, inward);
      if (dot(above, a.s.up) < 0) above = [-above[0], -above[1], -above[2]];
      return { s: a.s, p, foot, ground, along, inward, above, centre: centreAt(i) };
    };

    const beam = (i: number): number => {
      const r = rib(i);
      const middle = addScaled(r.p, r.s.up, r.centre);
      const height = r.centre + r.foot - r.ground;
      const at = (u: number, v: number, nu: number, nv: number): number => vertex(
        addScaled(addScaled(middle, r.inward, u), r.above, v), v, i * SPACING,
        addScaled([r.inward[0] * nu, r.inward[1] * nu, r.inward[2] * nu], r.above, nv), BEAM, height + v);
      const start = vertices.length / VERTEX;
      for (const face of [1, -1]) W.forEach(([u, v], k) => at(u + face * SHEET, v, face * W_NORMALS[k][0], face * W_NORMALS[k][1]));
      for (const k of [0, W.length - 1]) for (const face of [1, -1]) at(W[k][0] + face * SHEET, W[k][1], 0, k ? -1 : 1);
      return start;
    };
    const post = (i: number): void => {
      const r = rib(i);
      if (r.centre < 0.15) return;
      const bottom = Math.max(-2, Math.min(r.ground, r.s.edge) - r.foot - 0.15), top = r.centre + 0.15;
      const corner = (u: number, a: number, y: number): MVec3 => addScaled(addScaled(addScaled(r.p, r.inward, u), r.along, a), r.s.up, y);
      const face = (n: MVec3, u0: number, a0: number, u1: number, a1: number): void => {
        const q = [[u0, a0, bottom], [u1, a1, bottom], [u0, a0, top], [u1, a1, top]].map(([u, a, y]) =>
          vertex(corner(u, a, y), u + a, i * SPACING, n, POST, y + r.foot - r.ground));
        quad(solid, q[0], q[1], q[2], q[3]);
      };
      const front = -SHEET - 0.001, back = front - 0.09, w = 0.032;
      const minus = (v: MVec3): MVec3 => [-v[0], -v[1], -v[2]];
      face(r.inward, front, -w, front, w);
      face(minus(r.inward), back, w, back, -w);
      face(r.along, front, w, back, w);
      face(minus(r.along), back, -w, front, -w);
      const cap = [[front, -w], [front, w], [back, -w], [back, w]].map(([u, a]) => vertex(corner(u, a, top), u, i * SPACING, r.s.up, POST, top + r.foot - r.ground));
      quad(solid, cap[0], cap[1], cap[2], cap[3]);
    };
    /** Darkness on the ground under the rail, and the beam's sun shadow, which roads.wgsl casts. */
    const shade = (i: number): number => {
      const r = rib(i);
      const strength = Math.max(0, Math.min(1, (r.centre - BURIED) / (CENTRE - BURIED)));
      const start = vertices.length / VERTEX;
      const flat = (u: number, y: number): MVec3 => raise(path.radius, addScaled(r.s.at, r.inward, u), y + 0.025);
      vertex(flat(0.25, r.s.edge), -1, strength, r.s.up, CONTACT, 0);
      vertex(flat(-0.05, r.ground), 0, strength, r.s.up, CONTACT, 0);
      vertex(flat(-0.4, r.ground), 1, strength, r.s.up, CONTACT, 0);
      // Positive where `inward` is to the left of `along`, seen from above.
      const turn = Math.sign(dot(cross(r.s.up, r.along), r.inward));
      for (const v of [-1, 1]) vertex(flat(0, r.s.edge), v, i * SPACING, r.along, SHADOW, Math.max(0, r.centre + v * 0.19), turn);
      return start;
    };

    const n = W.length;
    let joint: Cut | null = null;
    for (let i = first; i <= last; i++) {
      if (!has(i)) continue;
      // The last station of a mesh has its post from the next one.
      if (i < last || last === count) post(i);
      if (i === last || !has(i + 1)) continue;
      const height = (centreAt(i) + centreAt(i + 1)) / 2;
      if (height >= LOWEST) {
        const [a, b] = [rib(i), rib(i + 1)].map((r) => addScaled(r.p, r.inward, DEPTH));
        rails.push({ a, b, height: height + HALF_HEIGHT });
      }
      // Ends curve down, which takes more ribs.
      const cuts = centreAt(i) < CENTRE || centreAt(i + 1) < CENTRE ? 2 : 1;
      let a: Cut = joint?.i === i ? joint : { i, beam: beam(i), shade: shade(i) };
      for (let c = 1; c <= cuts; c++) {
        const j = i + c / cuts;
        const b: Cut = { i: j, beam: beam(j), shade: shade(j) };
        for (let k = 0; k + 1 < n; k++) {
          quad(solid, a.beam + k, a.beam + k + 1, b.beam + k, b.beam + k + 1);
          quad(solid, a.beam + n + k, a.beam + n + k + 1, b.beam + n + k, b.beam + n + k + 1);
        }
        for (const k of [2 * n, 2 * n + 2]) quad(solid, a.beam + k, a.beam + k + 1, b.beam + k, b.beam + k + 1);
        for (const [p, q] of [[0, 1], [1, 2], [3, 4]]) quad(soft, a.shade + p, a.shade + q, b.shade + p, b.shade + q);
        a = b;
      }
      joint = a;
      yield;
    }
  }
  return done();
}
