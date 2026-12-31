/**
 * What a road is across: surfaces, lanes and paint. Plain data, so that it
 * saves with its curve; the terrain's tint and the near mesh both come from it.
 */

export type Surface = "dirt" | "gravel" | "asphalt" | "concrete" | "cobbles";
export type Paint = "white" | "yellow";
export type Pattern = "solid" | "dashed" | "double" | "none";
/** Guardrails: "auto" stands them where there is a drop or water below. */
export type Rails = "none" | "auto" | "both";
/** Bridges: "auto" spans water and deep dips, see src/vector/bridge.ts. */
export type Bridges = "auto" | "always" | "never";

export interface Line {
  readonly colour: Paint;
  readonly pattern: Pattern;
  /** Metres. */
  readonly width: number;
}

export interface RoadProfile {
  readonly surface: Surface;
  /** Lanes from the curve's start to its end, and back. */
  readonly forward: number;
  readonly backward: number;
  readonly laneWidth: number;
  /** Width of each shoulder. */
  readonly shoulder: number;
  readonly shoulderSurface: Surface;
  readonly median: number;
  readonly centre: Line;
  readonly lane: Line;
  readonly edge: Line;
  readonly drive: "right" | "left";
  /** Missing means none. */
  readonly rails?: Rails;
  /** Whether street lamps light it by night. Missing means not. */
  readonly lamps?: boolean;
  /** Missing means auto. */
  readonly bridges?: Bridges;
}

/**
 * What a surface is, apart from its texture, which roads.wgsl picks by its place
 * in this list. `colour` is linear albedo, `wear` what wheel tracks add to it,
 * and a `loose` one frays at the edge and takes no stop lines.
 */
export const SURFACE: Readonly<Record<Surface, { colour: readonly [number, number, number]; wear: number; roughness: number; loose: boolean }>> = {
  dirt: { colour: [0.19, 0.125, 0.075], wear: -0.55, roughness: 0.9, loose: true },
  gravel: { colour: [0.23, 0.2, 0.16], wear: 0.3, roughness: 0.9, loose: true },
  asphalt: { colour: [0.05, 0.05, 0.052], wear: -0.3, roughness: 0.75, loose: false },
  concrete: { colour: [0.25, 0.24, 0.215], wear: -0.14, roughness: 0.9, loose: false },
  cobbles: { colour: [0.15, 0.14, 0.125], wear: -0.12, roughness: 0.8, loose: false },
};
export const SURFACES = Object.keys(SURFACE) as Surface[];
export const PATTERNS: readonly Pattern[] = ["none", "solid", "dashed", "double"];
export const PAINT_COLOUR: Readonly<Record<Paint, readonly [number, number, number]>> = {
  white: [0.62, 0.62, 0.59],
  yellow: [0.62, 0.38, 0.025],
};
const GRASS: readonly [number, number, number] = [0.07, 0.11, 0.028];
/** Metres of a dash and of the dash with its gap. */
export const DASH = 3;
export const DASH_PERIOD = 9;

const line = (colour: Paint, pattern: Pattern, width = 0.12): Line => ({ colour, pattern, width });
const UNPAINTED = line("white", "none");
const BASE: RoadProfile = {
  surface: "asphalt", forward: 1, backward: 1, laneWidth: 3.5, shoulder: 0, shoulderSurface: "gravel", median: 0,
  centre: line("yellow", "dashed"), lane: line("white", "dashed"), edge: line("white", "solid"), drive: "right", rails: "auto",
};

export const PRESETS = {
  "Track": { ...BASE, surface: "dirt", backward: 0, laneWidth: 3, shoulderSurface: "dirt", centre: UNPAINTED, lane: UNPAINTED, edge: UNPAINTED, rails: "none" },
  "Gravel road": { ...BASE, surface: "gravel", laneWidth: 2.75, centre: UNPAINTED, lane: UNPAINTED, edge: UNPAINTED, rails: "none" },
  "Two-lane": BASE,
  "Two-lane with shoulders": { ...BASE, shoulder: 1.5 },
  "Four-lane with median": { ...BASE, forward: 2, backward: 2, shoulder: 0.5, shoulderSurface: "asphalt", median: 3, centre: line("yellow", "solid") },
  "Motorway": {
    ...BASE, surface: "concrete", forward: 3, backward: 3, laneWidth: 3.75, shoulder: 2.5, shoulderSurface: "asphalt", median: 4,
    centre: line("yellow", "solid", 0.2), lane: line("white", "dashed", 0.15), edge: line("white", "solid", 0.2),
  },
  "Cobbled street": { ...BASE, surface: "cobbles", laneWidth: 2.75, shoulderSurface: "cobbles", centre: UNPAINTED, lane: UNPAINTED, edge: UNPAINTED, rails: "none" },
  "Cobbled lane": { ...BASE, surface: "cobbles", backward: 0, shoulderSurface: "cobbles", centre: UNPAINTED, lane: UNPAINTED, edge: UNPAINTED, rails: "none" },
} satisfies Record<string, RoadProfile>;

export function totalWidth(p: RoadProfile): number {
  return (p.forward + p.backward) * p.laneWidth + 2 * p.shoulder + p.median;
}

/** The cross-section seen along the curve: `right` and `left` are the widths of the lanes on each side of the median. */
export interface Cross {
  right: number;
  left: number;
  median: number;
  shoulder: number;
  lane: number;
}

export function crossOf(p: RoadProfile): Cross {
  const forward = p.forward * p.laneWidth, backward = p.backward * p.laneWidth;
  const right = p.drive === "right";
  return { right: right ? forward : backward, left: right ? backward : forward, median: p.median / 2, shoulder: p.shoulder, lane: p.laneWidth };
}

export const halfOf = (c: Cross): number => (c.right + c.left) / 2 + c.median + c.shoulder;

export function medianColour(p: RoadProfile): readonly [number, number, number] {
  return p.median >= 1.5 ? GRASS : SURFACE[p.surface].colour;
}

/** Share of a line's length and width that is paint, in widths of the line. */
const cover = (l: Line): number => (l.pattern === "none" ? 0 : l.pattern === "solid" ? 1 : l.pattern === "double" ? 2 : DASH / DASH_PERIOD) * l.width;

const tints = new WeakMap<RoadProfile, number>();

/**
 * The average colour across the road, packed for the terrain tile as three
 * bytes of the square roots, which a 32-bit float holds exactly.
 */
export function tintOf(p: RoadProfile): number {
  let tint = tints.get(p);
  if (tint === undefined) {
    const width = totalWidth(p);
    const lanes = (p.forward + p.backward) * p.laneWidth;
    const twoWay = p.forward > 0 && p.backward > 0;
    const paint: [number, Line][] = [
      [twoWay ? (p.median > 0 ? 2 : 1) : 0, p.centre],
      [Math.max(0, p.forward - 1) + Math.max(0, p.backward - 1), p.lane],
      [2, p.edge],
    ];
    const surface = SURFACE[p.surface].colour, shoulder = SURFACE[p.shoulderSurface].colour, median = medianColour(p);
    tint = 0;
    for (let c = 0; c < 3; c++) {
      let sum = lanes * surface[c] + 2 * p.shoulder * shoulder[c] + p.median * median[c];
      for (const [count, l] of paint) sum += count * cover(l) * (PAINT_COLOUR[l.colour][c] - surface[c]);
      tint += Math.round(255 * Math.sqrt(sum / width)) * 256 ** c;
    }
    tints.set(p, tint);
  }
  return tint;
}
