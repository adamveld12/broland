/**
 * What the drawing of buildings and of borders shares: a town is cut in squares,
 * which are culled by distance and view and stood on the ground a few a frame,
 * the nearest first. Positions are kept from origins, which are sent only when
 * the camera moves.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type Lighting, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import { normalize, rotate } from "../nav/math.ts";
import type { VectorRegion } from "../vector/types.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import type { Plane } from "./plane.ts";
import type { Standing, TownId } from "./types.ts";
import { sequenceLines, wire, wirePipeline } from "../wireframe.ts";

/** Side of the squares, metres. */
export const SQUARE = 128;
/** Milliseconds a frame for standing things on the ground: as a rule, and until those of a town that has just come stand. */
const BUDGET = 1;
const FIRST_BUDGET = 4;

export interface Ground {
  heightAt(dir: Vec3): number;
  edges(dir: Vec3): { readonly road: number; readonly roadway: number };
}

export interface Tile {
  /** Of its middle on the town's plane. */
  readonly dir: Vec3;
  /** What is culled: a ball from the planet's centre, round its middle until what stands there is known. */
  centre: Vec3;
  radius: number;
  /** How far the ground under what stands there reaches from `dir`, metres. */
  reach: number;
  /** From the camera, at the last update. */
  distance: number;
  seen: boolean;
}

export interface TileMesh<S extends Tile> {
  /** A ball around all squares. */
  readonly centre: Vec3;
  readonly radius: number;
  readonly squares: readonly S[];
  /** What instances are measured from, from the planet's centre. */
  readonly origins: readonly Vec3[];
  /** `origins` from the camera, and the buffer that holds that. */
  readonly data: Float32Array<ArrayBuffer>;
  readonly buffer: GPUBuffer;
  readonly bindGroup: GPUBindGroup | null;
  /** Within reach at the last update, so its origins are current. */
  near: boolean;
}

/** The square at `i`, `j` of a town's plane, `height` metres from the planet's centre. */
export function tile(plane: Plane, i: number, j: number, height: number): Tile {
  const dir = plane.from((i + 0.5) * SQUARE, (j + 0.5) * SQUARE);
  return { dir, centre: [dir[0] * height, dir[1] * height, dir[2] * height], radius: SQUARE, reach: SQUARE, distance: Infinity, seen: false };
}

export function mean(points: readonly Vec3[]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  return [x / points.length, y / points.length, z / points.length];
}

interface Entry<M> {
  standing: Standing;
  /** What is being shown. */
  mesh: M | null;
  /** That of a changed town, shown once it is built. */
  next: M | null;
}

interface Job<S extends Tile, M> {
  readonly mesh: M;
  readonly square: S;
  readonly steps: Generator<void, void>;
}

interface Kind {
  readonly label: string;
  readonly casterLabel: string;
  /** The shaders, cut in two at `//#shadow` and `//#scene`. */
  readonly source: string;
  /** The unit mesh. */
  readonly vertices: Float32Array<ArrayBuffer>;
  readonly buffers: GPUVertexBufferLayout[];
  /** How the shaders take the origins. */
  readonly origins: "uniform" | "read-only-storage";
  /** Per-square building material descriptors alongside the origins. */
  readonly descriptors?: boolean;
  /** Drawn this far, and from no higher, metres. */
  readonly reach: number;
  /** Whether what is out of reach is stood and kept too; else it is freed. */
  readonly keepsFar: boolean;
}

export abstract class Squares<S extends Tile, M extends TileMesh<S>> implements ShadowCaster {
  private readonly pipeline: GPURenderPipeline;
  private readonly casterPipeline: GPURenderPipeline;
  private readonly makeWire: () => GPURenderPipeline;
  /** The wireframe's pipeline, once shown. */
  private lines: GPURenderPipeline | null = null;
  private readonly vertexCount: number;
  protected readonly originLayout: GPUBindGroupLayout;
  private readonly geometry: GPUBuffer;
  private readonly towns = new Map<TownId, Entry<M>>();
  private job: Job<S, M> | null = null;
  protected meshBytes = 0;
  /** Some square still waits to be built. */
  private pending = false;
  /** What a town that has just come, or come near, has to show is not there yet. */
  private first = false;
  /** Too high for anything to be seen. */
  private high = false;
  private seen = false;
  private readonly forward: [number, number, number] = [0, 0, 0];

