/** CPU-only grounding and building geometry. Rendering and collision use these same faces. */
import type { Vec3 } from "../contracts.ts";
import type { Box, BuildingShape, Solid, Triangle } from "../collision/geometry.ts";
import { random } from "../flora/builder.ts";
import { cross, normalize } from "../nav/math.ts";
import { Plane } from "./plane.ts";
import { pieces, triangleNormal, type Piece } from "./shape.ts";
import type { Ground } from "./squares.ts";
import { BUILDINGS, type BuildingKind, type Looks, type Lot, type Standing, type Wall } from "./types.ts";
/** How far the plinth reaches below the lowest ground under it, metres. */
const SUNK = 0.5;
const WALLS: readonly Wall[] = ["boards", "plaster", "stone", "timber"];
/** Of an old town's church where the houses are timbered. */
const CHURCH_STONE = [0.36, 0.32, 0.26] as const;
/** How far an old house in a row may lie below the highest ground under it, so that its door stays near the street. */
const DUG = 1.2;
/** Colours that stand in for the town's on some buildings, the more the higher its variety. Linear. */
const WALL_COLOURS = [[0.28, 0.05, 0.03], [0.5, 0.31, 0.1], [0.72, 0.7, 0.64], [0.19, 0.25, 0.3], [0.23, 0.2, 0.16]] as const;
const ROOF_COLOURS = [[0.05, 0.055, 0.065], [0.2, 0.06, 0.035], [0.09, 0.09, 0.08]] as const;

/** The storeys a building may have. Barns, sheds and churches have a height of their own. */
export const STOREYS: Readonly<Record<BuildingKind, readonly [least: number, most: number]>> = {
  house: [1, 7], large: [1, 7], barn: [1, 7], shed: [1, 7], church: [1, 7], row: [1, 7], back: [1, 2], inn: [3, 4],
};

/** A lot found fit to build on. */
interface Stood {
  readonly lot: Lot;
  /** Of the plinth's foot above sea level, and of the floor above the foot. */
  readonly foot: number;
  readonly floor: number;
}

/** One instance before it is packed. */
export interface Part {
  readonly dir: Vec3;
  readonly front: Vec3;
  readonly foot: number;
  readonly floor: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly wall: number;
  readonly roof: number;
  /** `code` of buildings.wgsl without the square. */
  readonly code: number;
  readonly seed: number;
  readonly wallColour: readonly number[];
  readonly roofColour: readonly number[];
}


function colourOf(base: readonly number[], others: readonly (readonly number[])[], variety: number, next: () => number): number[] {
  const other = others[Math.floor(next() * others.length)];
  const share = next() < 0.6 * variety ? 0.4 + 0.6 * next() : 0;
  const shade = 1 + variety * (next() - 0.5) * 0.5;
  return base.map((c, i) => Math.min(1, (c + (other[i] - c) * share) * shade));
}

