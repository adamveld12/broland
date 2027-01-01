/**
 * Features clipped to a neighbourhood, and their effect on terrain height:
 * z = b * ze + (1 - b) * zo with b combined by max (Bruneton and Neyret 2008,
 * section 5.2). `shapeHeight` must stay formula-for-formula in step with
 * src/planet/features.wgsl.
 */
import { FACE_U, MAX_LEVEL, TILE_QUADS, TILE_SPLIT, type Vec3 } from "../contracts.ts";
import { cubeDirection, faceOf, project } from "../cube.ts";
import { smoothstep } from "../planet/biomes.ts";
import { tintOf } from "../roads/profile.ts";
import { CHUNK, type AreaRecord, type CurveRecord } from "./network.ts";
import type { GroundEdges } from "./snapshot.ts";
import { PLOT, type TownGround, type VectorArea, type VectorCurve } from "./types.ts";

/** The parts of a resolved curve or area that packing needs; records qualify. */
export interface PackedCurve extends Pick<CurveRecord, "m" | "z" | "step" | "bounds" | "chunks" | "depth" | "buried" | "banks" | "deck"> {
  readonly curve: Pick<VectorCurve, "id" | "width" | "footprintWidth" | "kind" | "profile" | "minor">;
}
export interface PackedArea extends Pick<AreaRecord, "m" | "z" | "bounds" | "e1" | "e2" | "buried"> {
  readonly area: Pick<VectorArea, "id" | "island" | "bankWidth" | "height">;
}

export const MAX_AREAS = 128;
export const MAX_SEGMENTS = 2048;
/** Yards and fields that one tile holds: those of two of the fullest farmlands side by side. */
const MAX_PLOTS = 4096;
/** Bins along each side of a tile's square, by which a texel finds its plots. */
const BINS = 16;
/** Entries that the lists of all bins of a tile hold together. */
const LIST_ROOM = 32768;
/** The bins' two axes and where each list starts, and past the last where it ends. */
const INDEX_WORDS = 6 + BINS * BINS + 1;
/** Segments that curves leave free, so that no lake is lost to them. */
const AREA_ROOM = 256;
/**
 * Layout, all numbers: segment count, area count, plot count, where the plots
 * start; MAX_AREAS areas of
 * (e1, z, e2, bank, first, count, island height or 0 for a lake, set); a town's
 * clearing is such an area that shapes nothing, with -1 - its share of trees
 * kept as the height. Then segments of (a, za, b, zb,
 * half width, half footprint, depth or a road's colour, road + 2 * set + 4 * curve), followed by area edges.
 * A curve's segments lie together, and its number tells them from another's.
 * Area outlines are clipped: far outside the neighbourhood they are cut short
 * by chords, which leave the inside of the neighbourhood inside.
 * After the last segment come the towns' yards and fields, for set 0 alone as
 * they tint and do not shape: (offset of the middle, half width, axis along the
 * depth, half depth, axis across, kind in PLOTS + 16 * (seed % 1024)).
 * With any plots, their index follows: two axes of a square of BINS x BINS bins
 * about the centre, as long as a bin is narrow, so that a point's bin is
 * floor(dot with each + BINS / 2); BINS * BINS + 1 starts in the lists; then the
 * lists, of plot numbers in the order of the plots.
 */
export const STRIDE = 12;
/** How far beyond the water's edge plants still feel it, metres. */
const PLANT_REACH = 24;
/** The soft edge of a town's clearing in features.wgsl, metres. */
const CLEARING_EDGE = 15;
/** Features narrower than a sample spacing over this are left out altogether. */
export const THINNEST = 8;
/** Samples this far apart that a tile is this wide, metres, or wider, leave side streets out, which would fill it. */
const MINOR_SIDE = 776;
export const SEGMENTS_AT = 4 + MAX_AREAS * STRIDE;
export const SHAPE_WORDS = SEGMENTS_AT + (MAX_SEGMENTS + MAX_PLOTS) * STRIDE + INDEX_WORDS + LIST_ROOM;

const DIAGONAL = Math.SQRT2;
/** Vertex spacing of the finest tiles, which collision must match. */
export const finestSpacing = (radius: number): number => (2 * radius) / 2 ** MAX_LEVEL / TILE_QUADS;
/** The same spacing in cube-face units. */
const FINEST_FACE = 2 / 2 ** MAX_LEVEL / TILE_QUADS;
const LAKE_DEPTH = 6;
const LAKE_SHELF = 40;
export const ISLAND_HEIGHT = 2;
/** Metres along the ground per metre an island rises, on average; the shore is twice as steep. */
const ISLAND_RUN = 10;
/** Fall per metre of an island's side below the water. */
export const ISLAND_FALL = 0.3;

