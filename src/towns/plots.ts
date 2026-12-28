/**
 * Yards round the houses, a patchwork of fields in the free land of the
 * outline, and the fences and hedges along their sides. Worked out once the
 * streets and buildings stand. See docs/design/towns-growth.md.
 */
import { box, Boxes, clamp, inPolygon, mix, overlap, radiusOf, reaches, unit, type Box, type Network } from "./paths.ts";
import { PLOTS, type Border, type GrowthSettings, type Lot, type Plot, type PlotKind, type Point } from "./types.ts";

export interface PlotLand {
  readonly outline: readonly Point[];
  /** Streets and the roads that were there. */
  readonly network: Network;
  /** The buildings that stand, a farm's together. */
  readonly groups: readonly (readonly Lot[])[];
  /** Other ground that is spoken for: the green, other towns' buildings. */
  readonly taken: readonly Pick<Lot, "x" | "y" | "yaw" | "width" | "depth">[];
  /** Far enough from water, and high enough above it. */
  dry(x: number, y: number): boolean;
  slope(x: number, y: number): number;
}

/** Most plots a town has. */
const MOST = 124;
/** Steepest ground that is farmed. */
const ARABLE = 0.25;
/** Fields by kind, as shares that add up to 1. */
const CROPS: readonly (readonly [PlotKind, number])[] = [
  ["meadow", 0.4], ["wheat", 0.25], ["barley", 0.15], ["ploughed", 0.15], ["rapeseed", 0.05],
];
/** Sides of a field: the longest, and about the shortest where something is in the way. */
const LONG = 110;
const SHORT = 16;
/** Square metres under which two neighbouring fields are made one. */
const SMALL = 4000;

/** A yard as it grows, in its house's axes: from u0 to u1 across, from v0 to v1 towards the street. */
interface Yard {
  readonly home: Box;
  readonly own: ReadonlySet<Box>;
  readonly seed: number;
  readonly farm: boolean;
  /** u0, u1, v0, v1: now, and as wished. */
  readonly sides: number[];
  readonly wish: readonly number[];
  readonly done: boolean[];
  rect: Box;
}

interface Field {
  readonly box: Box;
  readonly seed: number;
  kind: PlotKind;
}

interface Segment {
  readonly x: number;
  readonly y: number;
  /** Unit direction and length. */
  readonly dx: number;
  readonly dy: number;
  readonly length: number;
}

const rectIn = (home: Box, [u0, u1, v0, v1]: readonly number[]): Box => {
  const u = (u0! + u1!) / 2, v = (v0! + v1!) / 2;
  return box(home.x + home.fx * v - home.fy * u, home.y + home.fy * v + home.fx * u, home.yaw, u1! - u0!, v1! - v0!, 0);
};

/** Its sides, counterclockwise from the front. */
function edges(b: Box): Segment[] {
  const { x, y, fx, fy, width: w, depth: d } = b;
  const at = (u: number, v: number, dx: number, dy: number, length: number): Segment =>
    ({ x: x + fx * v - fy * u, y: y + fy * v + fx * u, dx, dy, length });
  return [
    at(-w / 2, d / 2, -fy, fx, w),
    at(w / 2, d / 2, -fx, -fy, d),
    at(w / 2, -d / 2, fy, -fx, w),
    at(-w / 2, -d / 2, fx, fy, d),
  ];
}

/** Whether all of a lattice over the box, at most `step` apart, passes. */
function everywhere(b: Box, step: number, test: (x: number, y: number) => boolean): boolean {
  const across = Math.ceil(b.width / step), ahead = Math.ceil(b.depth / step);
  for (let i = 0; i <= across; i++) {
    const u = (i / across - 0.5) * b.width;
    for (let j = 0; j <= ahead; j++) {
      const v = (j / ahead - 0.5) * b.depth;
      if (!test(b.x + b.fx * v - b.fy * u, b.y + b.fy * v + b.fx * u)) return false;
    }
  }
  return true;
}

