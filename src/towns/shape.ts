/**
 * Building faces in metres, shared by the renderer and the closed collision
 * pieces. `vertex` is the only formula: it is linear in the `measures` of a
 * building, so collision evaluates it for each building, and the renderer draws
 * every building from one mesh whose vertices are the sums it takes of them.
 */
import type { Vec3 } from "../contracts.ts";
import { cross, normalize } from "../nav/math.ts";

export interface Dimensions {
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly floor: number;
  readonly wall: number;
  readonly roof: number;
  readonly code: number;
}
export interface Vertex {
  readonly at: Vec3;
  readonly normal: Vec3;
  readonly uv: readonly [number, number];
  readonly half: number;
}
export interface Face {
  readonly vertices: readonly Vertex[];
  readonly part: number;
  readonly face: number;
  readonly visible: boolean;
}
export interface Piece {
  readonly name: string;
  readonly faces: readonly Face[];
}
const sides: readonly Vec3[] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]];
const mix = (a: number, b: number, v: number): number => a + (b - a) * v;
const quad = [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const;
const triangle = [[-1, 0], [1, 0], [0, 1]] as const;

// The measures of a building, by their places; buildings.wgsl reads `FLOOR`, `TOP` and `RISE` too.
const ONE = 0, W = 1, D = 2, FLOOR = 3, TOP = 4, RISE = 5, HA = 6, HB = 7, TOWER = 8, TOWER_Z = 9, TOWER_TOP = 10;
const JUT = 11, LOW = 12, SAG = 13, EAVE = 14, EAVE_DROP = 15, SLOPE = 16, ROOF_LOW = 17, ROOF_HIGH = 18;
const CHIMNEY_X = 19, CHIMNEY_Z = 20, SPIRE_SLANT = 21;
export const MEASURES = 22;

/** All that the faces of a building are linear in. */
export function measures(i: Dimensions): number[] {
  const code = i.code, kind = code & 7, hipped = !!(code & 8), alongDepth = !!(code & 16);
  const w = i.halfWidth, d = i.halfDepth, floorAt = i.floor, top = floorAt + i.wall, rise = i.roof;
  const ha = alongDepth ? d : w, hb = alongDepth ? w : d;
  const extra = !!(code & 64), jut = extra && kind === 5 ? 0.25 : 0;
  let eave = kind === 3 || kind === 6 ? 0.2 : 0.4, verge = 0.25;
  if (kind === 5) { eave = alongDepth ? 0.05 : 0.4; verge = alongDepth ? 0.15 + jut : 0.05; }
  if (kind === 7) eave = 0.25;
  const tower = Math.min(0.45 * w, 2.4), towerZ = d - tower + 0.15;
  const towerTop = top + rise + (extra ? 8 : 2.5);
  // Of the upper floors that jut out, their foot and how far the roof's slope lowers their front.
  const low = floorAt + i.wall / ((code >> 9) & 7);
  const sag = alongDepth ? 0 : (jut * rise) / d;
  const roofLow = ha + (hipped ? eave : verge);
  const along = ((code >> 12) & 7) / 3.5 - 1, across = code & 0x8000 ? -1 : 1;
  const a = along * Math.max(hipped ? ha - hb : ha - 0.7, 0), b = across * 0.3 * hb;
  return [
    1, w, d, floorAt, top, rise, ha, hb, tower, towerZ, towerTop,
    jut, low, sag, eave, (eave * rise) / hb, Math.hypot(hb + eave, (rise * (hb + eave)) / hb),
    roofLow, hipped ? ha - hb : roofLow,
    // The chimney's middle, along the lot's width and depth.
    alongDepth ? b : a, alongDepth ? a : b,
    Math.hypot(tower + 0.2, 4 * tower),
  ];
}

/** Linear in `m`: every constant length is a multiple of `m[ONE]`, and normals are not of unit length. */
function vertex(m: readonly number[], alongDepth: boolean, jetty: boolean, part: number, face: number, u: number, v: number): Vertex {
  const one = m[ONE], w = m[W], d = m[D], floorAt = m[FLOOR], top = m[TOP], rise = m[RISE], ha = m[HA], hb = m[HB];
  const s = sides[face & 3], n: Vec3 = [s[0] * one, 0, s[2] * one], t: Vec3 = [s[2], 0, -s[0]];
  const turned = (p: Vec3): Vec3 => alongDepth ? [p[2], p[1], p[0]] : p;
  let at: Vec3, normal: Vec3 = n, uv: readonly [number, number], half: number;
  if (part === 1 && jetty) {
    const low = m[LOW], jut = m[JUT], sag = m[SAG];
    half = w;
    if (face === 0) {
      const y = mix(low, top - sag, v);
      at = [u * w, y, d + jut]; uv = [u * w, y - floorAt];
    } else if (face === 1) {
      at = [u * w, low, d + jut * v]; normal = [0, -one, 0]; uv = [u * w, low - floorAt];
    } else {
      const out = 0.5 * (1 - u * s[0]), y = mix(low, top - out * sag, v);
      at = [s[0] * w, y, d + out * jut]; uv = [u * 0.5 * jut, y - floorAt]; half = 0.5 * jut;
    }
  } else if (part === 0 || part === 1) {
    const isTower = part === 1, tower = m[TOWER];
    half = isTower ? tower : face < 2 ? w : d;
    const depth = isTower ? tower : face < 2 ? d : w, height = isTower ? m[TOWER_TOP] : top;
    at = [s[0] * depth + t[0] * u * half, v * height, s[2] * depth + t[2] * u * half + (isTower ? m[TOWER_Z] : 0)];
    uv = [u * half, v * height - floorAt];
  } else if (part === 2) {
    const end = face === 1 ? -1 : 1, outFront = face === 0 && alongDepth ? m[JUT] : 0;
    at = turned([end * ha + outFront, top + v * rise, u * hb]);
    normal = turned([end * one, 0, 0]); uv = [u * hb, top + v * rise - floorAt]; half = hb;
  } else if (part === 3 || part === 4) {
    const eave = m[EAVE], y = mix(top - m[EAVE_DROP], top + rise, v);
    if (face < 2) {
      const side = face === 1 ? -1 : 1, a = u * mix(m[ROOF_LOW], m[ROOF_HIGH], v);
      at = turned([a, y, side * (hb + eave) * (1 - v)]);
      normal = turned([0, hb, side * rise]); uv = [a, v * m[SLOPE]];
    } else {
      const side = face === 3 ? -1 : 1, b = u * (hb + eave) * (1 - v);
      at = turned([side * mix(ha + eave, ha - hb, v), y, b]);
      normal = turned([side * rise, hb, 0]); uv = [b, v * m[SLOPE]];
    }
    half = ha;
  } else if (part === 5) {
    const x = m[CHIMNEY_X], z = m[CHIMNEY_Z], size = 0.3 * one, height = rise + 0.7 * one;
    if (face === 4) {
      at = [x + u * size, top + height, z + (2 * v - 1) * size]; normal = [0, one, 0];
    } else {
      at = [x + (s[0] + t[0] * u) * size, top + v * height, z + (s[2] + t[2] * u) * size];
    }
    uv = [u * size, top + v * height - floorAt]; half = size;
  } else {
    const tower = m[TOWER], base = tower + 0.2 * one, height = 4 * tower;
    at = [(s[0] + t[0] * u) * base * (1 - v), m[TOWER_TOP] + v * height, (s[2] + t[2] * u) * base * (1 - v) + m[TOWER_Z]];
    normal = [s[0] * height, base, s[2] * height];
    uv = [u * base * (1 - v), v * m[SPIRE_SLANT]]; half = base;
  }
  return { at, normal, uv, half };
}

/** The shared mesh in groups, each of which a building shows or hides as one. */
const GROUPS = [
  { part: 0, faces: 4, corners: quad }, // walls with their plinth
  { part: 1, faces: 4, corners: quad }, // tower
  { part: 1, faces: 4, corners: quad, jetty: true }, // upper floors that jut out
  { part: 2, faces: 2, corners: triangle }, // gable ends
  { part: 3, faces: 2, corners: quad }, // gabled roof
  { part: 4, faces: 4, corners: quad }, // hipped roof
  { part: 5, faces: 5, corners: quad }, // chimney and its top
  { part: 6, faces: 4, corners: triangle }, // spire
] as const;
const WALLS = 1, TOWERS = 2, JETTY = 4, GABLES = 8, GABLED = 16, HIPPED = 32, CHIMNEY = 64, SPIRE = 128;

/** Which groups a building of this code has, a bit each. */
export function groupsOf(code: number): number {
  const kind = code & 7;
  return WALLS | (kind === 4 ? TOWERS | SPIRE : 0) | (kind === 5 && code & 64 ? JETTY : 0)
    | (code & 8 ? HIPPED : GABLES | GABLED) | (code & 32 ? CHIMNEY : 0);
}

/** Vertices of the shared mesh for one way of the ridge, and words of each. */
export const TEMPLATE_VERTICES = GROUPS.reduce((sum, g) => sum + g.faces * (g.corners.length === 4 ? 6 : 3), 0);
export const TEMPLATE_WORDS = 47;

/**
 * The shared mesh: the `TEMPLATE_VERTICES` of a ridge along the width, then
 * those of one along the depth. A vertex is its position, normal, UV and half
 * face, each the sum of four measures (36 floats of weights, then 9 words with a
 * place in each byte), and then part * 8 + face and its group.
 */
export function template(): Float32Array<ArrayBuffer> {
  const bytes = new ArrayBuffer(2 * TEMPLATE_VERTICES * TEMPLATE_WORDS * 4);
  const floats = new Float32Array(bytes), words = new Uint32Array(bytes);
  const unit = Array.from({ length: MEASURES }, (_, k) => Array.from({ length: MEASURES }, (_, j) => +(j === k)));
  let o = 0;
  for (const alongDepth of [false, true]) {
    for (const [group, g] of GROUPS.entries()) {
      const corners = g.corners.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
      for (let face = 0; face < g.faces; face++) for (const corner of corners) {
        const [u, v] = g.corners[corner];
        const used = new Array<number>(9).fill(0);
        for (let k = 0; k < MEASURES; k++) {
          const p = vertex(unit[k], alongDepth, "jetty" in g, g.part, face, u, v);
          [...p.at, ...p.normal, ...p.uv, p.half].forEach((weight, out) => {
            if (weight === 0) return;
            const slot = used[out]++;
            if (slot === 4) throw new Error(`building part ${g.part} takes more than four measures`);
            floats[o + out * 4 + slot] = weight;
            words[o + 36 + out] |= k << (8 * slot);
          });
        }
        words[o + 45] = g.part * 8 + face;
        words[o + 46] = group;
        o += TEMPLATE_WORDS;
      }
    }
  }
  return floats;
}

/** Adds only hidden closing polygons; every exposed point comes from vertex(). */
export function pieces(i: Dimensions): Piece[] {
  const has = groupsOf(i.code), hipped = !!(has & HIPPED), out: Piece[] = [];
  const m = measures(i), alongDepth = !!(i.code & 16), jetty = !!(has & JETTY);
  const face = (part: number, f: number, tri = false): Face => ({ part, face: f, visible: true,
    vertices: (tri ? triangle : quad).map(([u, v]) => {
      const p = vertex(m, alongDepth, jetty, part, f, u, v);
      return { ...p, normal: normalize(p.normal) };
    }) });
  const cap = (vertices: readonly Vertex[], part: number): Face => ({ vertices, part, face: 0, visible: false });
  const closeBox = (name: string, faces: Face[], part: number): void => {
    // Side faces always have their two lower corners first and upper corners last.
    const front = faces[0].vertices, back = faces[1].vertices;
    faces.push(cap([front[0], front[1], back[0], back[1]], part));
    faces.push(cap([front[3], front[2], back[3], back[2]], part));
    out.push({ name, faces });
  };
  closeBox("wall", [0, 1, 2, 3].map((f) => face(0, f)), 0);
  if (has & TOWERS) closeBox("tower", [0, 1, 2, 3].map((f) => face(1, f)), 1);
  if (has & JETTY) {
    const faces = [0, 1, 2, 3].map((f) => face(1, f));
    const a = faces[2].vertices, b = faces[3].vertices;
    faces.push(cap([a[1], b[0], b[3], a[2]], 1)); // back at the original wall
    faces.push(cap([a[3], a[2], b[3], b[2]], 1)); // sloping top
    out.push({ name: "projecting floors", faces });
  }
  const roofPart = hipped ? 4 : 3, roofs = Array.from({ length: hipped ? 4 : 2 }, (_, f) => face(roofPart, f));
  const a = roofs[0].vertices, b = roofs[1].vertices;
  roofs.push(cap([a[0], a[1], b[1], b[0]], roofPart));
  if (!hipped) {
    roofs.push(cap([a[0], b[0], a[3]], roofPart), cap([a[1], b[1], a[2]], roofPart));
    // The gables sit inside the overhanging roof volume, but retain their wall material.
    roofs.push(face(2, 0, true), face(2, 1, true));
  }
  out.push({ name: "roof", faces: roofs });
  if (has & CHIMNEY) {
    const faces = [0, 1, 2, 3, 4].map((f) => face(5, f));
    const a = faces[0].vertices, b = faces[1].vertices;
    faces.push(cap([a[0], a[1], b[0], b[1]], 5));
    out.push({ name: "chimney", faces });
  }
  if (has & SPIRE) {
    const faces = [0, 1, 2, 3].map((f) => face(6, f, true));
    const a = faces[0].vertices, b = faces[1].vertices;
    faces.push(cap([a[0], a[1], b[0], b[1]], 6));
    out.push({ name: "spire", faces });
  }
  return out;
}

/** Geometric triangle normal, independent of the painted face normal. */
export function triangleNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  return cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
}
