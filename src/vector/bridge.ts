/**
 * Where a road is a bridge, after Galin, Peytavie, Maréchal and Guérin 2010,
 * "Procedural generation of roads": each stretch is ground or deck, by what
 * cut and fill cost against a deck, and water is always spanned. A deck's
 * profile keeps a clearance above the water and leaves the ground alone.
 *
 * All arrays are per point of a road's polyline; `u` is metres along it.
 */

/** Water narrower than this is forded, not bridged, metres. */
export const STREAM = 8;
/** A deck reaches at least this far past the water on each side, metres. */
const END = 8;
/** Top of the road to the underside of the girders, metres, as src/roads/bridge.ts draws them. */
export const DECK_DEPTH = 0.9;
/** Free height under the girders over water, for boats and floods: a tenth of a river's width, within these. */
export const MIN_CLEARANCE = 2;
export const MAX_CLEARANCE = 5;
/** The same over lakes and the sea, whose width says nothing about their boats. */
export const OPEN_CLEARANCE = 3;
/** Radius of the crest where an approach reaches a deck over water, metres: unfelt at road speed. */
const CREST_RADIUS = 1500;
/** Over this much air beneath it, trees stand under a deck unharmed, metres. */
const TALL = 30;
/** Costs in cubic metres of earth: a square metre of deck, one of elevation under it on supports, an abutment. */
const DECK = 12;
const SUPPORT = 2;
const ABUTMENT = 600;
/**
 * Longest dip one deck is tried over, metres; on average a dip must be this
 * deep and this share of its length, or the road goes down into it.
 */
const MAX_DIP = 800;
const MIN_DEPTH = 2;
const MIN_STEEP = 1 / 30;
/** Distance to each side over which a profile near a deck is averaged, twice, to round its bends. */
const SOFTEN = 40;
const SOFTEN_REACH = 150;

/** Inland water under each point: its surface or NaN, and the river's width, Infinity for a lake. */
export interface Waters {
  readonly level: Float64Array;
  readonly width: Float64Array;
}

/** Points that are on a deck, and the least height a deck over water may have there, NaN elsewhere. */
export interface Spans {
  readonly on: Uint8Array;
  readonly floor: Float64Array;
}

/**
 * The decks over water. `raw` is the land under each point, below 0 in the
 * sea; `keep` marks points that must stay on the ground; `all` spans streams too.
 */
export function overWater(u: ArrayLike<number>, water: Waters, raw: ArrayLike<number>, keep: Uint8Array, all: boolean): Spans {
  const n = u.length;
  const on = new Uint8Array(n), floor = new Float64Array(n).fill(NaN);
  const level = (i: number): number => (!Number.isNaN(water.level[i]) ? water.level[i] : raw[i] < 0 ? 0 : NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(level(i)) || keep[i]) continue;
    let last = i, top = level(i), river = 0, open = false;
    for (let k = i; k < n && !Number.isNaN(level(k)) && !keep[k]; k++) {
      last = k;
      top = Math.max(top, level(k));
      if (Number.isNaN(water.level[k]) || water.width[k] === Infinity) open = true;
      else river = Math.max(river, water.width[k]);
    }
    if (all || river >= STREAM || (open && u[last] - u[i] >= STREAM)) {
      const clearance = open ? OPEN_CLEARANCE : Math.max(MIN_CLEARANCE, Math.min(MAX_CLEARANCE, river / 10));
      let from = i, to = last;
      while (from > 0 && !keep[from - 1] && u[i] - u[from] < END) from--;
      while (to < n - 1 && !keep[to + 1] && u[to] - u[last] < END) to++;
      for (let k = from; k <= to; k++) {
        on[k] = 1;
        floor[k] = Math.max(floor[k] || -Infinity, top + clearance + DECK_DEPTH);
      }
    }
    i = last;
  }
  return { on, floor };
}

/**
 * Carries a deck over water too narrow to need one where the road could not
 * come down to ford it and climb back to the deck's floor beside it.
 */