/** A yard for a share of the houses, grown side by side with its neighbours' until something is in the way. */
function yards(land: PlotLand, settings: GrowthSettings, boxes: Boxes, buildings: readonly Box[][]): Yard[] {
  const out: Yard[] = [];
  const clear = (rect: Box, own: ReadonlySet<Box>, self: Yard | null): boolean => {
    const r = radiusOf(rect);
    return !boxes.some(rect.x - r, rect.y - r, rect.x + r, rect.y + r, (o) => !own.has(o) && overlap(rect, o, 0))
      && !out.some((o) => o !== self && overlap(rect, o.rect, 0))
      && !land.network.touches(rect, 1)
      && everywhere(rect, 6, (x, y) => land.dry(x, y));
  };
  land.groups.forEach((group, g) => {
    const lot = group[0]!;
    if ((lot.kind !== "house" && lot.kind !== "large") || unit(lot.seed, 31) >= settings.yards) return;
    const members = buildings[g]!, home = members[0]!, own = new Set(members);
    const farm = members.length > 1;
    const hu = home.width / 2, hv = home.depth / 2;
    let sides = [-hu, hu, -hv, hv];
    let wish: number[];
    if (farm) {
      // Round all its buildings, then out to about 35 by 45 m.
      const around = [...sides];
      for (const b of members) {
        for (const side of edges(b)) {
          const dx = side.x - home.x, dy = side.y - home.y;
          const u = dy * home.fx - dx * home.fy, v = dx * home.fx + dy * home.fy;
          around[0] = Math.min(around[0]!, u);
          around[1] = Math.max(around[1]!, u);
          around[2] = Math.min(around[2]!, v);
          around[3] = Math.max(around[3]!, v);
        }
      }
      const middle = (around[0]! + around[1]!) / 2, half = Math.max(35, around[1]! - around[0]! + 6) / 2;
      const front = hv + 9;
      wish = [middle - half, middle + half, Math.min(front - 45, around[2]! - 3), front];
      if (clear(rectIn(home, around), own, null)) sides = around;
    } else {
      const past = (k: number): number => hu + 4 + 4 * unit(lot.seed, k);
      wish = [-past(33), past(34), -hv - 10 - 8 * unit(lot.seed, 35), hv + 9];
    }
    out.push({ home, own, seed: lot.seed, farm, sides, wish, done: [false, false, false, false], rect: rectIn(home, sides) });
  });
  for (let growing = true; growing;) {
    growing = false;
    for (const yard of out) {
      for (let k = 0; k < 4; k++) {
        if (yard.done[k]) continue;
        const sides = [...yard.sides];
        const to = yard.wish[k]!;
        sides[k] = k % 2 === 0 ? Math.max(to, sides[k]! - 1) : Math.min(to, sides[k]! + 1);
        const rect = rectIn(yard.home, sides);
        if (sides[k] !== yard.sides[k] && clear(rect, yard.own, yard)) {
          yard.sides[k] = sides[k]!;
          yard.rect = rect;
          growing = true;
        } else {
          yard.done[k] = true;
        }
      }
    }
  }
  return out.filter((y) => y.rect.width * y.rect.depth >= 1.5 * y.home.width * y.home.depth);
}

/**
 * The direction of the town's fields: that of the street with most length in
 * the outline, or else of the longer axis of the outline.
 */
function direction({ outline, network }: PlotLand): number {
  let yaw = 0, longest = 0;
  for (const { points: p, gone } of network.lines) {
    if (gone) continue;
    // Angles doubled, so that a line counts the same both ways.
    let length = 0, c = 0, s = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = p[i + 2]! - p[i]!, dy = p[i + 3]! - p[i + 1]!;
      const d = Math.hypot(dx, dy);
      if (d === 0 || !inPolygon(outline, p[i]! + dx / 2, p[i + 1]! + dy / 2)) continue;
      length += d;
      c += (dx * dx - dy * dy) / d;
      s += (2 * dx * dy) / d;
    }
    if (length > longest) {
      longest = length;
      yaw = Math.atan2(s, c) / 2;
    }
  }
  if (longest > 0) return yaw;
  // The side along which the rectangle around the outline is smallest.
  let least = Infinity;
  outline.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length]!;
    const angle = Math.atan2(ny - y, nx - x), cos = Math.cos(angle), sin = Math.sin(angle);
    const a = outline.map((p) => p[0] * cos + p[1] * sin), b = outline.map((p) => p[1] * cos - p[0] * sin);
    const area = (Math.max(...a) - Math.min(...a)) * (Math.max(...b) - Math.min(...b));
    if (area < least) {
      least = area;
      yaw = angle;
    }
  });
  return yaw;
}

