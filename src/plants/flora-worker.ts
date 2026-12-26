/**
 * Builds every species' meshes and paints the atlas, off the main thread. Sends
 * one message and is done.
 */
import { paintAtlas, SPECIES, type Atlas, type PlantMesh } from "../flora/index.ts";
import { formOf } from "../forest/density.ts";
import { LAYER_GRASS, LAYER_SHRUB, LAYER_TREE } from "./place.ts";
import { DEPTH_SIZE, VERTEX_STRIDE, VIEW_AXES, VIEWS } from "./shared.ts";

export interface MeshRange {
  readonly firstIndex: number;
  readonly indexCount: number;
  readonly baseVertex: number;
}

export interface SpeciesModel {
  /** LAYER_GRASS, LAYER_SHRUB or LAYER_TREE. */
  readonly layer: number;
  /** Height of the mesh, metres. */
  readonly height: number;
  readonly reach: number;
  /** How far the wind bends it, 0 to 1. */
  readonly flex: number;
  readonly tint: readonly [number, number, number];
  /** Sphere about (0, centre, 0) that holds the mesh, and the height of its top. */
  readonly centre: number;
  readonly radius: number;
  readonly top: number;
  /** Near and middle detail. */
  readonly meshes: readonly [MeshRange, MeshRange];
}

export interface Flora {
  readonly species: readonly SpeciesModel[];
  readonly vertices: ArrayBuffer;
  readonly indices: Uint16Array<ArrayBuffer>;
  /** For trees, per species and view: how far it reaches right, up, left and down, in radii. */
  readonly extents: Float32Array<ArrayBuffer>;
  readonly atlas: Atlas;
}

const LAYER_OF = { grass: LAYER_GRASS, shrub: LAYER_SHRUB, tree: LAYER_TREE } as const;
/** Cells per side of the occlusion grid. */
const N = 24;