/** The instances of a building: its body, and behind some houses a lower wing. */
function partsOf(plane: Plane, looks: Looks, { lot, foot, floor }: Stood, out: Part[]): void {
  const next = random(lot.seed);
  const { kind } = lot;
  const house = kind === "house" || kind === "large";
  const old = kind === "row" || kind === "back" || kind === "inn";
  const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
  const { east, north } = plane;
  const front: Vec3 = [east[0] * c + north[0] * s, east[1] * c + north[1] * s, east[2] * c + north[2] * s];
  const [least, most] = STOREYS[kind];
  const storeys = house || old ? Math.max(least, Math.min(most, Math.round(lot.storeys))) : 1;
  const tall: Record<BuildingKind, number> = { house: storeys, large: storeys, barn: 1.6, shed: 0.85, church: 2.2, row: storeys, back: storeys, inn: storeys };
  // Neighbours in an old row differ a little in the height of their floors.
  const wall = tall[kind] * (looks.storeyHeight + (old ? (next() - 0.5) * 0.4 : 0));
  const jitter = (next() - 0.5) * 10;
  const pitch = kind === "row" || kind === "inn" ? Math.min(60, looks.pitch + jitter)
    : kind === "back" ? Math.max(35, Math.min(45, looks.pitch - 10 + jitter))
    : kind === "barn" ? Math.max(20, Math.min(35, looks.pitch - 10 + jitter))
    : kind === "church" ? 45 + next() * 10
    : kind === "shed" ? looks.pitch * 0.7
    : looks.pitch + jitter;
  const slope = Math.tan((pitch * Math.PI) / 180);
  const hipped = kind === "inn" || (kind === "large" && next() < 0.5);
  const flat = kind === "shed" && next() < 0.4;
  const stoneChurch = kind === "church" && looks.wall === "timber";
  // Old houses take a whole colour of the palette, not a tint towards it.
  const palette = old ? looks.palette : undefined;
  const base = stoneChurch ? CHURCH_STONE
    : palette?.length && next() < looks.variety ? palette[Math.floor(next() * palette.length)]
    : looks.wallColour;
  const wallColour = colourOf(base, palette || stoneChurch ? [base] : WALL_COLOURS, looks.variety, next);
  const roofColour = colourOf(looks.roofColour, ROOF_COLOURS, looks.variety, next);
  if (kind === "church") for (let i = 0; i < 3; i++) wallColour[i] += (0.75 - wallColour[i]) * 0.6;
  const chimney = (house || kind === "row" || kind === "inn") && looks.chimneys
    ? 32 | (Math.floor(next() * 8) << 12) | (next() < 0.5 ? 0x8000 : 0)
    : 0;
  const winged = kind === "house" && lot.width >= 8 && lot.depth >= 10 && next() < 0.35;
  const material = WALLS.indexOf(stoneChurch ? "stone" : looks.wall) << 7;
  // Narrow houses more often turn their gable to the street.
  const gabled = kind === "row" && next() < (lot.width < 6.5 ? 0.65 : lot.width < 9 ? 0.35 : 0.2);
  // Upper floors that jut out over the street, or the taller tower of a town's large church.
  const jetty = kind === "row" && looks.wall === "timber" && storeys > 1 && next() < 0.35;
  const grand = kind === "church" && lot.depth > 26 && (looks.wall === "timber" || (looks.wall === "stone" && !!looks.palette));

  /** A body `dz` metres towards the front of the lot's middle and `dx` to the side. */
  const body = (dx: number, dz: number, halfWidth: number, halfDepth: number, wallHeight: number, floors: number, ridgeZ: boolean, extra: number): void => {
    const half = ridgeZ ? halfWidth : halfDepth;
    const roof = flat ? 0.12 : half * slope;
    out.push({
      dir: plane.from(lot.x + c * dz - s * dx, lot.y + s * dz + c * dx),
      front, foot, floor, halfWidth, halfDepth, wall: wallHeight, roof,
      code: BUILDINGS.indexOf(kind) | (hipped ? 8 : 0) | (ridgeZ ? 16 : 0) | (jetty || grand ? 64 : 0) | material | (floors << 9) | extra,
      seed: lot.seed,
      wallColour, roofColour,
    });
  };

  const w = lot.width / 2, d = lot.depth / 2;
  if (!winged) {
    body(0, 0, w, d, wall, storeys, kind === "row" ? gabled : d > w, chimney);
    return;
  }
  // The wing takes the back of the footprint, a little in from one side so that
  // no two walls lie in one plane.
  const mainHalf = 0.65 * d, wingHalf = 0.55 * w;
  body(0, d - mainHalf, w, mainHalf, wall, storeys, mainHalf > w, chimney);
  const side = next() < 0.5 ? -1 : 1;
  body(side * (w - wingHalf - 0.15), -d / 2, wingHalf, d / 2, looks.storeyHeight * (storeys > 1 ? 1 : 0.85), 1, true, 0);
}


/** A piece of a footprint this small, by half its diagonal, is judged by its middle. */
const FINE = 0.5;
/** The features around a point tell of roads only this far from it, metres. */
const TOLD = 20;

/**
 * Whether no part of a lot's footprint is nearer to a road than it may be. A
 * piece is halved until the way from its middle to the road settles all of it.
 */
function offRoads(plane: Plane, lot: Lot, ground: Ground, stepped: boolean): boolean {
  const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
  /** A piece `dz` metres towards the front of the lot's middle and `dx` to the side, by its half sizes. */
  const clear = (dz: number, dx: number, deep: number, wide: number): boolean => {
    const { road, roadway } = ground.edges(plane.from(lot.x + c * dz - s * dx, lot.y + s * dz + c * dx));
    const spare = stepped ? roadway : road - 0.5;
    if (spare < 0) return false;
    const reach = Math.hypot(deep, wide);
    if (reach <= FINE || (reach <= TOLD && spare >= reach)) return true;
    if (deep > wide) return clear(dz - deep / 2, dx, deep / 2, wide) && clear(dz + deep / 2, dx, deep / 2, wide);
    return clear(dz, dx - wide / 2, deep, wide / 2) && clear(dz, dx + wide / 2, deep, wide / 2);
  };
  return clear(0, 0, lot.depth / 2, lot.width / 2);
}