/**
 * One patchwork over the free land: the rectangle around the outline is cut
 * again and again, so that neighbours share their sides, and further where
 * something is in the way. Of the fields, a share is kept: large ones near the
 * middle first.
 */
function patchwork(land: PlotLand, seed: number, boxes: Boxes, share: number): Field[] {
  const { outline, network } = land;
  const yaw = direction(land), cos = Math.cos(yaw), sin = Math.sin(yaw);
  /** A field in the patchwork's own axes: a along the yaw, b to its left. */
  interface Piece {
    a0: number;
    a1: number;
    b0: number;
    b1: number;
    readonly seed: number;
  }
  const boxOf = ({ a0, a1, b0, b1 }: Piece): Box => {
    const along = a1 - a0, across = b1 - b0, a = (a0 + a1) / 2, b = (b0 + b1) / 2;
    const x = a * cos - b * sin, y = a * sin + b * cos;
    // Furrows run along the longer side.
    return along >= across ? box(x, y, yaw, across, along, 0) : box(x, y, yaw + Math.PI / 2, along, across, 0);
  };
  const atEdge = (b: Box, room: number): boolean => outline.some((a, i) => {
    const c = outline[(i + 1) % outline.length]!;
    return reaches(b, a[0], a[1], c[0], c[1], room);
  });
  const free = (b: Box): boolean => {
    const r = radiusOf(b) + 1;
    return !boxes.some(b.x - r, b.y - r, b.x + r, b.y + r, (o) => overlap(b, o, 1))
      && !network.touches(b, 1.5)
      && everywhere(b, 12, (x, y) => land.dry(x, y) && !(land.slope(x, y) > ARABLE));
  };

  const pieces: Piece[] = [];
  const cut = (a0: number, a1: number, b0: number, b1: number, hash: number): void => {
    const along = a1 - a0, across = b1 - b0, long = Math.max(along, across);
    if (long <= LONG) {
      const piece = { a0, a1, b0, b1, seed: mix(hash, 2) };
      const b = boxOf(piece);
      const inside = inPolygon(outline, b.x, b.y);
      if (inside && !atEdge(b, 1) && free(b)) {
        pieces.push(piece);
        return;
      }
      if (long < 2 * SHORT || (!inside && !atEdge(b, 0))) return;
    }
    const t = 0.4 + 0.2 * unit(hash, 3);
    if (along >= across) {
      const at = a0 + along * t;
      cut(a0, at, b0, b1, mix(hash, 4));
      cut(at, a1, b0, b1, mix(hash, 5));
    } else {
      const at = b0 + across * t;
      cut(a0, a1, b0, at, mix(hash, 4));
      cut(a0, a1, at, b1, mix(hash, 5));
    }
  };
  const a = outline.map((p) => p[0] * cos + p[1] * sin), b = outline.map((p) => p[1] * cos - p[0] * sin);
  const a0 = Math.min(...a), a1 = Math.max(...a), b0 = Math.min(...b), b1 = Math.max(...b);
  cut(a0, a1, b0, b1, mix(seed, 100));

  // Two small neighbours with a whole side in common become one.
  const area = (p: Piece): number => (p.a1 - p.a0) * (p.b1 - p.b0);
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]!;
    if (area(p) >= SMALL) continue;
    for (let j = i + 1; j < pieces.length; j++) {
      const q = pieces[j]!;
      if (area(q) >= SMALL) continue;
      const inRow = p.b0 === q.b0 && p.b1 === q.b1 && (p.a1 === q.a0 || q.a1 === p.a0);
      const inColumn = p.a0 === q.a0 && p.a1 === q.a1 && (p.b1 === q.b0 || q.b1 === p.b0);
      const c0 = Math.min(p.a0, q.a0), c1 = Math.max(p.a1, q.a1), d0 = Math.min(p.b0, q.b0), d1 = Math.max(p.b1, q.b1);
      if ((!inRow && !inColumn) || Math.max(c1 - c0, d1 - d0) > LONG) continue;
      Object.assign(p, { a0: c0, a1: c1, b0: d0, b1: d1 });
      pieces.splice(j, 1);
      break;
    }
  }

  // Far from the middle and small are left out first.
  const radius = Math.hypot(a1 - a0, b1 - b0) / 2;
  const rank = (p: Piece): number =>
    Math.hypot((p.a0 + p.a1 - a0 - a1) / 2, (p.b0 + p.b1 - b0 - b1) / 2) / radius - Math.sqrt(area(p)) / (2 * LONG);
  return pieces.sort((p, q) => rank(p) - rank(q))
    .slice(0, Math.round(clamp(share) * pieces.length))
    .map((p) => ({ box: boxOf(p), seed: p.seed, kind: "meadow" }));
}