/** Share of the upper sky seen from each vertex of a mesh, from its leaf area on a grid. */
function skySeen(mesh: PlantMesh, centre: number, radius: number): Float32Array {
  const { positions: p, indices } = mesh;
  const cell = (2 * radius) / N;
  const density = new Float32Array(N * N * N);
  const seen = new Float32Array(N * N * N).fill(-1);
  const index = (x: number, y: number, z: number): number => {
    const i = Math.floor((x + radius) / cell), j = Math.floor((y - centre + radius) / cell), k = Math.floor((z + radius) / cell);
    return i < 0 || j < 0 || k < 0 || i >= N || j >= N || k >= N ? -1 : i + N * (j + N * k);
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const at = index((p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3);
    // Randomly turned cards, partly clear, cover about a third of their area in any direction.
    if (at >= 0) density[at] += (0.3 * area) / cell ** 3;
  }
  const rays: [number, number, number][] = [];
  for (let i = 0; i < 8; i++) {
    const up = Math.sqrt(1 - (i + 0.5) / 8), flat = Math.sqrt(1 - up * up), angle = i * 2.39996;
    rays.push([Math.cos(angle) * flat * cell, up * cell, Math.sin(angle) * flat * cell]);
  }
  const out = new Float32Array(p.length / 3).fill(1);
  for (let v = 0; v < out.length; v++) {
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    const at = index(x, y, z);
    if (at < 0) continue;
    if (seen[at] < 0) {
      let sum = 0;
      for (const [dx, dy, dz] of rays) {
        let depth = 0;
        for (let s = 1, next = index(x + dx, y + dy, z + dz); next >= 0; s++, next = index(x + dx * s, y + dy * s, z + dz * s)) {
          depth += density[next] * cell;
        }
        sum += Math.exp(-depth);
      }
      seen[at] = sum / rays.length;
    }
    out[v] = seen[at];
  }
  return out;
}

const float = new Float32Array(1);
const bits = new Uint32Array(float.buffer);
/** The half-precision bits of a number of moderate size. */
function half(value: number): number {
  float[0] = value;
  const x = bits[0];
  const exponent = ((x >>> 23) & 255) - 112;
  if (exponent <= 0) return (x >>> 16) & 0x8000;
  return ((x >>> 16) & 0x8000) | ((exponent << 10) + ((x & 0x7fffff) + 0x1000 >>> 13));
}

const snorm = (v: number): number => Math.round(Math.min(Math.max(v, -1), 1) * 127);

/** `report` gets the share done so far. */
function build(report: (share: number) => void): Flora {
  const atlas = paintAtlas();
  const steps = 2 * SPECIES.length;
  const built = SPECIES.map((s, id) => {
    report(id / steps);
    return [s.build(1, 0), s.build(1, 1)] as const;
  });
  let vertexCount = 0, indexCount = 0;
  for (const meshes of built) {
    for (const mesh of meshes) {
      vertexCount += mesh.tiles.length;
      indexCount += mesh.indices.length;
    }
  }
  const vertices = new ArrayBuffer(vertexCount * VERTEX_STRIDE);
  const shorts = new Uint16Array(vertices);
  const bytes = new Uint8Array(vertices);
  const signed = new Int8Array(vertices);
  const indices = new Uint16Array((indexCount + 1) & ~1);
  const extents = new Float32Array(SPECIES.length * VIEWS * 4);
  let vertex = 0, index = 0;

  const species = SPECIES.map((spec, id): SpeciesModel => {
    report((SPECIES.length + id) / steps);
    const layer = LAYER_OF[formOf(spec)];
    const near = built[id][0].positions;
    let low = 0, top = 0;
    for (let at = 1; at < near.length; at += 3) {
      low = Math.min(low, near[at]);
      top = Math.max(top, near[at]);
    }
    // The buried foot of the stem needs no texels.
    low = Math.max(low, -0.2);
    const centre = (low + top) / 2;
    let radius = 0;
    for (let at = 0; at < near.length; at += 3) {
      radius = Math.max(radius, Math.hypot(near[at], Math.max(near[at + 1], low) - centre, near[at + 2]));
    }
    radius *= 1.02;

    if (layer === LAYER_TREE) {
      // Corners thinned to one per texel or so.
      const sparse = new Map<number, number>();
      const step = DEPTH_SIZE / 2 / radius;
      for (let at = 0; at < near.length; at += 3) {
        sparse.set(Math.round(near[at] * step) + 1024 * (Math.round(near[at + 1] * step) + 1024 * Math.round(near[at + 2] * step)), at);
      }
      const outline = [...sparse.values()];
      VIEW_AXES.forEach(({ right, up }, view) => {
        let minX = 0, maxX = 0, minY = 0, maxY = 0;
        for (const at of outline) {
          const px = near[at], py = Math.max(near[at + 1], low) - centre, pz = near[at + 2];
          const x = px * right[0] + pz * right[2];
          const y = px * up[0] + py * up[1] + pz * up[2];
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
        const margin = 2 / DEPTH_SIZE;
        extents.set(
          [maxX / radius + margin, maxY / radius + margin, -minX / radius + margin, -minY / radius + margin],
          (id * VIEWS + view) * 4,
        );
      });
    }

    const meshes = built[id].map((mesh): MeshRange => {
      const sky = layer === LAYER_TREE ? skySeen(mesh, centre, radius) : null;
      const range = { firstIndex: index, indexCount: mesh.indices.length, baseVertex: vertex };
      indices.set(mesh.indices, index);
      index += mesh.indices.length;
      for (let v = 0; v < mesh.tiles.length; v++, vertex++) {
        const s = vertex * (VERTEX_STRIDE / 2), b = vertex * VERTEX_STRIDE;
        for (let k = 0; k < 3; k++) shorts[s + k] = half(mesh.positions[v * 3 + k]);
        shorts[s + 3] = half(sky ? sky[v] : 1);
        shorts[s + 4] = half(mesh.uvs[v * 2]);
        shorts[s + 5] = half(mesh.uvs[v * 2 + 1]);
        for (let k = 0; k < 3; k++) {
          signed[b + 12 + k] = snorm(mesh.normals[v * 3 + k]);
          bytes[b + 16 + k] = Math.round(Math.min(Math.sqrt(mesh.colors[v * 3 + k] / 2), 1) * 255);
        }
        signed[b + 15] = snorm(mesh.sway[v]);
        bytes[b + 19] = mesh.tiles[v] + 128 * atlas.foliage[mesh.tiles[v]];
      }
      return range;
    }) as [MeshRange, MeshRange];

    // Kinds built without sway, such as cacti, stay stiff.
    let loosest = 0;
    for (const sway of built[id][0].sway) loosest = Math.max(loosest, sway);
    const flex = Math.min(2 * loosest, 1);

    return { layer, height: (spec.height[0] + spec.height[1]) / 2, reach: spec.reach, tint: [...spec.tint], flex, centre, radius, top, meshes };
  });

  return { species, vertices, indices, extents, atlas };
}

const flora = build((share) => postMessage(share));
postMessage(flora, {
  transfer: [flora.vertices, flora.indices.buffer, flora.extents.buffer, ...flora.atlas.levels.map((l) => l.buffer), flora.atlas.foliage.buffer],
});
close();