/** The same road check and nine height samples for drawing and camera-independent queries. */
export function groundedParts(plane: Plane, looks: Looks, lot: Lot, ground: Ground): Part[] | null {
  const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
  const stepped = lot.kind === "row" || lot.kind === "back" || lot.kind === "inn";
  if (!offRoads(plane, lot, ground, stepped)) return null;
  let low = Infinity, high = -Infinity, door = 0;
  for (let k = 0; k < 9; k++) {
    const dz = ((k % 3) - 1) * (lot.depth / 2), dx = (Math.floor(k / 3) - 1) * (lot.width / 2);
    const h = ground.heightAt(plane.from(lot.x + c * dz - s * dx, lot.y + s * dz + c * dx));
    low = Math.min(low, h); high = Math.max(high, h);
    if (k === 5) door = h;
  }
  const level = stepped ? Math.min(high, Math.max(door + 0.25, high - DUG)) : high;
  const out: Part[] = [];
  partsOf(plane, looks, { lot, foot: low - SUNK, floor: level - low + SUNK }, out);
  return out;
}

export interface PartGeometry {
  readonly origin: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly front: Vec3;
  readonly pieces: readonly Piece[];
}
/** Where a part stands and its axes. Retains the old packed frame, including its normalised snorm16 axes. */
export function partFrame(radius: number, part: Part): Omit<PartGeometry, "pieces"> {
  const { dir, front } = part;
  const forward = normalize(cross(cross(dir, front), dir));
  const packed = (v: Vec3): Vec3 => [
    Math.round(v[0] * 32767) / 32767,
    Math.round(v[1] * 32767) / 32767,
    Math.round(v[2] * 32767) / 32767,
  ];
  const up = normalize(packed(dir)), f = packed(forward);
  const dot = f[0] * up[0] + f[1] * up[1] + f[2] * up[2];
  const facing = normalize([f[0] - up[0] * dot, f[1] - up[1] * dot, f[2] - up[2] * dot]);
  return { origin: [dir[0] * (radius + part.foot), dir[1] * (radius + part.foot), dir[2] * (radius + part.foot)],
    right: cross(up, facing), up, front: facing };
}
export function partGeometry(radius: number, part: Part): PartGeometry {
  return { ...partFrame(radius, part), pieces: pieces(part) };
}
export function orient(g: PartGeometry, p: Vec3): Vec3 {
  return [g.right[0] * p[0] + g.up[0] * p[1] + g.front[0] * p[2],
    g.right[1] * p[0] + g.up[1] * p[1] + g.front[1] * p[2],
    g.right[2] * p[0] + g.up[2] * p[1] + g.front[2] * p[2]];
}

/** Clip the filled attic to its actual walls; overhangs remain contact sheets. */
function roofCore(polygons: readonly (readonly Vec3[])[], part: Part): Vec3[][] {
  let faces = polygons.map((p) => [...p]);
  const jut = (part.code & 7) === 5 && (part.code & 64) && (part.code & 16) ? 0.25 : 0;
  const planes = [
    [0, part.halfWidth, 1], [0, -part.halfWidth, -1],
    [2, part.halfDepth + jut, 1], [2, -part.halfDepth, -1],
    [1, part.floor + part.wall, -1],
  ];
  for (const [axis, offset, sign] of planes) {
    const clipped: Vec3[][] = [], cuts: Vec3[] = [];
    for (const polygon of faces) {
      const next: Vec3[] = [];
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j], b = polygon[(j + 1) % polygon.length];
        const da = sign * (a[axis] - offset), db = sign * (b[axis] - offset);
        if (da <= 0) next.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db);
          const p: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
          next.push(p);
          if (!cuts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-9)) cuts.push(p);
        } else if (da === 0 && db > 0) {
          if (!cuts.some((q) => Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]) < 1e-9)) cuts.push(a);
        } else if (db === 0 && da > 0) {
          if (!cuts.some((q) => Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2]) < 1e-9)) cuts.push(b);
        }
      }
      if (next.length >= 3) clipped.push(next);
    }
    if (cuts.length >= 3) {
      const u = (axis + 1) % 3, v = (axis + 2) % 3;
      let x = 0, y = 0;
      for (const p of cuts) { x += p[u] / cuts.length; y += p[v] / cuts.length; }
      cuts.sort((a, b) => Math.atan2(a[v] - y, a[u] - x) - Math.atan2(b[v] - y, b[u] - x));
      clipped.push(cuts);
    }
    faces = clipped;
  }
  return faces;
}

