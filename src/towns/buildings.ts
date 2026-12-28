/** Town buildings: CPU faces sent once per grounded square, shared with collision. */
import type { Body } from "../bodies/body.ts";
import type { Lighting, ShadowCascade, Vec3 } from "../contracts.ts";
import source from "./buildings.wgsl" with { type: "text" };
import { groundedParts, orient, partGeometry, type Part } from "./geometry.ts";
import { Plane } from "./plane.ts";
import { mean, SQUARE, Squares, tile, type Ground, type Tile, type TileMesh } from "./squares.ts";
import type { Looks, Lot, Standing } from "./types.ts";

const REACH = 6000;
/** Position, normal, UV, half-face, local height, part/face and descriptor index. */
const STRIDE = 48;
/** Material and dimensions are shared by every vertex of a body or wing. */
const DESCRIPTOR = 24;

interface Square extends Tile {
  readonly index: number;
  readonly lots: Lot[];
  vertices: GPUBuffer | null;
  descriptors: GPUBuffer | null;
  bindGroup: GPUBindGroup | null;
  count: number;
  waiting: boolean;
}
interface Mesh extends TileMesh<Square> {
  readonly plane: Plane;
  readonly looks: Looks;
}

export class Buildings extends Squares<Square, Mesh> {
  constructor(device: GPUDevice, body: Body, frameLayout: GPUBindGroupLayout, lighting: Lighting,
    casterLayout: GPUBindGroupLayout, ground: Ground) {
    super(device, body, frameLayout, lighting, casterLayout, ground, {
      label: "buildings", casterLabel: "building shadows", source,
      vertices: new Float32Array(12),
      buffers: [{ arrayStride: STRIDE, attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x2" },
        { shaderLocation: 3, offset: 32, format: "float32x2" },
        { shaderLocation: 4, offset: 40, format: "uint32x2" },
      ] }],
      origins: "read-only-storage", descriptors: true, reach: REACH, keepsFar: true,
    });
  }

  protected plan({ origin, lots, looks }: Standing): Mesh | null {
    if (lots.length === 0) return null;
    const plane = new Plane(this.body.radius, origin);
    const height = this.body.radius + this.ground.heightAt(origin);
    const squares = new Map<string, Square>();
    for (const lot of lots) {
      const i = Math.floor(lot.x / SQUARE), j = Math.floor(lot.y / SQUARE), key = `${i}:${j}`;
      let square = squares.get(key);
      if (!square) squares.set(key, (square = { ...tile(plane, i, j, height), index: squares.size,
        lots: [], vertices: null, descriptors: null, bindGroup: null, count: 0, waiting: true }));
      square.lots.push(lot);
    }
    const list = [...squares.values()];
    return { ...this.frame(origin, list.map((s) => s.centre), list), plane, looks };
  }
  protected waits(square: Square): boolean { return square.waiting; }
  protected spoil(square: Square): void { square.waiting = true; }

  protected drawMesh(pass: GPURenderPassEncoder, mesh: Mesh, cascade: ShadowCascade | null): void {
    for (const square of mesh.squares) {
      if (!square.vertices || !square.bindGroup || (cascade ? square.distance - square.radius > 1.5 * cascade.radius : !square.seen)) continue;
      pass.setBindGroup(1, square.bindGroup);
      pass.setVertexBuffer(0, square.vertices);
      pass.draw(square.count);
    }
  }

  protected *stand(mesh: Mesh, square: Square): Generator<void, void> {
    const parts: Part[] = [];
    for (const lot of square.lots) {
      const grounded = groundedParts(mesh.plane, mesh.looks, lot, this.ground);
      if (grounded) parts.push(...grounded);
      yield;
    }
    this.keep(mesh, square, parts);
  }

  private keep(mesh: Mesh, square: Square, parts: readonly Part[]): void {
    this.release(square);
    square.waiting = false;
    if (parts.length === 0) return;
    const geometries = parts.map((p) => partGeometry(this.body.radius, p));
    let count = 0;
    for (const g of geometries) for (const piece of g.pieces) for (const face of piece.faces) {
      if (face.visible) count += (face.vertices.length - 2) * 3;
    }
    const bytes = new ArrayBuffer(count * STRIDE), floats = new Float32Array(bytes), words = new Uint32Array(bytes);
    const materials = new ArrayBuffer(parts.length * DESCRIPTOR), data = new DataView(materials);
    const origin = mesh.origins[square.index], centre = mean(geometries.map((g) => g.origin));
    let radius = 0, cursor = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i], g = geometries[i], o = i * DESCRIPTOR;
      data.setUint32(o, (part.code | (square.index << 16)) >>> 0, true);
      data.setUint32(o + 4, part.seed >>> 0, true);
      for (let k = 0; k < 3; k++) {
        data.setUint8(o + 8 + k, Math.round(part.wallColour[k] * 255));
        data.setUint8(o + 12 + k, Math.round(part.roofColour[k] * 255));
      }
      data.setFloat32(o + 16, part.wall, true); data.setFloat32(o + 20, part.roof, true);
      for (const piece of g.pieces) for (const face of piece.faces) {
        if (!face.visible) continue;
        for (let j = 1; j + 1 < face.vertices.length; j++) for (const k of [0, j, j + 1]) {
          const v = face.vertices[k], p = orient(g, v.at), n = orient(g, v.normal);
          const at: Vec3 = [g.origin[0] - origin[0] + p[0], g.origin[1] - origin[1] + p[1], g.origin[2] - origin[2] + p[2]];
          floats.set(at, cursor); floats.set(n, cursor + 3); floats.set(v.uv, cursor + 6);
          floats[cursor + 8] = v.half; floats[cursor + 9] = v.at[1];
          words[cursor + 10] = face.part * 8 + face.face; words[cursor + 11] = i;
          cursor += STRIDE / 4;
          radius = Math.max(radius, Math.hypot(g.origin[0] - centre[0] + p[0], g.origin[1] - centre[1] + p[1], g.origin[2] - centre[2] + p[2]));
        }
      }
    }
    square.centre = centre; square.radius = radius; square.count = count;
    square.vertices = this.device.createBuffer({ size: bytes.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    square.descriptors = this.device.createBuffer({ size: materials.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(square.vertices, 0, bytes);
    this.device.queue.writeBuffer(square.descriptors, 0, materials);
    square.bindGroup = this.device.createBindGroup({ layout: this.originLayout, entries: [
      { binding: 0, resource: { buffer: mesh.buffer } },
      { binding: 1, resource: { buffer: square.descriptors } },
    ] });
    this.meshBytes += square.vertices.size + square.descriptors.size;
  }

  private release(square: Square): void {
    for (const buffer of [square.vertices, square.descriptors]) {
      if (!buffer) continue;
      this.meshBytes -= buffer.size; buffer.destroy();
    }
    square.vertices = null; square.descriptors = null; square.bindGroup = null;
  }
  protected free(mesh: Mesh): void {
    for (const square of mesh.squares) this.release(square);
  }
}
