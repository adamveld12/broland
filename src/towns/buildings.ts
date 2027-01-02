/**
 * Town buildings: one instance a body or wing, its measures and frame, sent once
 * per grounded square. All share the mesh of shape.ts, as collision does.
 */
import type { Body } from "../bodies/body.ts";
import type { Lighting, ShadowCascade } from "../contracts.ts";
import source from "./buildings.wgsl" with { type: "text" };
import { groundedParts, partFrame, type Part } from "./geometry.ts";
import { Plane } from "./plane.ts";
import { groupsOf, MEASURES, measures, template, TEMPLATE_VERTICES, TEMPLATE_WORDS } from "./shape.ts";
import { mean, SQUARE, Squares, tile, type Ground, type Tile, type TileMesh } from "./squares.ts";
import type { Looks, Lot, Standing } from "./types.ts";
import { drawTriangles, wire } from "../wireframe.ts";

const REACH = 6000;
/** Bytes of `Instance` in buildings.wgsl. */
const STRIDE = 144;

interface Square extends Tile {
  readonly index: number;
  readonly lots: Lot[];
  instances: GPUBuffer | null;
  bindGroup: GPUBindGroup | null;
  /** Instances with the ridge along the width, which come first, and all of them. */
  acrossCount: number;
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
      vertices: template(),
      buffers: [{ arrayStride: TEMPLATE_WORDS * 4, attributes: [
        ...Array.from({ length: 9 }, (_, i): GPUVertexAttribute => ({ shaderLocation: i, offset: 16 * i, format: "float32x4" })),
        { shaderLocation: 9, offset: 144, format: "uint32x4" },
        { shaderLocation: 10, offset: 160, format: "uint32x4" },
        { shaderLocation: 11, offset: 176, format: "uint32x3" },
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
        lots: [], instances: null, bindGroup: null, acrossCount: 0, count: 0, waiting: true }));
      square.lots.push(lot);
      // A large lot may reach well over its square's edge, and the ground under all of it counts.
      const reach = Math.hypot(lot.x - (i + 0.5) * SQUARE, lot.y - (j + 0.5) * SQUARE) + Math.hypot(lot.width, lot.depth) / 2;
      square.reach = Math.max(square.reach, reach);
      square.radius = square.reach;
    }
    const list = [...squares.values()];
    return { ...this.frame(list.map((s) => s.centre), list), plane, looks };
  }
  protected waits(square: Square): boolean { return square.waiting; }
  protected spoil(square: Square): void { square.waiting = true; }

  protected drawMesh(pass: GPURenderPassEncoder, mesh: Mesh, cascade: ShadowCascade | null): void {
    for (const square of mesh.squares) {
      if (!square.bindGroup || (cascade ? square.distance - square.radius > 1.5 * cascade.radius : !square.seen)) continue;
      pass.setBindGroup(1, square.bindGroup);
      const { acrossCount, count } = square;
      const lined = !cascade && wire.towns;
      if (acrossCount > 0) drawTriangles(pass, lined, TEMPLATE_VERTICES, acrossCount);
      if (count > acrossCount) drawTriangles(pass, lined, TEMPLATE_VERTICES, count - acrossCount, TEMPLATE_VERTICES, acrossCount);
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
    // The two ways of the ridge are drawn from two halves of the shared mesh.
    const across = parts.filter((p) => !(p.code & 16));
    const ordered = across.length === parts.length ? across : [...across, ...parts.filter((p) => p.code & 16)];
    const frames = ordered.map((p) => partFrame(this.body.radius, p));
    const bytes = new ArrayBuffer(ordered.length * STRIDE), floats = new Float32Array(bytes), words = new Uint32Array(bytes);
    const colours = new Uint8Array(bytes);
    const origin = mesh.origins[square.index], centre = mean(frames.map((f) => f.origin));
    let radius = 0;
    for (let i = 0; i < ordered.length; i++) {
      const part = ordered[i], { origin: foot, up, front } = frames[i], o = (i * STRIDE) / 4;
      floats.set([foot[0] - origin[0], foot[1] - origin[1], foot[2] - origin[2]], o);
      words[o + 3] = (part.code | (square.index << 16)) >>> 0;
      floats.set(up, o + 4);
      words[o + 7] = part.seed >>> 0;
      floats.set(front, o + 8);
      words[o + 11] = groupsOf(part.code);
      for (let k = 0; k < 3; k++) {
        colours[4 * (o + 12) + k] = Math.round(part.wallColour[k] * 255);
        colours[4 * (o + 13) + k] = Math.round(part.roofColour[k] * 255);
      }
      const m = measures(part);
      for (let k = 0; k < MEASURES; k++) floats[o + 14 + k] = m[k];
      // A ball around the lot and all that stands on it, the spire of a church included.
      const top = part.floor + part.wall + part.roof + ((part.code & 7) === 4 ? 18 : 1);
      radius = Math.max(radius, Math.hypot(foot[0] - centre[0], foot[1] - centre[1], foot[2] - centre[2])
        + Math.hypot(part.halfWidth + 1, part.halfDepth + 1, top));
    }
    square.centre = centre; square.radius = radius; square.acrossCount = across.length; square.count = ordered.length;
    // Not mappedAtCreation: WebKit loses data written that way.
    square.instances = this.device.createBuffer({ size: bytes.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(square.instances, 0, bytes);
    square.bindGroup = this.device.createBindGroup({ layout: this.originLayout, entries: [
      { binding: 0, resource: { buffer: mesh.buffer } },
      { binding: 1, resource: { buffer: square.instances } },
    ] });
    this.meshBytes += square.instances.size;
  }

  private release(square: Square): void {
    if (!square.instances) return;
    this.meshBytes -= square.instances.size;
    square.instances.destroy();
    square.instances = null; square.bindGroup = null;
  }
  protected free(mesh: Mesh): void {
    for (const square of mesh.squares) this.release(square);
  }
}