export function overFords(u: ArrayLike<number>, water: Waters, spans: Spans, keep: Uint8Array, grade: number): void {
  const { on, floor } = spans;
  const n = u.length;
  for (let i = 0; i < n; i++) {
    const level = water.level[i];
    if (on[i] || keep[i] || Number.isNaN(level) || floorAt(u, floor, i, grade) - level < 1) continue;
    let j = -1;
    for (let k = 0; k < n; k++) if (!Number.isNaN(floor[k]) && (j < 0 || Math.abs(u[k] - u[i]) < Math.abs(u[j] - u[i]))) j = k;
    let from = Math.min(i, j), to = Math.max(i, j);
    if (keep.subarray(from, to).includes(1)) continue;
    while (from > 0 && !keep[from - 1] && u[i] - u[from] < END) from--;
    while (to < n - 1 && !keep[to + 1] && u[to] - u[i] < END) to++;
    on.fill(1, from, to + 1);
    floor[i] = level + MIN_CLEARANCE + DECK_DEPTH;
  }
}

/**
 * Adds to `on` the dips that a deck spans for less than an embankment to the
 * same height would take: the split of the road into ground and straight decks
 * from rim to rim, no steeper than `grade`, that saves the most.
 */
export function overDips(u: ArrayLike<number>, raw: ArrayLike<number>, width: number, grade: number, on: Uint8Array, keep: Uint8Array): void {
  const n = u.length;
  const wide = width + 2;
  const saved = new Float64Array(n), from = new Int32Array(n).fill(-1);
  /** Integrals up to each point of the land, of its square and of it times the distance. */
  const land = new Float64Array(n), square = new Float64Array(n), moment = new Float64Array(n);
  for (let k = 1; k < n; k++) {
    const half = (u[k] - u[k - 1]) / 2;
    land[k] = land[k - 1] + (raw[k] + raw[k - 1]) * half;
    square[k] = square[k - 1] + (raw[k] ** 2 + raw[k - 1] ** 2) * half;
    moment[k] = moment[k - 1] + (raw[k] * u[k] + raw[k - 1] * u[k - 1]) * half;
    saved[k] = saved[k - 1];
    if (keep[k]) continue;
    // Back from k: a chord clears the land between if it is no steeper than the shallowest sight down to it.
    let sight = Infinity;
    for (let j = k - 1; j >= 0 && !keep[j] && u[k] - u[j] <= MAX_DIP; j--) {
      const span = u[k] - u[j];
      const slope = (raw[k] - raw[j]) / span;
      const clears = slope <= sight && Math.abs(slope) <= grade;
      sight = Math.min(sight, slope);
      if (!clears) continue;
      const za = raw[j], area = land[k] - land[j];
      // The air between chord and land, and its square, which an embankment's sides fill.
      const air = ((za + raw[k]) / 2) * span - area;
      if (air < Math.max(MIN_DEPTH, MIN_STEEP * span) * span) continue;
      const under = za * area + slope * (moment[k] - moment[j] - u[j] * area);
      const squared = span * (za * za + za * slope * span + (slope * span) ** 2 / 3) - 2 * under + square[k] - square[j];
      const gain = saved[j] + wide * air + 1.5 * squared - (2 * ABUTMENT + DECK * wide * span + SUPPORT * air);
      if (gain > saved[k]) {
        saved[k] = gain;
        from[k] = j;
      }
    }
  }
  for (let k = n - 1; k > 0; k--) {
    if (from[k] < 0) continue;
    on.fill(1, from[k], k + 1);
    k = from[k] + 1;
  }
}

/** The runs of points on a deck, as first and last. */
function runs(on: Uint8Array): [number, number][] {
  const found: [number, number][] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i]) continue;
    const first = i;
    while (on[i + 1]) i++;
    found.push([first, i]);
  }
  return found;
}

/** The land a profile starts from, with each deck's stretch replaced by a line from rim to rim, over any floor. */
export function deckLine(u: ArrayLike<number>, raw: ArrayLike<number>, ground: readonly number[], spans: Spans): number[] {
  const line = [...ground];
  const rim = (i: number): number => Math.max(raw[i], spans.floor[i] || -Infinity);
  for (const [a, b] of runs(spans.on)) {
    const za = rim(a), zb = rim(b);
    for (let i = a; i <= b; i++) {
      line[i] = Math.max(za + ((zb - za) * (u[i] - u[a])) / (u[b] - u[a] || 1), spans.floor[i] || -Infinity, raw[i]);
    }
  }
  return line;
}

