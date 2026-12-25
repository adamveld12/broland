/** Draws the roads near the camera over the terrain, built a few meshes a frame. */
import { DEPTH_FORMAT, HDR_FORMAT, PLANET, type Lighting, type Vec3, type ViewState } from "../contracts.ts";
import { rotate } from "../nav/math.ts";
import type { FeatureId, ResolvedCurve, VectorFeatures, VectorRegion } from "../vector/types.ts";
import { nodeMesh, ribbonMesh, ribsOf, CHUNK_RIBS, VERTEX, type Build, type Heights, type MeshData } from "./mesh.ts";
import { buildPath, frameAt, planNode, type NodePlan, type Path } from "./plan.ts";
import { medianColour, PAINT_COLOUR, PATTERNS, SURFACE, SURFACES, totalWidth, type RoadProfile } from "./profile.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import source from "./roads.wgsl" with { type: "text" };

const MAX_MESHES = 1024;
/** Twice what the pieces can use at once, so that rows can stay while others are added. */
const MAX_PROFILES = 2 * MAX_MESHES;
/** Floats per profile row, matching `Profile` in roads.wgsl. */
const PROFILE = 32;
/** Milliseconds of mesh building per frame. */
const BUILD_BUDGET = 2;
/** The terrain takes over from the mesh between these distances at most, metres. */
const MAX_FADE = 2500;
/** Above this altitude nothing is drawn or kept. */
const CEILING = 2 * MAX_FADE;
/** Metres the camera moves before the pieces in range are chosen again. */
const MOVE = 250;

/** One mesh: a stretch of a ribbon, or a node's surface. */
interface Piece {
  readonly key: string;
  /** What it was built from; rebuilt when any of these changes. */
  readonly deps: readonly unknown[];
  readonly distance: number;
  readonly profile: RoadProfile;
  /** Higher covers lower where meshes overlap. */
  readonly rank: number;
  build(row: number): Build;
}

interface Mesh {
  readonly deps: readonly unknown[];
  readonly origin: Vec3;
  readonly radius: number;
  /** The ground under it has changed. */
  stale: boolean;
  /** Counts up with every mesh made. */
  readonly serial: number;
  readonly rank: number;
  readonly vertices: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly count: number;
}

const fadeOf = (p: RoadProfile): number => Math.max(500, Math.min(MAX_FADE, 120 * totalWidth(p)));
const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

export class Roads {
  private readonly pipeline: GPURenderPipeline;
  private readonly bindGroup: GPUBindGroup;
  private readonly profiles: GPUBuffer;
  private readonly instances: GPUBuffer;
  private readonly instanceData = new Float32Array(MAX_MESHES * 4);
  private readonly rows = new Map<string, number>();
  private readonly paths = new WeakMap<ResolvedCurve, Path>();
  private readonly nodes = new Map<FeatureId, { deps: readonly ResolvedCurve[]; plan: NodePlan }>();
  private pieces: Piece[] = [];
  /** The mesh under way. */
  private job: { piece: Piece; steps: Build; stale: boolean } | null = null;
  private serial = 0;
  private readonly meshes = new Map<string, Mesh>();
  private readonly drawn: Mesh[] = [];
  private version = -1;
  private readonly chosenAt: [number, number, number] = [0, 0, 0];
  private pending = false;
  private meshBytes = 0;
  private readonly heights: Heights;
  private readonly forward: [number, number, number] = [0, 0, 0];