/** Grounded descriptors and cheap bounds, without triangulating closed collision volumes. */
export interface BuildingDescription {
  readonly origin: Vec3;
  readonly parts: readonly Part[];
  readonly bounds: readonly Box[];
}

export function describeBuilding(radius: number, standing: Standing, lotIndex: number, ground: Ground): BuildingDescription | null {
  const parts = groundedParts(new Plane(radius, standing.origin), standing.looks, standing.lots[lotIndex], ground);
  if (!parts) return null;
  const placed = parts.map((p) => partGeometry(radius, p)), origin = placed[0].origin;
  const bounds: Box[] = [];
  for (const g of placed) for (const piece of g.pieces) {
    const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const face of piece.faces) for (const v of face.vertices) {
      const p = orient(g, v.at);
      for (let k = 0; k < 3; k++) {
        const at = g.origin[k] - origin[k] + p[k];
        min[k] = Math.min(min[k], at); max[k] = Math.max(max[k], at);
      }
    }
    bounds.push({ min, max });
  }
  return { origin, parts, bounds };
}

/** Only precise queries construct the clipped, closed volumes and two-sided sheets. */
export function shapeOfBuilding(radius: number, description: BuildingDescription): BuildingShape {
  const { origin, parts } = description, placed = parts.map((p) => partGeometry(radius, p)), solids: Solid[] = [];
  for (let i = 0; i < placed.length; i++) for (const piece of placed[i].pieces) {
    const g = placed[i];
    // Gable paint is an interior cross section of the original overhanging roof.
    const faces = piece.faces.filter((f) => f.part !== 2);
    const local = faces.map((f) => f.vertices.map((v) => v.at));
    const variants = piece.name === "roof"
      ? [
        { polygons: roofCore(local, parts[i]), surfaceOnly: false, normals: null },
        {
          polygons: faces.filter((f) => f.visible).map((f) => f.vertices.map((v) => v.at)),
          surfaceOnly: true,
          normals: faces.filter((f) => f.visible).map((f) => orient(g, f.vertices[0].normal)),
        },
      ]
      : [{ polygons: local, surfaceOnly: false, normals: null }];
    for (const variant of variants) {
      const polygons = variant.polygons.map((polygon) => polygon.map((at): Vec3 => {
        const p = orient(g, at);
        return [g.origin[0] - origin[0] + p[0], g.origin[1] - origin[1] + p[1], g.origin[2] - origin[2] + p[2]];
      }));
      const points = polygons.flat(), centre: number[] = [0, 0, 0], min: number[] = [Infinity, Infinity, Infinity], max: number[] = [-Infinity, -Infinity, -Infinity];
      for (const p of points) for (let k = 0; k < 3; k++) {
        centre[k] += p[k] / points.length; min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]);
      }
      const triangles: Triangle[] = [];
      for (let f = 0; f < polygons.length; f++) for (let j = 1; j + 1 < polygons[f].length; j++) {
        const polygon = polygons[f], a = polygon[0];
        let b = polygon[j], c = polygon[j + 1], n = triangleNormal(a, b, c);
        const length = Math.hypot(...n);
        if (length === 0) continue;
        const outward = variant.normals?.[f] ?? [a[0] - centre[0], a[1] - centre[1], a[2] - centre[2]];
        if (n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0) {
          [b, c] = [c, b]; n = [-n[0], -n[1], -n[2]];
        }
        triangles.push({ a, b, c, normal: [n[0] / length, n[1] / length, n[2] / length], part: piece.name });
      }
      solids.push({ min: min as unknown as Vec3, max: max as unknown as Vec3, triangles, surfaceOnly: variant.surfaceOnly });
    }
  }
  return { origin, solids };
}

export function buildingShape(radius: number, standing: Standing, lotIndex: number, ground: Ground): BuildingShape | null {
  const description = describeBuilding(radius, standing, lotIndex, ground);
  return description && shapeOfBuilding(radius, description);
}