/** The constants that features.wgsl shares with this file. */
export const shapeConstants = (): string => `const shape_STRIDE = ${STRIDE}u;
const shape_SEGMENTS = ${SEGMENTS_AT}u;
const shape_BINS = ${BINS}u;
const shape_DIAGONAL = ${DIAGONAL};
const shape_LAKE_DEPTH: f32 = ${LAKE_DEPTH};
const shape_LAKE_SHELF: f32 = ${LAKE_SHELF};
const shape_ISLAND_RUN: f32 = ${ISLAND_RUN};
const shape_ISLAND_FALL = ${ISLAND_FALL};
const shape_ABUTMENT_SEAT: f32 = ${ABUTMENT_SEAT};
const shape_ABUTMENT_SLOPE: f32 = ${ABUTMENT_SLOPE};`;
/** Radius of the paved corners where roads meet, metres, as in src/roads. */
const CORNER = 6;
/**
 * The ground at a deck runs on under it this far, at the road's slope, so that
 * the filter finds no edge where the wheels cross; then it falls away over
 * ABUTMENT_SLOPE, under the abutment. Metres.
 */
const ABUTMENT_SEAT = 1.5;
const ABUTMENT_SLOPE = 3;
/** How far a deck can be walked past the pavement's edge, metres: to its guardrails. */
export const DECK_EDGE = 0.7;

/**
 * A segment's last word: 1 for a road, 2 for the parent's set, 4 times its
 * deck (see `deckSegments`), 16 times its ends and 64 times its curve. The ends
 * of a ground segment say where a deck adjoins it, before (1) and after (2);
 * those of a deck segment where the ground does.
 */
const deckOf = (flags: number): number => Math.floor(flags / 4) % 4;
const endsOf = (flags: number): number => Math.floor(flags / 16) % 4;

/** The bin and plot of every entry of the tile being packed, in the order of the plots. */
const entryBin = new Uint8Array(LIST_ROOM);
const entryPlot = new Uint16Array(LIST_ROOM);
const binEnd = new Int32Array(BINS * BINS);
let entries = 0;

/**
 * Enters a plot in every bin that it touches: the points (x, y) of the bins'
 * square, of half side `reach`, with |a x + b y - c| <= h along both of the
 * plot's axes. False if the lists are full.
 */
function enter(
  plot: number, reach: number,
  a1: number, b1: number, c1: number, h1: number,
  a2: number, b2: number, c2: number, h2: number,
): boolean {
  const side = (2 * reach) / BINS;
  // The plot's bounds along the bins' axes, then the test along its own.
  const det = a1 * b2 - b1 * a2;
  const x = (c1 * b2 - b1 * c2) / det, y = (a1 * c2 - c1 * a2) / det;
  const rx = (Math.abs(b2) * h1 + Math.abs(b1) * h2) / Math.abs(det), ry = (Math.abs(a2) * h1 + Math.abs(a1) * h2) / Math.abs(det);
  const grown1 = h1 + (side / 2) * (Math.abs(a1) + Math.abs(b1)), grown2 = h2 + (side / 2) * (Math.abs(a2) + Math.abs(b2));
  const right = Math.min(BINS - 1, Math.floor((x + rx + reach) / side)), top = Math.min(BINS - 1, Math.floor((y + ry + reach) / side));
  for (let j = Math.max(0, Math.floor((y - ry + reach) / side)); j <= top; j++) {
    const v = (j + 0.5) * side - reach;
    for (let i = Math.max(0, Math.floor((x - rx + reach) / side)); i <= right; i++) {
      const u = (i + 0.5) * side - reach;
      if (Math.abs(a1 * u + b1 * v - c1) > grown1 || Math.abs(a2 * u + b2 * v - c2) > grown2) continue;
      if (entries === LIST_ROOM) return false;
      entryBin[entries] = j * BINS + i;
      entryPlot[entries++] = plot;
    }
  }
  return true;
}

/**
 * Writes the features within `radius` of `centre` (metres on the sea-level
 * sphere), relative to it, once for each sample spacing in `spacings`. Returns
 * the number of words used, 0 when nothing is near.
 */
