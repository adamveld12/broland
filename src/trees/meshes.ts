/**
 * The two tree shapes, from one random layout each, at two resolutions: a
 * triangle soup that only the depth views are baked from, and a close-up mesh in
 * the vertex layout of uploadMeshes. Metres, y up, rooted at the origin.
 */
import type { Vec3 } from "../contracts.ts";
import type { Mesh } from "../plants/meshes.ts";

export const CONIFER = 0;
export const BROADLEAF = 1;
export const TREE_VERTEX_STRIDE = 16;

export interface Triangle {
  readonly points: readonly [Vec3, Vec3, Vec3];
  readonly color: Vec3;
}

const BARK: Vec3 = [0.09, 0.055, 0.032];
const NEEDLE: Vec3 = [0.032, 0.062, 0.02];
const LEAF: Vec3 = [0.058, 0.105, 0.02];
const BASE = -0.8;

const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** Mulberry32. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tapered prism between two points, closed to a point when r1 is 0. */
function limb(out: Triangle[], sides: number, from: Vec3, r0: number, to: Vec3, r1: number): void {
  const axis = unit(add(to, from, -1));
  const side = unit(Math.abs(axis[1]) < 0.9 ? [-axis[2], 0, axis[0]] : [1, 0, 0]);
  const other: Vec3 = [axis[1] * side[2] - axis[2] * side[1], axis[2] * side[0] - axis[0] * side[2], axis[0] * side[1] - axis[1] * side[0]];
  const ring = (i: number): Vec3 => {
    const a = (i / sides) * 2 * Math.PI;
    return add(scale(side, Math.cos(a)), other, Math.sin(a));
  };
  for (let i = 0; i < sides; i++) {
    const m = ring(i), n = ring(i + 1);
    const a = add(from, m, r0), b = add(from, n, r0), c = add(to, m, r1), d = add(to, n, r1);
    out.push({ points: [a, c, b], color: BARK });
    if (r1 > 0) out.push({ points: [b, c, d], color: BARK });
  }
}

/** Whorls of drooping boughs with upturned tips on a straight trunk, 12 m. */
function conifer(seed: number, detailed: boolean): Triangle[] {
  const out: Triangle[] = [];
  const rand = random(seed);
  const height = 12;
  limb(out, detailed ? 8 : 5, [0, BASE, 0], 0.27, [0, height - 0.5, 0], 0.03);
  const whorls = 23;
  for (let w = 0; w < whorls; w++) {
    const t = w / whorls;
    const count = t < 0.75 ? 6 : 5;
    for (let b = 0; b < count; b++) {
      const angle = (b / count) * 2 * Math.PI + w * 2.4 + rand() * 0.6;
      const y = 1.7 + t * (height - 2.1) + (rand() - 0.5) * 0.45;
      const length = (2.1 * Math.pow(1 - t, 0.85) + 0.3) * (0.72 + 0.42 * rand());
      const droop = (0.75 - 0.55 * t) * (0.8 + 0.4 * rand());
      const tone = 0.8 + 0.45 * rand();
      const forward: Vec3 = [Math.cos(angle), 0, Math.sin(angle)];
      const across: Vec3 = [-forward[2], 0, forward[0]];
      const spine = (s: number): Vec3 => add([0, y - length * droop * (s - 0.45 * s * s * s), 0], forward, length * s);
      const width = (s: number): number => 0.46 * length * (1 - s) + 0.14;
      const spray = (a: Vec3, b: Vec3, c: Vec3, light: number): void => {
        out.push({ points: [a, b, c], color: scale(NEEDLE, tone * light) });
      };
      if (detailed) {
        const n = Math.max(5, Math.round(length * 7));
        for (let i = 0; i < n; i++) {
          const s = (i + 0.3 + 0.4 * rand()) / n;
          const root = spine(s);
          for (const side of [-1, 1]) {
            const reach = width(s) * (0.7 + 0.6 * rand());
            const tip = add(add(add(root, across, side * reach), forward, reach * 0.55), [0, 1, 0], -reach * (0.15 + 0.35 * rand()));
            const half = add(root, add(tip, root, -1), 0.5);
            spray(root, add(half, forward, 0.11), tip, 1.15);
            spray(root, tip, add(half, [0, -0.1, 0]), 0.85);
          }
          spray(add(root, across, 0.07), spine(Math.min(s + 1.5 / n, 1.05)), add(root, across, -0.07), 1);
        }
      } else {
        const segments = 4;
        for (let i = 0; i < segments; i++) {
          const s = i / segments, next = (i + 1) / segments;
          const a = spine(s), c = spine(next);
          for (const side of [-1, 1]) {
            const reach = width(s + 0.5 / segments) * (0.9 + 0.5 * rand());
            const tip = add(add(add(spine(s + 0.5 / segments), across, side * reach), forward, reach * 0.45), [0, 1, 0], -reach * 0.3);
            spray(a, c, tip, side < 0 ? 1.15 : 0.9);
          }
        }
      }
    }
  }
  // The leader: a few short upright sprays.
  for (let i = 0; i < 5; i++) {
    const angle = i * 2.4;
    const x = Math.cos(angle) * 0.22, z = Math.sin(angle) * 0.22;
    out.push({
      points: [[x, height - 1, z], [0, height, 0], [-z, height - 0.95, x]],
      color: NEEDLE,
    });
  }
  return out;
}

