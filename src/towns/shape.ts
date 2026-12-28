/** Building faces in metres, shared by the renderer and the closed collision pieces. */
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

/** The former shader's shape function, evaluated only when a lot is stood. */
function vertex(i: Dimensions, part: number, face: number, u: number, v: number): Vertex {
  const code = i.code, kind = code & 7, hipped = !!(code & 8), alongDepth = !!(code & 16);
  const w = i.halfWidth, d = i.halfDepth, floorAt = i.floor, top = floorAt + i.wall, rise = i.roof;
  const ha = alongDepth ? d : w, hb = alongDepth ? w : d;
  const extra = !!(code & 64), jut = extra && kind === 5 ? 0.25 : 0;
  let eave = kind === 3 || kind === 6 ? 0.2 : 0.4, verge = 0.25;
  if (kind === 5) { eave = alongDepth ? 0.05 : 0.4; verge = alongDepth ? 0.15 + jut : 0.05; }
  if (kind === 7) eave = 0.25;
  const tower = Math.min(0.45 * w, 2.4), towerZ = d - tower + 0.15;
  const towerTop = top + rise + (extra ? 8 : 2.5);
  const n = sides[face & 3], t: Vec3 = [n[2], 0, -n[0]];
  const turned = (p: Vec3): Vec3 => alongDepth ? [p[2], p[1], p[0]] : p;
  let at: Vec3, normal: Vec3 = n, uv: readonly [number, number], half: number;
  if (part === 1 && kind === 5) {
    const low = floorAt + i.wall / ((code >> 9) & 7), drop = alongDepth ? 0 : rise / d;
    half = w;
    if (face === 0) {
      const y = mix(low, top - jut * drop, v);
      at = [u * w, y, d + jut]; uv = [u * w, y - floorAt];
    } else if (face === 1) {
      at = [u * w, low, d + jut * v]; normal = [0, -1, 0]; uv = [u * w, low - floorAt];
    } else {
      const z = d + 0.5 * jut * (1 - u * n[0]), y = mix(low, top - (z - d) * drop, v);
      at = [n[0] * w, y, z]; uv = [u * 0.5 * jut, y - floorAt]; half = 0.5 * jut;
    }
  } else if (part === 0 || part === 1) {
    const isTower = part === 1;
    half = isTower ? tower : face < 2 ? w : d;
    const depth = isTower ? tower : face < 2 ? d : w, height = isTower ? towerTop : top;
    at = [n[0] * depth + t[0] * u * half, v * height, n[2] * depth + t[2] * u * half + (isTower ? towerZ : 0)];
    uv = [u * half, v * height - floorAt];
  } else if (part === 2) {
    const end = face === 1 ? -1 : 1, outFront = face === 0 && alongDepth ? jut : 0;
    at = turned([end * ha + outFront, top + v * rise, u * hb]);
    normal = turned([end, 0, 0]); uv = [u * hb, top + v * rise - floorAt]; half = hb;
  } else if (part === 3 || part === 4) {
    const y = mix(top - eave * rise / hb, top + rise, v);
    const slope = Math.hypot(hb + eave, rise * (hb + eave) / hb);
    if (face < 2) {
      const s = face === 1 ? -1 : 1, low = ha + (hipped ? eave : verge), high = hipped ? ha - hb : low;
      const a = u * mix(low, high, v);
      at = turned([a, y, s * (hb + eave) * (1 - v)]);
      normal = turned(normalize([0, hb, s * rise])); uv = [a, v * slope];
    } else {
      const s = face === 3 ? -1 : 1, b = u * (hb + eave) * (1 - v);
      at = turned([s * mix(ha + eave, ha - hb, v), y, b]);
      normal = turned(normalize([s * rise, hb, 0])); uv = [b, v * slope];
    }
    half = ha;
  } else if (part === 5) {
    const along = ((code >> 12) & 7) / 3.5 - 1, across = code & 0x8000 ? -1 : 1;
    const reach = Math.max(hipped ? ha - hb : ha - 0.7, 0), centre = turned([along * reach, 0, across * 0.3 * hb]);
    const height = rise + 0.7;
    if (face === 4) {
      at = [centre[0] + u * 0.3, top + height, centre[2] + (2 * v - 1) * 0.3]; normal = [0, 1, 0];
    } else {
      at = [centre[0] + n[0] * 0.3 + t[0] * u * 0.3, top + v * height, centre[2] + n[2] * 0.3 + t[2] * u * 0.3];
    }
    uv = [u * 0.3, top + v * height - floorAt]; half = 0.3;
  } else {
    const base = tower + 0.2, height = 4 * tower;
    at = [(n[0] * base + t[0] * u * base) * (1 - v), towerTop + v * height, (n[2] * base + t[2] * u * base) * (1 - v) + towerZ];
    normal = normalize([n[0] * height, base, n[2] * height]);
    uv = [u * base * (1 - v), v * Math.hypot(base, height)]; half = base;
  }
  return { at, normal, uv, half };
}

/** Adds only hidden closing polygons; every exposed point comes from vertex(). */
export function pieces(i: Dimensions): Piece[] {
  const kind = i.code & 7, hipped = !!(i.code & 8), out: Piece[] = [];
  const face = (part: number, f: number, tri = false): Face => ({ part, face: f, visible: true,
    vertices: (tri ? triangle : quad).map(([u, v]) => vertex(i, part, f, u, v)) });
  const cap = (vertices: readonly Vertex[], part: number): Face => ({ vertices, part, face: 0, visible: false });
  const closeBox = (name: string, faces: Face[], part: number): void => {
    // Side faces always have their two lower corners first and upper corners last.
    const front = faces[0].vertices, back = faces[1].vertices;
    faces.push(cap([front[0], front[1], back[0], back[1]], part));
    faces.push(cap([front[3], front[2], back[3], back[2]], part));
    out.push({ name, faces });
  };
  closeBox("wall", [0, 1, 2, 3].map((f) => face(0, f)), 0);
  if (kind === 4) closeBox("tower", [0, 1, 2, 3].map((f) => face(1, f)), 1);
  if (kind === 5 && (i.code & 64)) {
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
  if (i.code & 32) {
    const faces = [0, 1, 2, 3, 4].map((f) => face(5, f));
    const a = faces[0].vertices, b = faces[1].vertices;
    faces.push(cap([a[0], a[1], b[0], b[1]], 5));
    out.push({ name: "chimney", faces });
  }
  if (kind === 4) {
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