export function pack(
  curves: readonly PackedCurve[], areas: readonly PackedArea[],
  centre: Vec3, radius: number, spacings: readonly number[], out: Float32Array | Float64Array,
  towns: readonly TownGround[] = [],
): number {
  const [ox, oy, oz] = centre;
  let segments = 0, areaCount = 0;
  const write = (m: Float64Array, i: number, j: number, za: number, zb: number): number => {
    const at = SEGMENTS_AT + segments++ * STRIDE;
    out[at] = m[3 * i] - ox; out[at + 1] = m[3 * i + 1] - oy; out[at + 2] = m[3 * i + 2] - oz; out[at + 3] = za;
    out[at + 4] = m[3 * j] - ox; out[at + 5] = m[3 * j + 1] - oy; out[at + 6] = m[3 * j + 2] - oz; out[at + 7] = zb;
    return at;
  };

  for (let set = 0; set < spacings.length; set++) {
    const spacing = spacings[set];
    for (let curve = 0; curve < curves.length; curve++) {
      const c = curves[curve];
      const { width, footprintWidth, kind } = c.curve;
      // Too thin even to tint the ground: the tint stays visible far below the
      // carving limit, as appearance textures are finer than elevation in the paper.
      if (width < spacing / THINNEST) continue;
      // By the spacing alone, for a tile and for its parent's set, so that neighbours and levels agree.
      if (c.curve.minor && spacing * TILE_QUADS >= MINOR_SIDE) continue;
      // Coarse levels skip points; the choice depends on the spacing alone, so neighbours agree.
      const stride = 2 ** Math.max(0, Math.floor(Math.log2((1.5 * spacing) / c.step)));
      // Plants are thinned near the water, which may be past a narrow footprint.
      const banks = c.banks;
      const widest = banks ? banks.reduce((most, v) => Math.max(most, v), 0) : footprintWidth / 2;
      const reach = Math.max(widest, width / 2 + PLANT_REACH) + (DIAGONAL + 1) * spacing;
      const slack = radius + PLANT_REACH + 2.5 * spacing + stride * c.step;
      const b = c.bounds;
      if (Math.hypot(b[0] - ox, b[1] - oy, b[2] - oz) > b[3] + slack) continue;
      const last = c.m.length / 3 - 1;
      let i = 0;
      for (let chunk = 0; 4 * chunk < c.chunks.length; chunk++) {
        const end = Math.min(last, (chunk + 1) * CHUNK);
        const s = c.chunks, k = 4 * chunk;
        if (Math.hypot(s[k] - ox, s[k + 1] - oy, s[k + 2] - oz) > s[k + 3] + slack) continue;
        for (i = Math.ceil(Math.max(i, chunk * CHUNK) / stride) * stride; i < end; i += stride) {
          const j = Math.min(last, i + stride);
          const m = c.m;
          const mx = (m[3 * i] + m[3 * j]) / 2 - ox, my = (m[3 * i + 1] + m[3 * j + 1]) / 2 - oy, mz = (m[3 * i + 2] + m[3 * j + 2]) / 2 - oz;
          if (c.buried && (c.buried[i] || c.buried[j])) continue;
          if (Math.hypot(mx, my, mz) > radius + reach + (stride * c.step) / 2 || segments === MAX_SEGMENTS - AREA_ROOM) continue;
          const at = write(m, i, j, c.z[i], c.z[j]);
          out[at + 8] = width / 2;
          let side = footprintWidth / 2;
          if (banks) for (let k = i; k <= j; k++) side = Math.max(side, banks[k]);
          out[at + 9] = side;
          out[at + 10] = kind === "road" ? tintOf(c.curve.profile!) : c.depth;
          let deck = 0, ends = 0;
          if (c.deck) {
            deck = c.deck[i];
            for (let k = i + 1; k < j; k++) deck = Math.min(deck, c.deck[k]);
            const differs = (k: number): boolean => k >= 0 && k < last && (c.deck![k] === 0) === (deck !== 0);
            ends = (differs(i - 1) ? 1 : 0) + (differs(j) ? 2 : 0);
          }
          out[at + 11] = (kind === "road" ? 1 : 0) + 2 * set + 4 * deck + 16 * ends + 64 * curve;
        }
      }
    }
  }
  const curveSegments = segments;

  type Outline = Pick<PackedArea, "m" | "z" | "e1" | "e2">;
  /** The sides of the square of half side `half` about the centre that a point of an outline lies beyond. */
  const beyond = (a: Outline, i: number, half: number): number => {
    const x = a.m[3 * i] - ox, y = a.m[3 * i + 1] - oy, z = a.m[3 * i + 2] - oz;
    const u = x * a.e1[0] + y * a.e1[1] + z * a.e1[2];
    const v = x * a.e2[0] + y * a.e2[1] + z * a.e2[2];
    return (u < -half ? 1 : 0) | (u > half ? 2 : 0) | (v < -half ? 4 : 0) | (v > half ? 8 : 0);
  };
  /**
   * Writes every `step`th point of an outline, a run beyond one side of the
   * square as one chord, which crosses nothing inside it. False if out of room.
   */
  const clip = (a: Outline, step: number, half: number): boolean => {
    const n = a.m.length / 3, count = Math.ceil(n / step);
    let from = 0, to = -1, sides = beyond(a, 0, half);
    for (let k = 1; k <= count; k++) {
      const next = k === count ? 0 : k * step;
      const code = beyond(a, next, half);
      if (to >= 0) {
        if (sides & code) {
          sides &= code;
          to = next;
          continue;
        }
        if (segments === MAX_SEGMENTS) return false;
        write(a.m, from, to, a.z, a.z);
        from = to;
        sides = beyond(a, from, half);
      }
      sides &= code;
      to = next;
    }
    // A chord back to where it began: all of the outline is beyond one side.
    if (from === to) return true;
    if (segments === MAX_SEGMENTS) return false;
    write(a.m, from, to, a.z, a.z);
    return true;
  };
  /** An area entry and its clipped outline; `id` is missing for a town's clearing. */
  const enclose = (a: Outline, stride: number, half: number, bank: number, height: number, set: number, id?: number): void => {
    const n = a.m.length / 3, first = segments;
    const name = (): string => (id === undefined ? "a town's clearing" : `area ${id}`);
    // A coarser outline, should the tile be short of room.
    let step = stride;
    while (!clip(a, step, half)) {
      segments = first;
      step *= 2;
      if (step * 3 > n) {
        console.warn(`No room in a tile for the outline of ${name()}`);
        break;
      }
    }
    const count = segments - first;
    // All of it to one side: the neighbourhood is outside.
    if (count < 2) {
      segments = first;
      return;
    }
    if (areaCount === MAX_AREAS) {
      segments = first;
      console.warn(`No room in a tile for ${name()}`);
      return;
    }
    const at = 4 + areaCount++ * STRIDE;
    out[at] = a.e1[0]; out[at + 1] = a.e1[1]; out[at + 2] = a.e1[2]; out[at + 3] = a.z;
    out[at + 4] = a.e2[0]; out[at + 5] = a.e2[1]; out[at + 6] = a.e2[2]; out[at + 7] = bank;
    out[at + 8] = first; out[at + 9] = count; out[at + 10] = height; out[at + 11] = set;
  };

  for (let set = 0; set < spacings.length; set++) {
    const spacing = spacings[set];
    for (const a of areas) {
      const b = a.bounds;
      if (a.buried || b[3] - a.area.bankWidth < spacing) continue;
      if (Math.hypot(b[0] - ox, b[1] - oy, b[2] - oz) > b[3] + radius + (DIAGONAL + 1) * spacing) continue;
      const n = a.m.length / 3;
      // An island's segments may be long already: skip by their length, not by a count.
      const length = a.area.island ? Math.hypot(a.m[3] - a.m[0], a.m[4] - a.m[1], a.m[5] - a.m[2]) : 24;
      const stride = Math.max(1, Math.min(n >> 4, Math.floor((1.5 * spacing) / Math.max(length, 24))));
      const height = a.area.island ? Math.max(0.5, a.area.height ?? ISLAND_HEIGHT) : 0;
      // How far the outline is felt from either of its sides: a chord may only run further off.
      const felt = Math.max(a.area.bankWidth, LAKE_SHELF, PLANT_REACH, ISLAND_RUN * height) + (DIAGONAL + 1) * spacing;
      enclose(a, stride, radius + felt, a.area.bankWidth, height, set, a.area.id);
    }
  }
  // Last, so that no lake loses its room to a clearing.
  for (let set = 0; set < spacings.length; set++) {
    const spacing = spacings[set];
    for (const town of towns) {
      const m = town.clearing, n = m.length / 3, c = town.centre;
      if (n < 3 || town.radius < spacing) continue;
      if (Math.hypot(c[0] - ox, c[1] - oy, c[2] - oz) > town.radius + radius + (DIAGONAL + 1) * spacing) continue;
      const length = Math.hypot(m[3] - m[0], m[4] - m[1], m[5] - m[2]);
      const stride = Math.max(1, Math.min(n >> 4, Math.floor((1.5 * spacing) / Math.max(length, 24))));
      const felt = CLEARING_EDGE + (DIAGONAL + 1) * spacing;
      enclose({ m, z: 0, e1: town.e1, e2: town.e2 }, stride, radius + felt, 0, -1 - town.trees, set);
    }
  }

  const plotsAt = SEGMENTS_AT + segments * STRIDE;
  let plots = 0;
  // The bins' square lies on the plane at the centre, along the tile's cube face,
  // and reaches its corner texels with a quad to spare.
  const radial = Math.hypot(ox, oy, oz);
  const nx = ox / radial, ny = oy / radial, nz = oz / radial;
  const U = FACE_U[faceOf(nx, ny, nz)];
  const lean = U[0] * nx + U[1] * ny + U[2] * nz, unit = Math.sqrt(1 - lean * lean);
  const ux = (U[0] - lean * nx) / unit, uy = (U[1] - lean * ny) / unit, uz = (U[2] - lean * nz) / unit;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  const reach = (TILE_QUADS / 2 + 1) * DIAGONAL * spacings[0];
  // How far the ground falls below that plane within the square.
  const drop = (reach * reach) / (2 * radial);
  // No texel's filter is wider than this.
  const texel = spacings[0] / TILE_SPLIT;
  // Those narrower than half a texel are left out; should there still be too many, ever wider ones.
  for (let narrowest = texel / 2, full = true; full; narrowest *= 2) {
    plots = 0;
    entries = 0;
    full = false;
    scan: for (const town of towns) {
      const { centre: c, e1, e2, plots: data } = town;
      if (Math.hypot(c[0] - ox, c[1] - oy, c[2] - oz) > town.radius + radius) continue;
      for (let k = 0; k < data.length; k += PLOT) {
        const x = data[k], y = data[k + 1], cos = data[k + 2], sin = data[k + 3], half = data[k + 4], deep = data[k + 5];
        if (2 * Math.min(half, deep) < narrowest) continue;
        const mx = c[0] - ox + x * e1[0] + y * e2[0];
        const my = c[1] - oy + x * e1[1] + y * e2[1];
        const mz = c[2] - oz + x * e1[2] + y * e2[2];
        if (Math.hypot(mx, my, mz) > radius + Math.hypot(half, deep)) continue;
        const dx = cos * e1[0] + sin * e2[0], dy = cos * e1[1] + sin * e2[1], dz = cos * e1[2] + sin * e2[2];
        const wx = cos * e2[0] - sin * e1[0], wy = cos * e2[1] - sin * e1[1], wz = cos * e2[2] - sin * e1[2];
        const before = entries;
        const room = enter(
          plots, reach,
          ux * wx + uy * wy + uz * wz, vx * wx + vy * wy + vz * wz, mx * wx + my * wy + mz * wz,
          half + texel + drop * Math.abs(nx * wx + ny * wy + nz * wz),
          ux * dx + uy * dy + uz * dz, vx * dx + vy * dy + vz * dz, mx * dx + my * dy + mz * dz,
          deep + texel + drop * Math.abs(nx * dx + ny * dy + nz * dz),
        );
        // Beyond the square, where no texel is.
        if (room && entries === before) continue;
        if (!room || plots === MAX_PLOTS) {
          full = true;
          break scan;
        }
        const at = plotsAt + plots++ * STRIDE;
        out[at] = mx; out[at + 1] = my; out[at + 2] = mz; out[at + 3] = half;
        out[at + 4] = dx; out[at + 5] = dy; out[at + 6] = dz; out[at + 7] = deep;
        out[at + 8] = wx; out[at + 9] = wy; out[at + 10] = wz;
        out[at + 11] = data[k + 6] + 16 * (data[k + 7] % 1024);
      }
    }
  }
  out[0] = curveSegments;
  out[1] = areaCount;
  out[2] = plots;
  out[3] = plots === 0 ? 0 : plotsAt;
  if (plots === 0) return segments === 0 ? 0 : plotsAt;

  const index = plotsAt + plots * STRIDE, lists = index + INDEX_WORDS;
  const narrow = BINS / (2 * reach);
  out[index] = ux * narrow; out[index + 1] = uy * narrow; out[index + 2] = uz * narrow;
  out[index + 3] = vx * narrow; out[index + 4] = vy * narrow; out[index + 5] = vz * narrow;
  // Count each bin, turn the counts into starts, then deal the entries out in turn.
  binEnd.fill(0);
  for (let i = 0; i < entries; i++) binEnd[entryBin[i]]++;
  for (let bin = 0, start = 0; bin < BINS * BINS; bin++) {
    const count = binEnd[bin];
    out[index + 6 + bin] = binEnd[bin] = start;
    start += count;
  }
  out[index + 6 + BINS * BINS] = entries;
  for (let i = 0; i < entries; i++) out[lists + binEnd[entryBin[i]]++] = entryPlot[i];
  return lists + entries;
}

