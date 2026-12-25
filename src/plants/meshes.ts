/**
 * Low-poly plant meshes in metres at scale 1, y up, rooted at the origin and
 * reaching a little below it so that height errors never show a gap.
 *
 * In impostor meshes x is the side and y the height; the shader turns them to
 * the camera.
 */
import type { Vec3 } from "../contracts.ts";

/** Bytes per vertex: position f32x3, normal snorm8x4, colour + sway unorm8x4. */
export const VERTEX_STRIDE = 20;

export interface Mesh {
  readonly firstIndex: number;
  readonly indexCount: number;
  readonly baseVertex: number;
}

export const LAYER_GRASS = 0;
export const LAYER_SHRUB = 1;
export const LAYER_TREE = 2;

class Builder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];
  private baseVertex = 0;
  private firstIndex = 0;

  private vertex(p: Vec3, n: Vec3, color: Vec3, sway: number): number {
    const length = Math.hypot(n[0], n[1], n[2]) || 1;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0] / length, n[1] / length, n[2] / length, 0);
    // Stored as the square root: dark linear albedos band in 8 bits.
    this.colors.push(Math.sqrt(color[0]), Math.sqrt(color[1]), Math.sqrt(color[2]), sway);
    return this.positions.length / 3 - 1 - this.baseVertex;
  }

  /** Open cone or tapered prism from radius r0 at y0 to radius r1 at y1. */
  frustum(sides: number, y0: number, r0: number, y1: number, r1: number, color: Vec3, sway: number): void {
    const low: number[] = [], high: number[] = [];
    const slope = (r0 - r1) / (y1 - y0);
    const shade: Vec3 = [color[0] * 0.6, color[1] * 0.6, color[2] * 0.6];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
      low.push(this.vertex([c * r0, y0, s * r0], [c, slope, s], shade, sway * 0.5));
      high.push(this.vertex([c * r1, y1, s * r1], [c, slope, s], color, sway));
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.indices.push(low[i], high[i], low[j]);
      if (r1 > 0) this.indices.push(low[j], high[i], high[j]);
    }
  }

  /**
   * Lumpy ball of 20 triangles, or 80 when `fine`. Normals lean away from
   * `heart`, the middle of the whole crown, so that clusters shade as one.
   */
  blob(center: Vec3, rx: number, ry: number, fine: boolean, color: Vec3, sway: number, heart: Vec3 = center): void {
    const { points, faces } = icosphere(fine);
    const ids = points.map((p, i) => {
      // Fixed pseudo-random bumps.
      const bump = 0.7 + 0.6 * Math.abs((Math.sin(i * 12.9898 + center[0] * 7 + center[1] * 3) * 43758.5453) % 1);
      const at: Vec3 = [center[0] + p[0] * rx * bump, center[1] + p[1] * ry * bump, center[2] + p[2] * rx * bump];
      const light = 0.95 + 0.15 * p[1] + 0.5 * (bump - 1);
      return this.vertex(
        at,
        [p[0] + (at[0] - heart[0]) / rx, p[1] + (at[1] - heart[1]) / ry, p[2] + (at[2] - heart[2]) / rx],
        [color[0] * light, color[1] * light, color[2] * light],
        sway,
      );
    });
    for (const f of faces) this.indices.push(ids[f]);
  }

  /** A ragged skirt of conifer boughs: every other rim point reaches out and droops. */
  tier(points: number, y: number, radius: number, height: number, turn: number, color: Vec3, sway: number): void {
    const apex = this.vertex([0, y + height, 0], [0, 1, 0], [color[0] * 0.85, color[1] * 0.85, color[2] * 0.85], sway);
    const rim: number[] = [];
    for (let i = 0; i < points; i++) {
      const a = (i / points) * 2 * Math.PI + turn, c = Math.cos(a), s = Math.sin(a);
      const tip = i % 2 === 0;
      const r = tip ? radius : radius * 0.62;
      const light = tip ? 1.25 : 0.8;
      rim.push(this.vertex(
        [c * r, tip ? y - radius * 0.14 : y + radius * 0.1, s * r],
        [c, 0.6, s],
        [color[0] * light, color[1] * light, color[2] * light],
        sway,
      ));
    }
    for (let i = 0; i < points; i++) this.indices.push(rim[i], apex, rim[(i + 1) % points]);
  }

  /** Curved blade of three triangles, or a single one. */
  blade(angle: number, reach: number, lean: number, height: number, width: number, color: Vec3, curved: boolean): void {
    const c = Math.cos(angle), s = Math.sin(angle);
    const at = (out: number, y: number, side: number): Vec3 => [c * out - s * side, y, s * out + c * side];
    const normal: Vec3 = [c * 0.35, 1, s * 0.35];
    const dark: Vec3 = [color[0] * 0.55, color[1] * 0.55, color[2] * 0.55];
    const a = this.vertex(at(reach, -0.08, -width), normal, dark, 0);
    const b = this.vertex(at(reach, -0.08, width), normal, dark, 0);
    const tip = this.vertex(at(reach + lean, height, 0), normal, [color[0] * 1.3, color[1] * 1.25, color[2]], 1);
    if (!curved) {
      this.indices.push(a, b, tip);
      return;
    }
    const d = this.vertex(at(reach + lean * 0.3, height * 0.6, -width * 0.6), normal, color, 0.4);
    const e = this.vertex(at(reach + lean * 0.3, height * 0.6, width * 0.6), normal, color, 0.4);
    this.indices.push(a, b, d, b, e, d, d, e, tip);
  }

  /** Flat silhouette given as (side, height) pairs, fanned from the first. */
  card(outline: readonly (readonly [number, number])[], color: Vec3, sway: number): void {
    const top = Math.max(...outline.map((p) => p[1]));
    const ids = outline.map(([x, y]) => {
      const light = 0.65 + 0.55 * Math.max(y / top, 0);
      return this.vertex([x, y, 0], [x * 0.6, 0.7, 0.5], [color[0] * light, color[1] * light, color[2] * light], sway);
    });
    for (let i = 2; i < ids.length; i++) this.indices.push(ids[0], ids[i - 1], ids[i]);
  }

  finish(): Mesh {
    const mesh = { firstIndex: this.firstIndex, indexCount: this.indices.length - this.firstIndex, baseVertex: this.baseVertex };
    this.firstIndex = this.indices.length;
    this.baseVertex = this.positions.length / 3;
    return mesh;
  }

  upload(device: GPUDevice): { vertices: GPUBuffer; indices: GPUBuffer } {
    const count = this.positions.length / 3;
    const data = new ArrayBuffer(count * VERTEX_STRIDE);
    const floats = new Float32Array(data);
    const normals = new Int8Array(data);
    const colors = new Uint8Array(data);
    for (let v = 0; v < count; v++) {
      floats.set(this.positions.slice(v * 3, v * 3 + 3), v * 5);
      for (let k = 0; k < 4; k++) {
        normals[v * VERTEX_STRIDE + 12 + k] = Math.round(this.normals[v * 4 + k] * 127);
        colors[v * VERTEX_STRIDE + 16 + k] = Math.round(Math.min(this.colors[v * 4 + k], 1) * 255);
      }
    }
    const vertices = device.createBuffer({ label: "plant vertices", size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(vertices, 0, data);
    const index = new Uint16Array((this.indices.length + 1) & ~1);
    index.set(this.indices);
    const indices = device.createBuffer({ label: "plant indices", size: index.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(indices, 0, index);
    return { vertices, indices };
  }
}

/** Unit icosahedron, optionally with every face split in four. */
function icosphere(fine: boolean): { points: Vec3[]; faces: number[] } {
  const unit = (x: number, y: number, z: number): Vec3 => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };
  const g = 1.618;
  const points = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]]
    .map(([x, y, z]) => unit(x, y, z));
  let faces = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  if (!fine) return { points, faces };
  const middles = new Map<number, number>();
  const middle = (a: number, b: number): number => {
    const key = Math.min(a, b) * 64 + Math.max(a, b);
    let index = middles.get(key);
    if (index === undefined) {
      const p = points[a], q = points[b];
      index = points.push(unit(p[0] + q[0], p[1] + q[1], p[2] + q[2])) - 1;
      middles.set(key, index);
    }
    return index;
  };
  const split: number[] = [];
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i], b = faces[i + 1], c = faces[i + 2];
    const ab = middle(a, b), bc = middle(b, c), ca = middle(c, a);
    split.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  }
  return { points, faces: split };
}