/** Gives each field a crop, another than its neighbours' where the draws allow. */
function sow(fields: readonly Field[]): void {
  fields.forEach((field, i) => {
    const beside = new Set<PlotKind>();
    for (let j = 0; j < i; j++) if (overlap(field.box, fields[j]!.box, 3)) beside.add(fields[j]!.kind);
    for (let draw = 0; draw < 6; draw++) {
      let left = unit(field.seed, 50 + draw);
      field.kind = (CROPS.find(([, share]) => (left -= share) < 0) ?? CROPS[0]!)[0];
      if (!beside.has(field.kind)) return;
    }
  });
}

/** The parts of a segment that no line in `there` already runs along, as [from, to] along it. */
function uncovered(s: Segment, there: readonly Segment[]): [number, number][] {
  let parts: [number, number][] = [[0, s.length]];
  for (const o of there) {
    if (Math.abs(s.dx * o.dy - s.dy * o.dx) > 0.15) continue;
    const ax = o.x - s.x, ay = o.y - s.y, bx = ax + o.dx * o.length, by = ay + o.dy * o.length;
    const ta = ax * s.dx + ay * s.dy, tb = bx * s.dx + by * s.dy;
    const from = Math.max(0, Math.min(ta, tb)), to = Math.min(s.length, Math.max(ta, tb));
    if (to <= from) continue;
    // How far to the side it is, in the middle of what they share.
    const oa = ay * s.dx - ax * s.dy, ob = by * s.dx - bx * s.dy;
    if (Math.abs(oa + ((ob - oa) * ((from + to) / 2 - ta)) / (tb - ta)) > 1.5) continue;
    parts = parts.flatMap(([a, b]): [number, number][] => {
      if (to <= a || from >= b) return [[a, b]];
      const rest: [number, number][] = [];
      if (from > a) rest.push([a, from]);
      if (to < b) rest.push([to, b]);
      return rest;
    });
  }
  return parts;
}