/** Distance from (x, y, z) to the segment at `at`; `along` receives the position on it. */
let along = 0;
function segmentDistance(data: Float32Array | Float64Array, at: number, x: number, y: number, z: number): number {
  const ax = data[at], ay = data[at + 1], az = data[at + 2];
  const dx = data[at + 4] - ax, dy = data[at + 5] - ay, dz = data[at + 6] - az;
  const px = x - ax, py = y - ay, pz = z - az;
  along = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / Math.max(dx * dx + dy * dy + dz * dz, 1e-6)));
  return Math.hypot(px - along * dx, py - along * dy, pz - along * dz);
}

/** Signed distance to an area's outline, negative inside. */
function areaDistance(data: Float32Array | Float64Array, at: number, x: number, y: number, z: number): number {
  const first = data[at + 8], count = data[at + 9];
  let nearest = Infinity, inside = false;
  for (let i = 0; i < count; i++) {
    const s = SEGMENTS_AT + (first + i) * STRIDE;
    nearest = Math.min(nearest, segmentDistance(data, s, x, y, z));
    const ax = data[s] - x, ay = data[s + 1] - y, az = data[s + 2] - z;
    const bx = data[s + 4] - x, by = data[s + 5] - y, bz = data[s + 6] - z;
    const au = ax * data[at] + ay * data[at + 1] + az * data[at + 2], av = ax * data[at + 4] + ay * data[at + 5] + az * data[at + 6];
    const bu = bx * data[at] + by * data[at + 1] + bz * data[at + 2], bv = bx * data[at + 4] + by * data[at + 5] + bz * data[at + 6];
    if ((av > 0) !== (bv > 0) && au + ((bu - au) * -av) / (bv - av) > 0) inside = !inside;
  }
  return inside ? -nearest : nearest;
}