/**
 * meshes[layer][species][lod]: lod 0 full, 1 simple, 2 impostor.
 * casters[species]: the few triangles that stand for a tree in the far shadow maps.
 */
export function buildMeshes(device: GPUDevice): { vertices: GPUBuffer; indices: GPUBuffer; meshes: Mesh[][][]; casters: Mesh[] } {
  const b = new Builder();
  const bark: Vec3 = [0.09, 0.055, 0.032];
  const conifer: Vec3 = [0.022, 0.065, 0.028];
  const leaf: Vec3 = [0.055, 0.115, 0.022];
  const shrubLeaf: Vec3 = [0.065, 0.105, 0.03];
  const blade: Vec3 = [0.095, 0.165, 0.035];

  const grass: Mesh[] = [];
  for (let i = 0; i < 9; i++) b.blade(i * 2.4, 0.06 + 0.035 * (i % 4), 0.1 + 0.05 * (i % 3), 0.28 + 0.07 * (i % 4), 0.022, blade, true);
  grass.push(b.finish());
  for (let i = 0; i < 4; i++) b.blade(i * 2.4, 0.1, 0.15, 0.34 + 0.07 * (i % 3), 0.06, blade, false);
  grass.push(b.finish());
  b.card([[0, 0.46], [-0.3, -0.05], [0.3, -0.05]], blade, 0.5);
  grass.push(b.finish());

  const shrub: Mesh[] = [];
  const bush: Vec3 = [0, 0.3, 0];
  b.blob([0, 0.6, 0], 0.7, 0.7, true, shrubLeaf, 0.3, bush);
  b.blob([0.55, 0.38, 0.25], 0.52, 0.5, true, shrubLeaf, 0.3, bush);
  b.blob([-0.38, 0.34, -0.45], 0.52, 0.55, true, shrubLeaf, 0.3, bush);
  shrub.push(b.finish());
  b.blob([0, 0.45, 0], 1.05, 0.85, false, shrubLeaf, 0.3);
  shrub.push(b.finish());
  b.card([[0, 0.5], [0.9, -0.1], [0.95, 0.6], [0.6, 0.95], [0.25, 1.2], [-0.2, 1.05], [-0.65, 1.05], [-0.95, 0.55], [-0.9, -0.1], [0.9, -0.1]], shrubLeaf, 0);
  shrub.push(b.finish());

  const pine: Mesh[] = [];
  b.frustum(6, -0.8, 0.28, 4, 0.16, bark, 0);
  for (let i = 0; i < 8; i++) {
    b.tier(16, 2 + i * 1.18, 3 - i * 0.31, 2.4 - i * 0.08, i * 2.4, conifer, 0.2 + i * 0.1);
  }
  pine.push(b.finish());
  b.frustum(3, -0.8, 0.3, 2.5, 0.2, bark, 0);
  b.tier(12, 2.1, 3, 4.6, 0, conifer, 0.3);
  b.tier(10, 5, 2.3, 4, 1.3, conifer, 0.6);
  b.tier(8, 7.9, 1.6, 4.1, 2.6, conifer, 0.9);
  pine.push(b.finish());
  b.card([[0, 5], [2.9, 1.7], [1.2, 2.3], [2.3, 4.8], [1, 5.2], [1.7, 7.8], [0.7, 8.2], [0, 12], [-0.7, 8.2], [-1.7, 7.8], [-1, 5.2], [-2.3, 4.8], [-1.2, 2.3], [-2.9, 1.7], [-0.3, 1.8], [-0.25, -0.3], [0.25, -0.3], [0.3, 1.8], [2.9, 1.7]], conifer, 0);
  pine.push(b.finish());

  const broadleaf: Mesh[] = [];
  const heart: Vec3 = [0, 6.2, 0];
  b.frustum(6, -0.8, 0.36, 5.5, 0.16, bark, 0);
  b.blob([0.2, 7.7, -0.1], 2.5, 2.2, true, leaf, 0.7, heart);
  b.blob([2, 5.6, 0.8], 2.1, 1.8, true, leaf, 0.5, heart);
  b.blob([-1.9, 5.9, 0.5], 2, 1.7, true, leaf, 0.5, heart);
  b.blob([-0.1, 5.3, -1.9], 2.2, 1.7, true, leaf, 0.5, heart);
  broadleaf.push(b.finish());
  b.frustum(3, -0.8, 0.4, 4.6, 0.25, bark, 0);
  b.blob([0, 6.4, 0], 3.5, 3.4, true, leaf, 0.6);
  broadleaf.push(b.finish());
  b.card([[0, 6.4], [0.3, 3], [2.4, 3.5], [3.6, 5], [3.2, 6.3], [3.5, 7.8], [2, 8.6], [1.4, 9.9], [-0.2, 9.5], [-1.7, 9.8], [-2.3, 8.5], [-3.5, 7.6], [-3.1, 6.2], [-3.6, 4.8], [-2.2, 3.4], [-0.3, 3], [0.3, 3]], leaf, 0);
  b.card([[-0.25, -0.3], [0.25, -0.3], [0.25, 3.2], [-0.25, 3.2]], bark, 0);
  broadleaf.push(b.finish());

  const casters: Mesh[] = [];
  b.frustum(5, 1.8, 2.8, 12, 0, conifer, 0);
  casters.push(b.finish());
  b.blob([0, 6.4, 0], 3.4, 3.3, false, leaf, 0);
  casters.push(b.finish());

  const meshes: Mesh[][][] = [];
  meshes[LAYER_GRASS] = [grass];
  meshes[LAYER_SHRUB] = [shrub];
  meshes[LAYER_TREE] = [pine, broadleaf];
  return { ...b.upload(device), meshes, casters };
}