  protected constructor(
    protected readonly device: GPUDevice,
    protected readonly body: Body,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    casterLayout: GPUBindGroupLayout,
    protected readonly ground: Ground,
    private readonly kind: Kind,
  ) {
    const { label, casterLabel, source, vertices, buffers, origins } = kind;
    this.geometry = device.createBuffer({ size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.geometry, 0, vertices);
    this.originLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: origins } },
        ...(kind.descriptors ? [{ binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" as const } }] : []),
      ],
    });
    const [shared, stages] = source.split("//#shadow");
    const [shadow, scene] = stages.split("//#scene");
    const module = device.createShaderModule({ label, code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${shared}${scene}` });
    const caster = device.createShaderModule({ label: casterLabel, code: `${shared}${shadow}` });
    const describe: GPURenderPipelineDescriptor = {
      label,
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.originLayout, lighting.layout] }),
      vertex: { module, entryPoint: "vs", buffers },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: SCENE_SAMPLES },
    };
    this.pipeline = device.createRenderPipeline(describe);
    this.makeWire = () => wirePipeline(device, describe, "towns");
    this.vertexCount = vertices.byteLength / buffers[0]!.arrayStride;
    this.casterPipeline = device.createRenderPipeline({
      label: casterLabel,
      layout: device.createPipelineLayout({ bindGroupLayouts: [casterLayout, this.originLayout] }),
      vertex: { module: caster, entryPoint: "vs_shadow", buffers },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
    });
  }

  /** A town cut into squares, nothing of it stood yet; null if there is nothing to draw. */
  protected abstract plan(standing: Standing): M | null;
  /** Whether a square is to be stood. */
  protected abstract waits(square: S): boolean;
  /** The ground under a square changed. */
  protected abstract spoil(square: S): void;
  /** Stands a square on the ground as it is and sends it, a little a step. */
  protected abstract stand(mesh: M, square: S): Generator<void, void>;
  /** Frees all that is stood of a mesh. */
  protected abstract free(mesh: M): void;
  protected abstract drawMesh(pass: GPURenderPassEncoder, mesh: M, cascade: ShadowCascade | null): void;
  /** A square's distance and whether it is in sight are new. */
  protected looked(_square: S): void {}

  /** What stands for a town was added or replaced, or with `null` taken away. */
  set(id: TownId, standing: Standing | null): void {
    let entry = this.towns.get(id);
    if (entry?.standing === standing) return;
    const mesh = standing && this.plan(standing);
    if (entry) this.destroy(entry.next);
    if (!standing) {
      if (entry) this.destroy(entry.mesh);
      this.towns.delete(id);
      return;
    }
    if (!entry) this.towns.set(id, (entry = { standing, mesh: null, next: null }));
    this.first = true;
    entry.standing = standing;
    entry.next = null;
    // The old stays until the new is built; without either there is nothing to wait for.
    if (entry.mesh && mesh) {
      entry.next = mesh;
    } else {
      this.destroy(entry.mesh);
      entry.mesh = mesh;
    }
    this.pending = true;
  }

  /** The ground changed there: the squares on it are stood again. */
  invalidate(regions: readonly VectorRegion[]): void {
    const R = this.body.radius;
    const touched = (dir: Vec3, reach: number): boolean => regions.some(({ centre, radius }) =>
      Math.hypot(dir[0] - centre[0], dir[1] - centre[1], dir[2] - centre[2]) * R < radius + reach);
    for (const entry of this.towns.values()) {
      const mesh = entry.next ?? entry.mesh;
      // Round the middle of what stands, which of placed buildings may lie far from their origin.
      if (!mesh || !touched(normalize(mesh.centre), mesh.radius)) continue;
      for (const square of mesh.squares) {
        if (!touched(square.dir, square.reach)) continue;
        this.spoil(square);
        if (this.job?.square === square) this.job = null;
        this.pending = true;
      }
    }
  }

  get inView(): boolean {
    return this.seen;
  }

  get settled(): boolean {
    return this.high || !this.pending;
  }

  get gpuBytes(): number {
    return this.geometry.size + this.meshBytes;
  }

  /** Call before the scene pass. */
  update(view: ViewState, aspect: number): void {
    this.seen = false;
    const camera = view.surfacePos;
    const { reach, keepsFar } = this.kind;
    const altitude = Math.hypot(camera[0], camera[1], camera[2]) - this.body.radius;
    const high = altitude > reach + this.body.maxHeight || (view.altitudeGround ?? altitude) > reach;
    if (high && !this.high && !keepsFar) {
      for (const { mesh, next } of this.towns.values()) {
        if (mesh) this.drop(mesh);
        if (next) this.drop(next);
      }
    }
    this.high = high;
    if (high) return;

    const forward = rotate(view.orientation, [0, 0, -1], this.forward);
    const cone = Math.atan(Math.tan(view.fovY / 2) * Math.hypot(1, aspect));
    for (const { mesh, next } of this.towns.values()) {
      if (mesh) this.look(mesh, camera, forward, cone);
      if (next) this.look(next, camera, forward, cone);
    }
    this.build();
    for (const entry of this.towns.values()) {
      const { next } = entry;
      if (!next || ((next.near || keepsFar) && next.squares.some((square) => this.waits(square)))) continue;
      this.destroy(entry.mesh);
      entry.mesh = next;
      entry.next = null;
    }
  }

  /** In the pass with SCENE_SAMPLES samples. Leaves group 0 as it was. */
  draw(pass: GPURenderPassEncoder): void {
    if (!this.seen) return;
    const lined = wire.towns;
    pass.setPipeline(lined ? (this.lines ??= this.makeWire()) : this.pipeline);
    if (lined) pass.setIndexBuffer(sequenceLines(this.device, this.vertexCount), "uint32");
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setVertexBuffer(0, this.geometry);
    for (const { mesh } of this.towns.values()) {
      if (!mesh?.near) continue;
      if (mesh.bindGroup) pass.setBindGroup(1, mesh.bindGroup);
      this.drawMesh(pass, mesh, null);
    }
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    if (this.high) return;
    pass.setPipeline(this.casterPipeline);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setVertexBuffer(0, this.geometry);
    for (const { mesh } of this.towns.values()) {
      if (!mesh?.near) continue;
      if (mesh.bindGroup) pass.setBindGroup(1, mesh.bindGroup);
      this.drawMesh(pass, mesh, cascade);
    }
  }

  /** The buffers and bounds of a mesh, for `plan`. */
  protected frame(origins: readonly Vec3[], squares: readonly S[]): TileMesh<S> {
    const centre = mean(squares.map((s) => s.centre));
    let radius = 0;
    for (const s of squares) radius = Math.max(radius, Math.hypot(s.centre[0] - centre[0], s.centre[1] - centre[1], s.centre[2] - centre[2]) + s.radius);
    // NaN equals nothing, so the first look sends every origin.
    const data = new Float32Array(4 * origins.length).fill(NaN);
    const usage = this.kind.origins === "uniform" ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE;
    const buffer = this.device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    this.meshBytes += buffer.size;
    // Buildings bind each square's descriptors together with these origins at draw time.
    const bindGroup = this.kind.descriptors ? null : this.device.createBindGroup({ layout: this.originLayout, entries: [{ binding: 0, resource: { buffer } }] });
    return { centre, radius, squares, origins, data, buffer, bindGroup, near: false };
  }

  /** Where the camera is from a mesh's squares, and whether they are in sight. */
  private look(mesh: M, camera: Vec3, forward: Vec3, cone: number): void {
    const { centre, origins, data, squares } = mesh;
    const { reach, keepsFar } = this.kind;
    const near = Math.hypot(centre[0] - camera[0], centre[1] - camera[1], centre[2] - camera[2]) - mesh.radius < reach;
    if (!near && mesh.near) {
      // What is kept waits behind all that is near.
      if (keepsFar) for (const square of squares) square.distance = Infinity;
      else this.drop(mesh);
    }
    if (near && !mesh.near) this.first = true;
    mesh.near = near;
    if (!near) return;
    // Standing still nothing differs from what the buffer holds, so nothing is sent.
    let changed = false;
    for (let i = 0; i < origins.length; i++) {
      const x = origins[i][0] - camera[0], y = origins[i][1] - camera[1], z = origins[i][2] - camera[2];
      const o = 4 * i;
      if (data[o] === Math.fround(x) && data[o + 1] === Math.fround(y) && data[o + 2] === Math.fround(z)) continue;
      data[o] = x;
      data[o + 1] = y;
      data[o + 2] = z;
      changed = true;
    }
    if (changed) this.device.queue.writeBuffer(mesh.buffer, 0, data);
    for (const square of squares) {
      const x = square.centre[0] - camera[0], y = square.centre[1] - camera[1], z = square.centre[2] - camera[2];
      const d = Math.hypot(x, y, z);
      square.distance = d;
      square.seen = d - square.radius < reach && (d <= square.radius
        || Math.acos(Math.max(-1, Math.min(1, (x * forward[0] + y * forward[1] + z * forward[2]) / d))) <= cone + Math.asin(square.radius / d));
      if (square.seen) this.seen = true;
      this.looked(square);
    }
  }

  /** Stands squares, the nearest first, until the frame's time is used. */
  private build(): void {
    let until = 0;
    for (;;) {
      if (!this.job && !(this.job = this.nearest())) {
        this.pending = false;
        this.first = false;
        return;
      }
      until ||= performance.now() + (this.first ? FIRST_BUDGET : BUDGET);
      if (this.job.steps.next().done) this.job = null;
      if (performance.now() >= until) {
        this.pending = true;
        return;
      }
    }
  }

  private nearest(): Job<S, M> | null {
    let mesh: M | null = null, square: S | null = null;
    for (const entry of this.towns.values()) {
      const made = entry.next ?? entry.mesh;
      if (!made || !(made.near || this.kind.keepsFar)) continue;
      for (const s of made.squares) {
        if ((square && s.distance >= square.distance) || !this.waits(s)) continue;
        mesh = made;
        square = s;
      }
    }
    return mesh && square && { mesh, square, steps: this.stand(mesh, square) };
  }

  /** Frees what is stood of a mesh and gives up standing it. */
  private drop(mesh: M): void {
    if (this.job?.mesh === mesh) this.job = null;
    this.free(mesh);
  }

  private destroy(mesh: M | null): void {
    if (!mesh) return;
    this.drop(mesh);
    this.meshBytes -= mesh.buffer.size;
    mesh.buffer.destroy();
  }
}