/** The b of the last `shapeHeight` call: how far features enforce the height there. */
let blended = 0;
export const lastBlend = (): number => blended;

/**
 * Terrain height `h` at the point (relative to the packing centre) as shaped by
 * the features packed for set 0, sampled `spacing` apart. Features thinner than
 * two samples leave the terrain alone, and wider ones are padded by a sample
 * diagonal so that triangles crossing their border follow them (section 5.2).
 */
export function shapeHeight(data: Float64Array, x: number, y: number, z: number, h: number, spacing: number): number {
  const pad = DIAGONAL * spacing;
  let b = 0, weight = 0, level = 0, bed = Infinity, island = -Infinity;
  const blend = (bi: number, ze: number): void => {
    const w = bi / (1.01 - bi);
    weight += w;
    level += w * ze;
    b = Math.max(b, bi);
  };
  // The roads' own blend: their weight, its weighted height, the largest b,
  // and the same for a footprint that ends just beyond the road.
  let roadWeight = 0, roadLevel = 0, roadB = 0, roadNear = 0;
  // Each river's bed is its nearest segment's, or lower reaches would cut a
  // slope too deep; only different rivers' beds are compared.
  let river = -1, nearest = Infinity, riverBed = Infinity;
  for (let i = 0; i < data[0]; i++) {
    const at = SEGMENTS_AT + i * STRIDE;
    const half = data[at + 8];
    const road = data[at + 11] % 2 === 1;
    // A deck leaves the ground and the water alone.
    if (half * (road ? 4 : 1) < spacing || deckOf(data[at + 11]) > 0) continue;
    const d = segmentDistance(data, at, x, y, z);
    const inner = half + pad, outer = data[at + 9] + pad;
    if (d >= outer) continue;
    const surface = data[at + 3] + (data[at + 7] - data[at + 3]) * along;
    if (road) {
      // A segment that ends short of the point gives way to the one beside it,
      // or a road on a slope would be saw-toothed.
      const ex = data[at + 4] - data[at], ey = data[at + 5] - data[at + 1], ez = data[at + 6] - data[at + 2];
      const length2 = Math.max(ex * ex + ey * ey + ez * ez, 1e-6);
      const t = ((x - data[at]) * ex + (y - data[at + 1]) * ey + (z - data[at + 2]) * ez) / length2;
      const ends = endsOf(data[at + 11]);
      const beyond = (ends % 2 === 1 && t < 0) || (ends >= 2 && t > 1) ? Math.abs(t - along) * Math.sqrt(length2) : 0;
      const kept = Math.max(0, Math.min(1, 1 - (beyond - ABUTMENT_SEAT) / ABUTMENT_SLOPE));
      const bi = (1 - smoothstep(inner, outer, d)) * kept;
      const w = bi / (1.01 - bi) / (1 + 16 * (t - along) ** 2 * length2);
      roadWeight += w;
      roadLevel += w * (beyond > 0 && beyond < ABUTMENT_SEAT ? data[at + 3] + (data[at + 7] - data[at + 3]) * t : surface);
      roadB = Math.max(roadB, bi);
      roadNear = Math.max(roadNear, (1 - smoothstep(inner, inner + 2, d)) * kept);
      continue;
    }
    let ze: number;
    if (d < inner) {
      // Rounded cross-section.
      const q = d / inner;
      ze = surface - data[at + 10] * (1 - q * q);
    } else {
      ze = surface + Math.min(0.5, ((d - inner) * 2 * data[at + 10]) / inner);
    }
    const id = Math.floor(data[at + 11] / 64);
    if (id !== river) {
      bed = Math.min(bed, riverBed);
      river = id;
      nearest = riverBed = Infinity;
    }
    if (d < nearest) {
      nearest = d;
      riverBed = d < inner ? ze : Infinity;
    }
    // No banks where the river has reached the sea.
    blend((1 - smoothstep(inner + Math.min(0.3 * (data[at + 9] - half), 6), outer, d)) * smoothstep(0, 1.5, surface), ze);
  }
  bed = Math.min(bed, riverBed);
  for (let i = 0; i < data[1]; i++) {
    const at = 4 + i * STRIDE;
    const surface = data[at + 3], bank = data[at + 7];
    const height = data[at + 10];
    if (height < 0) continue;
    const sd = areaDistance(data, at, x, y, z);
    if (height > 0) {
      if (sd >= bank) continue;
      // A coast, then a rise that eases off towards the height.
      const q = Math.min(1, -sd / (ISLAND_RUN * height));
      island = Math.max(island, surface + (sd < 0 ? height * q * (2 - q) : -ISLAND_FALL * sd));
      continue;
    }
    const s = sd - pad;
    if (s >= bank) continue;
    let ze: number;
    if (s < 0) {
      const t = Math.min(1, -s / LAKE_SHELF);
      ze = surface - LAKE_DEPTH * t * (2 - t);
      bed = Math.min(bed, ze);
    } else {
      ze = surface + Math.min(0.5, 0.3 * s);
    }
    blend(1 - smoothstep(Math.min(0.3 * bank, 8), bank, s), ze);
  }
  if (weight > 0) h += (level / weight - h) * b;
  h = Math.min(h, bed);
  // Roads lie over all else, so that one fords water rather than following
  // its bed; over water their sides stay short, or they would dam it.
  if (roadWeight > 0) {
    const k = bed < Infinity ? roadNear : roadB;
    h += (roadLevel / roadWeight - h) * k;
    b = Math.max(b, k);
  }
  blended = island > h ? 1 : b;
  return Math.max(h, island);
}

