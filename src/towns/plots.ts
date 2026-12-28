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
  height(x: number, y: number): number;
}

/** Most plots a town has. */
const MOST = 100;
/** Steepest ground that is farmed. */
const ARABLE = 0.25;
/** Fields by kind, as shares that add up to 1. */
const CROPS: readonly (readonly [PlotKind, number])[] = [
  ["meadow", 0.4], ["wheat", 0.25], ["barley", 0.15], ["ploughed", 0.15], ["rapeseed", 0.05],
];
/** Metres between the points that stand for the outline's ground. */
const SAMPLE = 20;
/** Ground that gets one direction of furrows. */
const PATCH_AREA = 60_000;
/** Sides of a field: the longest, one that is cut no more, and the shortest. */
const LONG = 90;
const ENOUGH = 65;
const SHORT = 16;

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
 * Rectangles over the free land. The outline is shared out into patches, each
 * the ground nearest to its middle and with furrows one way; a rectangle over
 * each is cut again and again, so that neighbours share their sides.
 */
function patchwork(land: PlotLand, seed: number, boxes: Boxes): Field[] {
  const { outline, network } = land;
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  const samples: Point[] = [];
  for (let x = Math.min(...xs) + SAMPLE / 2; x < Math.max(...xs); x += SAMPLE) {
    for (let y = Math.min(...ys) + SAMPLE / 2; y < Math.max(...ys); y += SAMPLE) {
      if (inPolygon(outline, x, y)) samples.push([x, y]);
    }
  }
  if (samples.length === 0) return [];
  // Middles of the patches: each the furthest from those before.
  const count = Math.max(1, Math.min(12, Math.round((samples.length * SAMPLE * SAMPLE) / PATCH_AREA)));
  const middles: Point[] = [samples[mix(seed, 11) % samples.length]!];
  const far = samples.map(() => Infinity);
  while (middles.length < count) {
    const [mx, my] = middles[middles.length - 1]!;
    let next = 0;
    samples.forEach(([x, y], i) => {
      far[i] = Math.min(far[i]!, (x - mx) ** 2 + (y - my) ** 2);
      if (far[i]! > far[next]!) next = i;
    });
    middles.push(samples[next]!);
  }
  const patchOf = (x: number, y: number): number => {
    let best = 0, least = Infinity;
    middles.forEach(([mx, my], i) => {
      const d = (x - mx) ** 2 + (y - my) ** 2;
      if (d < least) {
        best = i;
        least = d;
      }
    });
    return best;
  };

  const fields: Field[] = [];
  middles.forEach(([mx, my], patch) => {
    // Along the nearest street, or else along the slope's contour.
    const near = network.nearest(mx, my, 150);
    let yaw: number;
    if (near) {
      const { tx, ty } = near.line.at(near.s);
      yaw = Math.atan2(ty, tx);
    } else {
      yaw = Math.atan2(land.height(mx, my + 10) - land.height(mx, my - 10), land.height(mx + 10, my) - land.height(mx - 10, my)) + Math.PI / 2;
    }
    const cos = Math.cos(yaw), sin = Math.sin(yaw);

    const free = (b: Box): boolean => {
      // The patch is convex: a box with its corners in it is all in it.
      if (!edges(b).every((e) => patchOf(e.x, e.y) === patch) || !inPolygon(outline, b.x, b.y)) return false;
      if (outline.some((a, i) => {
        const c = outline[(i + 1) % outline.length]!;
        return reaches(b, a[0], a[1], c[0], c[1], 1);
      })) return false;
      const r = radiusOf(b) + 1;
      return !boxes.some(b.x - r, b.y - r, b.x + r, b.y + r, (o) => overlap(b, o, 1))
        && !network.touches(b, 1.5)
        && everywhere(b, 12, (x, y) => land.dry(x, y) && !(land.slope(x, y) > ARABLE));
    };

    // In the patch's own axes: a along the yaw, b to its left.
    const cut = (a0: number, a1: number, b0: number, b1: number, hash: number): void => {
      const along = a1 - a0, across = b1 - b0, long = Math.max(along, across);
      if (Math.min(along, across) < SHORT) return;
      if (long <= LONG) {
        const a = (a0 + a1) / 2, b = (b0 + b1) / 2;
        const x = a * cos - b * sin, y = a * sin + b * cos;
        // Furrows run along the longer side.
        const piece = along >= across ? box(x, y, yaw, across, along, 0) : box(x, y, yaw + Math.PI / 2, along, across, 0);
        const open = free(piece);
        if (open && (long <= ENOUGH || unit(hash, 1) < 0.5)) {
          fields.push({ box: piece, seed: mix(hash, 2), kind: "meadow" });
          return;
        }
        if (!open && long < 2 * SHORT) return;
      }
      const t = 0.42 + 0.16 * unit(hash, 3);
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
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of samples) {
      if (patchOf(x, y) !== patch) continue;
      const a = x * cos + y * sin, b = y * cos - x * sin;
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    cut(a0 - SAMPLE / 2, a1 + SAMPLE / 2, b0 - SAMPLE / 2, b1 + SAMPLE / 2, mix(seed, 100 + patch));
  });
  return fields;
}

/** A share of the fields, in clumps: those where a slow noise is lowest. */
function farmed(fields: readonly Field[], share: number, seed: number): Field[] {
  const noise = ({ x, y }: Box): number => {
    const gx = x / 170, gy = y / 170, i = Math.floor(gx), j = Math.floor(gy), u = gx - i, v = gy - j;
    const at = (di: number, dj: number): number => unit(mix(mix(seed, i + di), j + dj), 7);
    return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
  };
  return fields.map((field) => [noise(field.box), field] as const).sort((a, b) => a[0] - b[0])
    .slice(0, Math.round(clamp(share) * fields.length)).map(([, field]) => field);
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

  const run = (side: Segment, kind: Border["kind"]): void => {
    for (const [a, b] of uncovered(side, there)) {
      lines.push({ side: { x: side.x + side.dx * a, y: side.y + side.dy * a, dx: side.dx, dy: side.dy, length: b - a }, kind });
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
      edges(field.box).forEach((side, i) => {
        if (unit(field.seed, 64 + i) < 0.6) run(side, "hedge");
      });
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
  const all = settings.fields > 0 ? farmed(patchwork(land, seed, boxes), settings.fields, seed) : [];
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