  constructor(
    private readonly device: GPUDevice,
    private readonly vectors: VectorFeatures & { shape(dir: Vec3, height: number, raw: () => number): number },
    ground: { heightAt(dir: Vec3): number },
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
  ) {
    const zero = (): number => 0;
    this.heights = { level: (dir) => vectors.shape(dir, 0, zero), exact: (dir) => ground.heightAt(dir) };
    this.profiles = device.createBuffer({ size: MAX_PROFILES * PROFILE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.instances = device.createBuffer({ size: this.instanceData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const layout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } }],
    });
    this.bindGroup = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.profiles } }] });
    const module = device.createShaderModule({ label: "roads", code: `${frameShader}\n${lighting.wgsl}\n${source}` });
    const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    this.pipeline = device.createRenderPipeline({
      label: "roads",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout, lighting.layout] }),
      vertex: {
        module,
        entryPoint: "vs",
        buffers: [
          { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] },
          {
            arrayStride: VERTEX * 4,
            attributes: [
              { shaderLocation: 1, offset: 0, format: "float32x3" },
              { shaderLocation: 2, offset: 12, format: "float32x2" },
              { shaderLocation: 3, offset: 20, format: "float32x4" },
              { shaderLocation: 4, offset: 36, format: "float32x4" },
            ],
          },
        ],
      },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT, blend: { color: blend, alpha: blend } }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
    });
    vectors.onChange((regions) => this.invalidate(regions));
  }

  /** Call when the ground has changed in these places: the meshes over them are rebuilt. */
  invalidate(regions: readonly VectorRegion[]): void {
    // The one under way may have read the ground as it was.
    if (this.job) this.job.stale = true;
    for (const mesh of this.meshes.values()) {
      const [x, y, z] = mesh.origin;
      const k = PLANET.radius / Math.hypot(x, y, z);
      if (!regions.some(({ centre, radius }) =>
        Math.hypot(x * k - centre[0] * PLANET.radius, y * k - centre[1] * PLANET.radius, z * k - centre[2] * PLANET.radius) < radius + mesh.radius)) continue;
      mesh.stale = true;
      this.pending = true;
    }
  }

  get gpuBytes(): number {
    return this.profiles.size + this.instances.size + this.meshBytes;
  }

  /** Call before the scene pass. */
  update(view: ViewState, aspect: number): void {
    this.drawn.length = 0;
    const camera = view.surfacePos;
    const altitude = Math.hypot(camera[0], camera[1], camera[2]) - PLANET.radius;
    if (altitude > CEILING + 9000 || (view.altitudeGround ?? altitude) > CEILING) {
      if (this.pieces.length > 0 || this.meshes.size > 0) this.release();
      return;
    }
    const moved = Math.hypot(camera[0] - this.chosenAt[0], camera[1] - this.chosenAt[1], camera[2] - this.chosenAt[2]);
    const edited = this.version !== this.vectors.version;
    const chose = edited || moved > MOVE;
    if (chose) this.choose(camera, view.altitudeGround ?? altitude);
    // Choosing and building on different frames keeps the worst one short, but
    // while an edit goes on every frame both must run, or nothing would follow it.
    if (this.pending && (!chose || edited)) this.build();
    if (this.meshes.size === 0) return;

    const forward = rotate(view.orientation, [0, 0, -1], this.forward);
    const cone = Math.atan(Math.tan(view.fovY / 2) * Math.hypot(1, aspect));
    const data = this.instanceData;
    // Standing still nothing differs from what the buffer holds, so nothing is sent.
    let changed = false;
    for (const mesh of this.meshes.values()) {
      const x = mesh.origin[0] - camera[0], y = mesh.origin[1] - camera[1], z = mesh.origin[2] - camera[2];
      const d = Math.hypot(x, y, z);
      if (d > mesh.radius) {
        const angle = Math.acos(Math.max(-1, Math.min(1, (x * forward[0] + y * forward[1] + z * forward[2]) / d)));
        if (angle > cone + Math.asin(mesh.radius / d)) continue;
      }
      const o = 4 * (this.drawn.push(mesh) - 1);
      if (data[o] === Math.fround(x) && data[o + 1] === Math.fround(y) && data[o + 2] === Math.fround(z) && data[o + 3] === mesh.rank) continue;
      data[o] = x;
      data[o + 1] = y;
      data[o + 2] = z;
      data[o + 3] = mesh.rank;
      changed = true;
    }
    if (changed) this.device.queue.writeBuffer(this.instances, 0, data, 0, 4 * this.drawn.length);
  }

  /** Call in the scene pass after the terrain. Leaves group 0 as it was. */
  draw(pass: GPURenderPassEncoder): void {
    if (this.drawn.length === 0) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.bindGroup);
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setVertexBuffer(0, this.instances);
    for (let i = 0; i < this.drawn.length; i++) {
      const mesh = this.drawn[i];
      pass.setVertexBuffer(1, mesh.vertices);
      pass.setIndexBuffer(mesh.indices, "uint32");
      pass.drawIndexed(mesh.count, 1, 0, 0, i);
    }
  }

  get settled(): boolean {
    return !this.pending;
  }

  private release(): void {
    for (const key of this.meshes.keys()) this.destroy(key);
    this.pieces = [];
    this.job = null;
    this.nodes.clear();
    this.version = -1;
    this.chosenAt.fill(0);
    this.pending = false;
  }

  /** The pieces in range, nearest first; drops the meshes of the others. */
  private choose(camera: Vec3, height: number): void {
    this.version = this.vectors.version;
    for (let c = 0; c < 3; c++) this.chosenAt[c] = camera[c];
    const length = Math.hypot(camera[0], camera[1], camera[2]);
    const centre: Vec3 = [camera[0] / length, camera[1] / length, camera[2] / length];
    const curves = this.vectors.curvesNear({ centre, radius: CEILING + MOVE }).filter((c) => c.curve.kind === "road");
    const pieces: Piece[] = [];
    const used = new Set<FeatureId>();
    // Road points lie on the sea-level sphere: measured over it, and then by the height above the ground.
    const R = PLANET.radius;
    const away = (p: Vec3): number => Math.hypot(Math.hypot(p[0] - centre[0] * R, p[1] - centre[1] * R, p[2] - centre[2] * R), height);
    for (const record of curves) {
      const path = this.pathOf(record);
      const from = this.node(record.curve.from), to = this.node(record.curve.to);
      used.add(record.curve.from).add(record.curve.to);
      const plans = [from.plan, to.plan] as const;
      const arms = [from.deps.indexOf(record), to.deps.lastIndexOf(record)] as const;
      const ribs = ribsOf(path, plans, arms);
      const reach = 2 * fadeOf(path.profile) + MOVE;
      for (let first = 0, k = 0; first + 1 < ribs.length; first += CHUNK_RIBS, k++) {
        const stretch = ribs.slice(first, first + CHUNK_RIBS + 1);
        const middle = frameAt(path, stretch[stretch.length >> 1]).p;
        const distance = away(middle) - (stretch[stretch.length - 1] - stretch[0]) / 2;
        if (distance > reach) continue;
        pieces.push({
          key: `${record.curve.id}:${k}`,
          deps: [record, from.plan, to.plan],
          distance,
          profile: path.profile,
          rank: Math.max(from.plan.ends[arms[0]].rank, to.plan.ends[arms[1]].rank),
          build: (row) => ribbonMesh(path, plans, arms, stretch, row, this.heights),
        });
      }
    }
    for (const id of used) {
      const { plan } = this.nodes.get(id)!;
      const distance = away(plan.centre);
      if ((plan.outline.length === 0 && plan.gore.length < 2) || distance > 2 * fadeOf(plan.profile) + MOVE) continue;
      pieces.push({
        key: `n${id}`,
        deps: [plan],
        distance,
        profile: plan.profile,
        // Junctions lie on top.
        rank: 3,
        build: (row) => nodeMesh(plan, row, plan.profile.laneWidth, this.heights),
      });
    }
    for (const id of this.nodes.keys()) if (!used.has(id)) this.nodes.delete(id);
    this.pieces = pieces.sort((a, b) => a.distance - b.distance).slice(0, MAX_MESHES);
    const keys = new Set(this.pieces.map((p) => p.key));
    for (const key of this.meshes.keys()) if (!keys.has(key)) this.destroy(key);
    if (this.job && !keys.has(this.job.piece.key)) this.job = null;
    // A table full of profiles since edited away starts over, with every mesh, before any row is used.
    if (this.rows.size + this.pieces.length > MAX_PROFILES) {
      this.job = null;
      this.rows.clear();
      for (const key of this.meshes.keys()) this.destroy(key);
    }
    this.pending = true;
  }

  private pathOf(record: ResolvedCurve): Path {
    let path = this.paths.get(record);
    if (!path) this.paths.set(record, (path = buildPath(this.vectors, record)));
    return path;
  }

  /** The plan of a node; `deps` are its arms in the plan's order, a loop twice. */
  private node(id: FeatureId): { deps: readonly ResolvedCurve[]; plan: NodePlan } {
    const deps: ResolvedCurve[] = [];
    const starts: boolean[] = [];
    for (const record of this.vectors.curvesAt(id)) {
      const { kind, from, to } = record.curve;
      if (kind !== "road") continue;
      if (from === id) { deps.push(record); starts.push(true); }
      if (to === id) { deps.push(record); starts.push(false); }
    }
    let node = this.nodes.get(id);
    if (!node || !same(node.deps, deps)) {
      const p = this.vectors.node(id)!.position;
      const centre: Vec3 = [p[0] * PLANET.radius, p[1] * PLANET.radius, p[2] * PLANET.radius];
      const arms = deps.map((record, i) => ({ path: this.pathOf(record), atStart: starts[i] }));
      this.nodes.set(id, (node = { deps, plan: planNode([...centre], arms) }));
    }
    return node;
  }

  /** The row of a profile in the shader's table. */
  private row(p: RoadProfile): number {
    const key = JSON.stringify(p);
    let row = this.rows.get(key);
    if (row === undefined) {
      this.rows.set(key, (row = this.rows.size));
      const surface = SURFACE[p.surface], shoulder = SURFACE[p.shoulderSurface];
      const data = new Float32Array(PROFILE);
      data.set([
        ...surface.colour, SURFACES.indexOf(p.surface),
        ...shoulder.colour, SURFACES.indexOf(p.shoulderSurface),
        ...medianColour(p), surface.wear,
        ...[p.centre, p.lane, p.edge].flatMap((l) => [...PAINT_COLOUR[l.colour], PATTERNS.indexOf(l.pattern)]),
        p.centre.width, p.lane.width, p.edge.width, p.drive === "right" ? 1 : -1,
        fadeOf(p), surface.roughness, Number(surface.loose), Number(shoulder.loose),
      ]);
      this.device.queue.writeBuffer(this.profiles, row * PROFILE * 4, data);
    }
    return row;
  }

  /** The piece to build: a missing one, or the outdated one made longest ago, so that an edit reaches all in turn. */
  private next(): Piece | null {
    let next: Piece | null = null, oldest = Infinity;
    for (const piece of this.pieces) {
      const mesh = this.meshes.get(piece.key);
      if (mesh && !mesh.stale && same(mesh.deps, piece.deps)) continue;
      const serial = mesh?.serial ?? -1;
      if (serial < oldest) [next, oldest] = [piece, serial];
    }
    return next;
  }

  /** Builds until the frame's time is used; the old mesh shows until its successor is whole. */
  private build(): void {
    const until = performance.now() + BUILD_BUDGET;
    do {
      if (!this.job) {
        const piece = this.next();
        if (!piece) {
          this.pending = false;
          return;
        }
        this.job = { piece, steps: piece.build(this.row(piece.profile)), stale: false };
      }
      const step = this.job.steps.next();
      if (step.done) {
        this.upload(this.job.piece, step.value, this.job.stale);
        this.job = null;
      }
    } while (performance.now() < until);
  }

  private upload(piece: Piece, data: MeshData, stale: boolean): void {
    if (this.meshes.has(piece.key)) this.destroy(piece.key);
    const buffer = (array: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: GPUBufferUsageFlags): GPUBuffer => {
      // Not mappedAtCreation: WebKit loses data written that way.
      const out = this.device.createBuffer({ size: array.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(out, 0, array);
      this.meshBytes += out.size;
      return out;
    };
    this.meshes.set(piece.key, {
      deps: piece.deps,
      origin: data.origin,
      radius: data.radius,
      stale,
      serial: this.serial++,
      rank: piece.rank,
      vertices: buffer(data.vertices, GPUBufferUsage.VERTEX),
      indices: buffer(data.indices, GPUBufferUsage.INDEX),
      count: data.indices.length,
    });
  }

  private destroy(key: string): void {
    const mesh = this.meshes.get(key)!;
    this.meshBytes -= mesh.vertices.size + mesh.indices.size;
    mesh.vertices.destroy();
    mesh.indices.destroy();
    this.meshes.delete(key);
  }
}