/**
 * The height at `dir` as the finest tiles have it: where b is not zero, the
 * modified heights pass a 3x3 Gaussian filter along the tile grid (section
 * 5.2). `data` is packed around `centre`, metres; `raw` is the bare terrain and
 * `height` its value at `dir`.
 */
export function filteredHeight(radius: number, data: Float64Array, centre: Vec3, dir: Vec3, height: number, raw: (dir: Vec3) => number): number {
  const R = radius, finest = finestSpacing(radius);
  const at = (d: Vec3, h: number): number => shapeHeight(data, d[0] * R - centre[0], d[1] * R - centre[1], d[2] * R - centre[2], h, finest);
  const middle = at(dir, height);
  if (blended === 0) return middle;
  const face = faceOf(dir[0], dir[1], dir[2]);
  const { u, v } = project(face, dir);
  const tap: [number, number, number] = [0, 0, 0];
  let sum = 4 * middle;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      if (i === 0 && j === 0) continue;
      cubeDirection(face, u + i * FINEST_FACE, v + j * FINEST_FACE, tap);
      sum += (2 - Math.abs(i)) * (2 - Math.abs(j)) * at(tap, raw(tap));
    }
  }
  return sum / 16;
}

/** Water surface above sea level at a point, or -Infinity, from one packed set. */
export function waterLevel(data: Float64Array, x: number, y: number, z: number): number {
  let level = -Infinity;
  for (let i = 0; i < data[0]; i++) {
    const at = SEGMENTS_AT + i * STRIDE;
    if (data[at + 11] % 2 === 1 || segmentDistance(data, at, x, y, z) >= data[at + 8]) continue;
    level = Math.max(level, data[at + 3] + (data[at + 7] - data[at + 3]) * along);
  }
  for (let i = 0; i < data[1]; i++) {
    const at = 4 + i * STRIDE;
    if (data[at + 10] === 0 && areaDistance(data, at, x, y, z) < 0) level = Math.max(level, data[at + 3]);
  }
  return level;
}