/** An irregular crown of leaf clusters on forking limbs, 10 m. */
function broadleaf(seed: number, detailed: boolean): Triangle[] {
  const out: Triangle[] = [];
  const rand = random(seed);
  const heart: Vec3 = [0, 6.3, 0];
  const fork: Vec3 = [0.1, 3.6, -0.05];
  limb(out, detailed ? 8 : 5, [0, BASE, 0], 0.34, fork, 0.2);
  const clusters: { center: Vec3; radius: number; tone: number }[] = [];
  // Spread over the crown by a golden-angle spiral, then jittered so that the
  // outline stays lumpy; the last few fill the inside.
  const outer = 27, count = 36;
  for (let i = 0; i < count; i++) {
    const h = i < outer ? 1 - (2 * (i + 0.5)) / outer : (rand() - 0.5) * 1.2;
    const angle = i * 2.39996 + rand() * 0.7;
    const reach = (i < outer ? 0.78 + 0.34 * rand() : 0.4 * rand()) * Math.sqrt(1 - h * h);
    const center: Vec3 = [Math.cos(angle) * reach * 3.05, heart[1] + h * (h > 0 ? 3 : 2.3) + (rand() - 0.5) * 0.5, Math.sin(angle) * reach * 3.05];
    clusters.push({ center, radius: 0.62 + 0.4 * rand(), tone: 0.72 + 0.6 * rand() });
  }
  for (let i = 0; i < 7; i++) {
    const end = clusters[i * 4 + 2].center;
    limb(out, 3, fork, 0.13, end, 0.02);
  }
  for (const { center, radius, tone } of clusters) {
    const leaves = detailed ? 240 : 64;
    const size = detailed ? 0.17 : 0.3;
    for (let i = 0; i < leaves; i++) {
      const u = rand() * 2 - 1, a = rand() * 2 * Math.PI, c = Math.sqrt(1 - u * u);
      const from: Vec3 = [Math.cos(a) * c, u, Math.sin(a) * c];
      const depth = 0.45 + 0.55 * Math.sqrt(rand());
      const at = add(center, [from[0], from[1] * 0.75, from[2]], radius * depth);
      // Leaves lie roughly on their cluster's surface.
      const first = unit([rand() - 0.5, rand() - 0.5, rand() - 0.5]);
      const t = unit(add(first, from, -(first[0] * from[0] + first[1] * from[1] + first[2] * from[2])));
      const s: Vec3 = [from[1] * t[2] - from[2] * t[1], from[2] * t[0] - from[0] * t[2], from[0] * t[1] - from[1] * t[0]];
      const points: [Vec3, Vec3, Vec3] = [add(at, t, size), add(add(at, t, -size * 0.6), s, size * 0.7), add(add(at, t, -size * 0.6), s, -size * 0.7)];
      out.push({ points, color: scale(LEAF, tone * (0.6 + 0.5 * depth) * (0.95 + 0.15 * from[1])) });
    }
  }
  return out;
}

export function treeTriangles(species: number, detailed: boolean, seed: number): Triangle[] {
  return species === CONIFER ? conifer(seed + 11, detailed) : broadleaf(seed + 23, detailed);
}

/**
 * Uploads close-up meshes: position f32x3, then albedo as its square root and,
 * in alpha, the share of sky the point sees, unorm8x4. Dark linear albedos band
 * in 8 bits.
 */
export function uploadMeshes(
  device: GPUDevice,
  soups: readonly Triangle[][],
  occlusion: readonly ((p: Vec3) => number)[],
): { vertices: GPUBuffer; indices: GPUBuffer; meshes: Mesh[] } {
  const corners = soups.reduce((sum, soup) => sum + soup.length * 3, 0);
  const data = new ArrayBuffer(corners * TREE_VERTEX_STRIDE);
  const floats = new Float32Array(data);
  const bytes = new Uint8Array(data);
  const index = new Uint16Array((corners + 1) & ~1);
  const meshes: Mesh[] = [];
  let count = 0, indexCount = 0;
  soups.forEach((soup, species) => {
    const baseVertex = count, firstIndex = indexCount;
    const seen = new Map<string, number>();
    for (const triangle of soup) {
      for (const p of triangle.points) {
        const color = [...triangle.color.map((c) => Math.sqrt(c)), occlusion[species](p)].map((c) => Math.round(Math.min(c, 1) * 255));
        const key = `${p}|${color}`;
        let id = seen.get(key);
        if (id === undefined) {
          id = count - baseVertex;
          seen.set(key, id);
          floats.set(p, count * 4);
          bytes.set(color, count * TREE_VERTEX_STRIDE + 12);
          count++;
        }
        index[indexCount++] = id;
      }
    }
    meshes.push({ firstIndex, indexCount: indexCount - firstIndex, baseVertex });
  });
  const vertices = device.createBuffer({ label: "tree vertices", size: count * TREE_VERTEX_STRIDE, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(vertices, 0, data, 0, count * TREE_VERTEX_STRIDE);
  const indices = device.createBuffer({ label: "tree indices", size: index.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(indices, 0, index);
  return { vertices, indices, meshes };
}