/**
 * The least height at point `i` that lets the road reach the floors of all
 * decks: over each, a crest of CREST_RADIUS that steepens to `grade`.
 */
export function floorAt(u: ArrayLike<number>, floor: ArrayLike<number>, i: number, grade: number): number {
  const turn = grade * CREST_RADIUS;
  let most = -Infinity;
  for (let j = 0; j < u.length; j++) {
    if (Number.isNaN(floor[j])) continue;
    const d = Math.abs(u[i] - u[j]);
    most = Math.max(most, floor[j] - (d < turn ? (d * d) / (2 * CREST_RADIUS) : grade * (d - turn / 2)));
  }
  return most;
}

/**
 * Brings a solved profile `z` to its decks: none below `line`, bends near them
 * rounded, approaches up to the water's floors. Points with a `fixed` level keep it.
 */
export function settle(
  u: ArrayLike<number>, raw: ArrayLike<number>, line: readonly number[], spans: Spans, fixed: ArrayLike<number>, grade: number, z: Float64Array,
): void {
  const n = u.length;
  const { on, floor } = spans;
  const near = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!on[i]) continue;
    z[i] = Number.isNaN(fixed[i]) ? Math.max(z[i], line[i]) : z[i];
    for (let j = i; j >= 0 && u[i] - u[j] <= SOFTEN_REACH; j--) near[j] = 1;
    for (let j = i; j < n && u[j] - u[i] <= SOFTEN_REACH; j++) near[j] = 1;
  }
  for (let pass = 0; pass < 2; pass++) {
    const was = z.slice();
    for (let i = 1; i + 1 < n; i++) {
      if (!near[i] || !Number.isNaN(fixed[i])) continue;
      const half = Math.min(SOFTEN, u[i], u[n - 1] - u[i]) + 1e-3;
      let sum = was[i], count = 1;
      for (let j = i - 1; j >= 0 && u[i] - u[j] <= half; j--, count++) sum += was[j];
      for (let j = i + 1; j < n && u[j] - u[i] <= half; j++, count++) sum += was[j];
      z[i] = sum / count;
    }
  }
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(fixed[i])) continue;
    z[i] = Math.max(z[i], floorAt(u, floor, i, grade));
    // No deck lies in the ground.
    if (on[i]) z[i] = Math.max(z[i], raw[i]);
  }
}

/** Ends a deck where its road meets the ground, and carries it on where the fill beside it would stand high. */
export function trim(u: ArrayLike<number>, raw: ArrayLike<number>, z: ArrayLike<number>, spans: Spans, keep: Uint8Array): void {
  const { on, floor } = spans;
  const n = u.length;
  const grounded = (i: number): boolean => Number.isNaN(floor[i]) && z[i] - raw[i] < 0.6;
  for (let [a, b] of runs(on)) {
    // A deck that runs to the end of its curve may go on in the next.
    while (a > 0 && a < b && grounded(a) && grounded(a + 1)) on[a++] = 0;
    while (b < n - 1 && a < b && grounded(b) && grounded(b - 1)) on[b--] = 0;
    while (a > 0 && !keep[a - 1] && z[a - 1] - raw[a - 1] > 4) on[--a] = 1;
    while (b < n - 1 && !keep[b + 1] && z[b + 1] - raw[b + 1] > 4) on[++b] = 1;
    if (a === b) on[a] = 0;
  }
}

/** Per segment: 0 on the ground, 1 on a deck, 2 on one high enough for trees beneath. */
export function deckSegments(raw: ArrayLike<number>, z: ArrayLike<number>, on: Uint8Array): Uint8Array | undefined {
  let any = false;
  const deck = new Uint8Array(on.length);
  for (let i = 0; i + 1 < on.length; i++) {
    if (!on[i] || !on[i + 1]) continue;
    deck[i] = Math.min(z[i] - raw[i], z[i + 1] - raw[i + 1]) > TALL ? 2 : 1;
    any = true;
  }
  return any ? deck : undefined;
}