/** Surface of the highest bridge deck over or under a point, metres above sea level, or -Infinity. */
export function deckHeight(data: Float64Array, x: number, y: number, z: number): number {
  let highest = -Infinity, curve = -1, weight = 0, level = 0;
  for (let i = 0; i < data[0]; i++) {
    const at = SEGMENTS_AT + i * STRIDE;
    const flags = data[at + 11];
    if (deckOf(flags) === 0 || flags % 4 !== 1) continue;
    if (segmentDistance(data, at, x, y, z) >= data[at + 8] + DECK_EDGE) continue;
    const ex = data[at + 4] - data[at], ey = data[at + 5] - data[at + 1], ez = data[at + 6] - data[at + 2];
    const length = Math.sqrt(Math.max(ex * ex + ey * ey + ez * ez, 1e-6));
    const t = ((x - data[at]) * ex + (y - data[at + 1]) * ey + (z - data[at + 2]) * ez) / (length * length);
    const past = (t - along) * length;
    // Past the deck's own end lies the road on the ground; past a joint, the deck goes on round the bend.
    const ends = endsOf(flags);
    if ((past < -0.05 && ends % 2 === 1) || (past > 0.05 && ends >= 2) || Math.abs(past) > 1.5) continue;
    if (Math.floor(flags / 64) !== curve) {
      if (weight > 0) highest = Math.max(highest, level / weight);
      curve = Math.floor(flags / 64);
      weight = level = 0;
    }
    const w = 1 / (1 + 16 * past * past);
    weight += w;
    level += w * (data[at + 3] + (data[at + 7] - data[at + 3]) * along);
  }
  return weight > 0 ? Math.max(highest, level / weight) : highest;
}