/** Fences and hedges along the plots' sides, each line once, with gates. */
function enclose(land: PlotLand, settings: GrowthSettings, boxes: Boxes, homes: readonly Yard[], fields: readonly Field[]): Border[] {
  if (settings.borders === "none") return [];
  const fences = settings.borders !== "hedges", hedges = settings.borders !== "fences";
  const lines: { readonly side: Segment; readonly kind: Border["kind"] }[] = [];
  // Gates and the lines so far: nothing more is put along these.
  const there: Segment[] = [];
  const gate = (side: Segment, at: number, width: number): void => {
    const from = Math.max(0, Math.min(side.length - width, at - width / 2));
    there.push({ x: side.x + side.dx * from, y: side.y + side.dy * from, dx: side.dx, dy: side.dy, length: width });
  };
  for (const { rect, home, farm } of homes) {
    // Before the door: the front runs from the house's right to its left.
    const front = edges(rect)[0]!;
    gate(front, (home.x - front.x) * front.dx + (home.y - front.y) * front.dy, farm ? 4 : 1.5);
  }
  for (const { box: b, seed } of fields) {
    const side = edges(b)[mix(seed, 60) % 4]!;
    gate(side, side.length * (0.2 + 0.6 * unit(seed, 61)), 4);
  }

  // With no kind, the side stays open for good.
  const run = (side: Segment, kind: Border["kind"] | null): void => {
    if (kind) {
      for (const [a, b] of uncovered(side, there)) {
        lines.push({ side: { x: side.x + side.dx * a, y: side.y + side.dy * a, dx: side.dx, dy: side.dy, length: b - a }, kind });
      }
    }
    there.push(side);
  };
  for (const { rect, seed } of homes) {
    const kind = hedges && unit(seed, 62) < 0.3 ? "hedge" : "fence";
    for (const side of edges(rect)) run(side, kind);
  }
  // Fenced meadows first, so that a side they share keeps the fence.
  const fenced = new Set(fences ? fields.filter((f) => f.kind === "meadow" && unit(f.seed, 63) < 0.5) : []);
  for (const field of fenced) for (const side of edges(field.box)) run(side, "fence");
  if (hedges) {
    for (const field of fields) {
      if (fenced.has(field)) continue;
      // The first field along a side settles it, hedge or none.
      edges(field.box).forEach((side, i) => run(side, unit(field.seed, 64 + i) < 0.6 ? "hedge" : null));
    }
  }

  // What is left of each line between streets, buildings and water.
  const open = (x: number, y: number): boolean =>
    land.dry(x, y)
    && !boxes.some(x, y, x, y, (b) => reaches(b, x, y, x, y, 0.3))
    && !land.network.nearby(x, y, 1);
  const out: Border[] = [];
  for (const { side, kind } of lines) {
    const steps = Math.ceil(side.length);
    const at = (i: number): Point => [side.x + side.dx * ((side.length * i) / steps), side.y + side.dy * ((side.length * i) / steps)];
    let from = -1;
    for (let i = 0; i <= steps + 1; i++) {
      if (i <= steps && open(...at(i))) {
        if (from < 0) from = i;
      } else if (from >= 0) {
        if (((i - 1 - from) * side.length) / steps >= 2) out.push({ from: at(from), to: at(i - 1), kind });
        from = -1;
      }
    }
  }
  return out;
}

export function layPlots(land: PlotLand, seed: number, settings: GrowthSettings): { plots: Plot[]; borders: Border[] } {
  const boxes = new Boxes();
  const block = (b: Pick<Lot, "x" | "y" | "yaw" | "width" | "depth">): Box => {
    const made = box(b.x, b.y, b.yaw, b.width, b.depth, 0);
    boxes.add(made);
    return made;
  };
  const buildings = land.groups.map((group) => group.map(block));
  for (const b of land.taken) block(b);

  const homes = yards(land, settings, boxes, buildings).slice(0, MOST);
  for (const { rect } of homes) boxes.add(rect);
  const all = settings.fields > 0 ? patchwork(land, seed, boxes, settings.fields) : [];
  const size = (f: Field): number => f.box.width * f.box.depth;
  const fields = all.sort((a, b) => size(b) - size(a)).slice(0, MOST - homes.length);
  sow(fields);

  const plot = ({ x, y, yaw, width, depth }: Box, kind: PlotKind, hash: number): Plot => ({ x, y, yaw, width, depth, kind, seed: hash });
  const plots = [
    ...homes.map((h) => plot(h.rect, !h.farm && unit(h.seed, 32) < 0.3 ? PLOTS[1] : PLOTS[0], mix(h.seed, 3))),
    ...fields.map((f) => plot(f.box, f.kind, f.seed)),
  ];
  // Borders last, and only buildings keep them off: a yard's own lines run round it.
  const solid = new Boxes();
  for (const b of buildings.flat()) solid.add(b);
  return { plots, borders: enclose(land, settings, solid, homes, fields) };
}