/**
 * Signed distances in metres, negative inside: to the nearest water, the
 * nearest roadway on the ground and the nearest deck too low for trees beneath.
 */
export function nearestEdges(data: Float64Array, x: number, y: number, z: number): GroundEdges {
  let water = Infinity, road = Infinity, island = Infinity, deck = Infinity;
  let closest = 0, corner = false;
  for (let i = 0; i < data[0]; i++) {
    const at = SEGMENTS_AT + i * STRIDE;
    if (data[at + 11] % 4 >= 2) continue;
    const edge = segmentDistance(data, at, x, y, z) - data[at + 8];
    const above = deckOf(data[at + 11]);
    if (above > 0) {
      if (above === 1) deck = Math.min(deck, edge);
      continue;
    }
    if (data[at + 11] % 2 === 1) {
      // Near two roadways that run different ways: the paving of a junction's corner.
      corner ||= edge < CORNER && road < CORNER && Math.hypot(CORNER - edge, CORNER - road) > CORNER && alignment(data, at, closest) < 0.9;
      if (edge < road) { road = edge; closest = at; }
    } else water = Math.min(water, edge);
  }
  for (let i = 0; i < data[1]; i++) {
    const at = 4 + i * STRIDE;
    if (data[at + 10] < 0) continue;
    const sd = areaDistance(data, at, x, y, z);
    if (data[at + 10] > 0) island = Math.min(island, sd);
    else water = Math.min(water, sd);
  }
  // An island is a hole in the water around it.
  return { water: Math.max(water, -island), road: corner ? Math.min(road, -1) : road, roadway: road, deck, building: Infinity, trees: 1, plot: -1 };
}

/** |cosine| of the angle between two segments. */
function alignment(data: Float64Array, a: number, b: number): number {
  let dot = 0, aa = 0, bb = 0;
  for (let c = 0; c < 3; c++) {
    const u = data[a + 4 + c] - data[a + c], v = data[b + 4 + c] - data[b + c];
    dot += u * v;
    aa += u * u;
    bb += v * v;
  }
  return Math.abs(dot) / Math.sqrt(aa * bb || 1);
}

/** Sea-level point of a direction, metres. */
export function seaPoint(radius: number, dir: Vec3): Vec3 {
  return [dir[0] * radius, dir[1] * radius, dir[2] * radius];
}
