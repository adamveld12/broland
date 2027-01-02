/** Draws the roads near the camera over the terrain, built a few meshes a frame. */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type Lighting, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import { rotate, sub } from "../nav/math.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { CurveRecord } from "../vector/network.ts";
import { finestSpacing } from "../vector/shape.ts";
import type { FeatureId, ResolvedCurve, VectorFeatures, VectorRegion } from "../vector/types.ts";
import { BRIDGE_FADE, deckMesh, decksOf, type Decks } from "./bridge.ts";
import { buildPath, frameAt, planNode, type NodePlan, type Path } from "./plan.ts";
import { nodeMesh, ribbonMesh, ribsOf, sectionAt, CHUNK_RIBS, VERTEX, type Build, type Heights, type MeshData } from "./mesh.ts";
import { railMesh, RAIL_RANK, RAIL_REACH, type Rail } from "./rails.ts";
import casterSource from "./caster.wgsl" with { type: "text" };
import { halfOf, medianColour, PAINT_COLOUR, PATTERNS, SURFACE, SURFACES, totalWidth, type RoadProfile } from "./profile.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import source from "./roads.wgsl" with { type: "text" };
import settsSource from "./setts.wgsl" with { type: "text" };
import { lineIndices, wire, wirePipeline } from "../wireframe.ts";

const MAX_MESHES = 1024;
/** Twice what the pieces can use at once, so that rows can stay while others are added. */
const MAX_PROFILES = 2 * MAX_MESHES;
/** Floats per profile row, matching `Profile` in roads.wgsl. */
const PROFILE = 36;
/** Milliseconds of mesh building per frame, and while an edit goes on, when the road must keep up with the pointer. */
const BUILD_BUDGET = 2;
const EDIT_BUDGET = 4;
/** The terrain takes over from the mesh between these distances at most, metres. */
const MAX_FADE = 2500;
/** Above this altitude nothing is drawn or kept. */
const CEILING = 2 * MAX_FADE;
/** Metres the camera moves before the pieces in range are chosen again. */
const MOVE = 250;
/** Milliseconds without a change before an edit counts as at rest. */
const REST = 200;
/** Metres beyond the stretch of its ribbon that a rail's mesh depends on its own path. */
const RAIL_SPAN = 64;
/** Bridges are drawn this far: their decks, the road on them and their supports. */
const BRIDGE_REACH = 2 * BRIDGE_FADE;
/** Longest part of a deck in one mesh, metres. */
const DECK_PART = 180;

/** One mesh: a stretch of a ribbon, or a node's surface. */
interface Piece {
  readonly key: string;
  /** What it was built from; rebuilt when any of these changes. */
  readonly deps: readonly unknown[];
  readonly distance: number;
  readonly profile: RoadProfile;
  /** Higher covers lower where meshes overlap. */
  readonly rank: number;
  /** Metres around the mesh's origin in which the ground matters to it, where that is more than it covers. */
  readonly reach?: number;
  /** Given for a mesh that can be built faster while its road is being edited, a little less exactly. */
  rough?(row: number): Build;
  build(row: number): Build;
}

interface Mesh {
  readonly deps: readonly unknown[];
  readonly origin: Vec3;
  readonly radius: number;
  /** The ground under it has changed. */
  stale: boolean;
  /** Built the fast way, to be built again once the edit rests. */
  readonly rough: boolean;
  /** Counts up with every mesh made. */
  readonly serial: number;
  readonly rank: number;
  readonly vertices: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly count: number;
  /** How many of the first indices cast a shadow. */
  readonly cast: number;
  readonly rails: readonly Rail[];
}

const fadeOf = (p: RoadProfile): number => Math.max(500, Math.min(MAX_FADE, 120 * totalWidth(p)));
const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Heights on a road's pavement as `shapeHeight` blends them from the roads
 * around, without its filter or the ground beside: within a centimetre or so of
 * the exact ones and far quicker, for a mesh that will be built again. Only
 * points within `radius` of `centre` may be asked about.
 */
function pavementHeights(planet: number, roads: readonly CurveRecord[], centre: Vec3, radius: number, exact: Heights): Heights {
  const R = planet, pad = Math.SQRT2 * finestSpacing(planet);
  const near: { a: Vec3; b: Vec3; za: number; zb: number; inner: number; outer: number }[] = [];
  for (const { curve, points, z, banks, deck } of roads) {
    for (let i = 0; i + 1 < points.length; i++) {
      // The ground under a deck is its own.
      if (deck?.[i]) continue;
      const a = points[i], b = points[i + 1];
      const outer = Math.max(curve.footprintWidth / 2, banks?.[i] ?? 0, banks?.[i + 1] ?? 0) + pad;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * R;
      if (Math.hypot(a[0] * R - centre[0], a[1] * R - centre[1], a[2] * R - centre[2]) > radius + outer + length) continue;
      near.push({ a, b, za: z[i], zb: z[i + 1], inner: curve.width / 2 + pad, outer });
    }
  }
  const blended = (dir: Vec3): number => {
    let weight = 0, level = 0;
    for (const { a, b, za, zb, inner, outer } of near) {
      const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
      const px = dir[0] - a[0], py = dir[1] - a[1], pz = dir[2] - a[2];
      const length2 = x * x + y * y + z * z || 1;
      const t = (px * x + py * y + pz * z) / length2;
      const along = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - along * x, py - along * y, pz - along * z) * R;
      if (d >= outer) continue;
      const bi = 1 - smoothstep(inner, outer, d);
      // A segment that ends short of the point gives way to the one beside it.
      const w = bi / (1.01 - bi) / (1 + 16 * (t - along) ** 2 * length2 * R * R);
      weight += w;
      level += w * (za + (zb - za) * along);
    }
    return weight > 0 ? level / weight : exact.level(dir);
  };
  return { ...exact, level: blended, within: blended };
}

/** Whether any region reaches within `radius` of a mesh's origin, both taken at sea level. */
function touches(planet: number, regions: readonly VectorRegion[], origin: Vec3, radius: number): boolean {
  const [x, y, z] = origin;
  const R = planet, k = R / Math.hypot(x, y, z);
  return regions.some((r) => Math.hypot(x * k - r.centre[0] * R, y * k - r.centre[1] * R, z * k - r.centre[2] * R) < r.radius + radius);
}

/** Rails and bridges, whose edges are drawn with samples; a road on the ground has few. */
const isThin = (mesh: Mesh): boolean => mesh.rank === RAIL_RANK || mesh.cast > 0;

export class Roads implements ShadowCaster {
  private readonly pipeline: GPURenderPipeline;
  private readonly thinPipeline: GPURenderPipeline;
  private readonly bindGroup: GPUBindGroup;
  private readonly profiles: GPUBuffer;
  private readonly instances: GPUBuffer;
  private readonly instanceData = new Float32Array(MAX_MESHES * 4);
  private readonly rows = new Map<string, number>();
  private readonly paths = new WeakMap<ResolvedCurve, Path>();
  private readonly decks = new WeakMap<ResolvedCurve, Decks | undefined>();
  private readonly casterPipeline: GPURenderPipeline;
  private readonly casterInstances: GPUBuffer;
  private readonly casterData = new Float32Array(MAX_MESHES * 4);
  /** The meshes that cast shadows, with their distance from the camera. */
  private readonly casters: { mesh: Mesh; distance: number }[] = [];
  private readonly nodes = new Map<FeatureId, { deps: readonly ResolvedCurve[]; plan: NodePlan }>();
  private pieces: Piece[] = [];
  /** The mesh under way, and where the ground has changed since it was begun. */
  private job: { piece: Piece; steps: Build; rough: boolean; changed: VectorRegion[] } | null = null;
  /** When a feature was last changed by hand, and whether that was too recently to count as at rest. */
  private editedAt = -Infinity;
  private editing = false;
  private serial = 0;
  private readonly meshes = new Map<string, Mesh>();
  private readonly drawn: Mesh[] = [];
  private version = -1;
  private readonly chosenAt: [number, number, number] = [0, 0, 0];
  private pending = false;
  private meshBytes = 0;
  private readonly heights: Heights;
  private readonly forward: [number, number, number] = [0, 0, 0];

  private readonly makeWire: (thin: boolean) => GPURenderPipeline;
  /** The wireframe's pipelines, once shown: on the ground and thin. */
  private readonly wires: GPURenderPipeline[] = [];

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly vectors: {
      shape(dir: Vec3, height: number, raw: () => number): number;
      waterAt(dir: Vec3): number;
      onEdit(listener: () => void): void;
      curvesNear(area: VectorRegion): readonly CurveRecord[];
    } & VectorFeatures,
    ground: { heightAt(dir: Vec3): number },
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    casterLayout: GPUBindGroupLayout,
  ) {
    const zero = (): number => 0;
    const exact = (dir: Vec3): number => ground.heightAt(dir);
    this.heights = { level: (dir) => vectors.shape(dir, 0, zero), exact, within: exact, water: (dir) => vectors.waterAt(dir) };
    this.profiles = device.createBuffer({ size: MAX_PROFILES * PROFILE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.instances = device.createBuffer({ size: this.instanceData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const layout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } }],
    });
    this.bindGroup = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.profiles } }] });
    const module = device.createShaderModule({ label: "roads", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${settsSource}\n${source}` });
    const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    const describe: GPURenderPipelineDescriptor = {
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
    };
    const thin: GPURenderPipelineDescriptor = { ...describe, label: "thin roads", multisample: { count: SCENE_SAMPLES } };
    this.pipeline = device.createRenderPipeline(describe);
    this.thinPipeline = device.createRenderPipeline(thin);
    this.makeWire = (samples) => wirePipeline(device, samples ? thin : describe, "vectors");
    this.casterInstances = device.createBuffer({ size: this.casterData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const caster = device.createShaderModule({ label: "bridge shadows", code: casterSource });
    this.casterPipeline = device.createRenderPipeline({
      label: "bridge shadows",
      layout: device.createPipelineLayout({ bindGroupLayouts: [casterLayout] }),
      vertex: {
        module: caster,
        entryPoint: "vs",
        buffers: [
          { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] },
          { arrayStride: VERTEX * 4, attributes: [{ shaderLocation: 1, offset: 0, format: "float32x3" }] },
        ],
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
    });
    vectors.onChange((regions) => this.invalidate(regions));
    vectors.onEdit(() => {
      this.editedAt = performance.now();
      this.editing = true;
      // An exact mesh takes too long to hold up what has just moved.
      if (this.job && !this.job.rough && this.job.piece.rough) this.job = null;
    });
  }

  private riddenAt = -Infinity;

  /** Whether rails were asked for in the last second, so that the meshes that hold them are to stay true. */
  get ridden(): boolean {
    return performance.now() - this.riddenAt < 1000;
  }

  /** The rails, as built to be drawn, that come within `radius` metres of `at`, measured along the ground. */
  rails(at: Vec3, radius: number): Rail[] {
    this.riddenAt = performance.now();
    const found: Rail[] = [];
    const up = Math.hypot(...at);
    for (const mesh of this.meshes.values()) {
      if (mesh.rails.length === 0 || Math.hypot(...sub(mesh.origin, at)) > mesh.radius + radius) continue;
      for (const rail of mesh.rails) {
        const { a, b } = rail;
        const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
        const t = Math.max(0, Math.min(1, ((at[0] - a[0]) * x + (at[1] - a[1]) * y + (at[2] - a[2]) * z) / (x * x + y * y + z * z || 1)));
        const dx = at[0] - a[0] - t * x, dy = at[1] - a[1] - t * y, dz = at[2] - a[2] - t * z;
        const rise = (dx * at[0] + dy * at[1] + dz * at[2]) / up;
        if (dx * dx + dy * dy + dz * dz - rise * rise <= radius * radius) found.push(rail);
      }
    }
    return found;
  }

  /** Call when the ground has changed in these places: the meshes over them are rebuilt. */
  invalidate(regions: readonly VectorRegion[]): void {
    // The one under way may have read the ground as it was; its bounds are known when it is done.
    if (this.job) for (const region of regions) this.job.changed.push(region);
    for (const mesh of this.meshes.values()) {
      if (!touches(this.body.radius, regions, mesh.origin, mesh.radius)) continue;
      mesh.stale = true;
      this.pending = true;
    }
  }

  get gpuBytes(): number {
    return this.profiles.size + this.instances.size + this.casterInstances.size + this.meshBytes;
  }

  /** Call before the scene pass. */
  update(view: ViewState, aspect: number): void {
    this.drawn.length = 0;
    this.casters.length = 0;
    const camera = view.surfacePos;
    const altitude = Math.hypot(camera[0], camera[1], camera[2]) - this.body.radius;
    if (altitude > CEILING + this.body.maxHeight || (view.altitudeGround ?? altitude) > CEILING) {
      if (this.pieces.length > 0 || this.meshes.size > 0) this.release();
      return;
    }
    this.editing = performance.now() - this.editedAt < REST;
    const moved = Math.hypot(camera[0] - this.chosenAt[0], camera[1] - this.chosenAt[1], camera[2] - this.chosenAt[2]);
    const edited = this.version !== this.vectors.version;
    const chose = edited || moved > MOVE;
    if (chose && (this.editing || this.warm(camera))) this.choose(camera, view.altitudeGround ?? altitude);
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
      // A bridge shades what is in view though it may not be itself.
      if (mesh.cast > 0) {
        this.casterData.set([x, y, z, 0], 4 * this.casters.length);
        this.casters.push({ mesh, distance: d });
      }
      if (d > mesh.radius) {
        const angle = Math.acos(Math.max(-1, Math.min(1, (x * forward[0] + y * forward[1] + z * forward[2]) / d)));
        if (angle > cone + Math.asin(mesh.radius / d)) continue;
      }
      if (mesh.count === 0) continue;
      const o = 4 * (this.drawn.push(mesh) - 1);
      if (data[o] === Math.fround(x) && data[o + 1] === Math.fround(y) && data[o + 2] === Math.fround(z) && data[o + 3] === mesh.rank) continue;
      data[o] = x;
      data[o + 1] = y;
      data[o + 2] = z;
      data[o + 3] = mesh.rank;
      changed = true;
    }
    if (changed) this.device.queue.writeBuffer(this.instances, 0, data, 0, 4 * this.drawn.length);
    if (this.casters.length > 0) this.device.queue.writeBuffer(this.casterInstances, 0, this.casterData, 0, 4 * this.casters.length);
  }

  /** The bridges' part in the tree shadow maps: their undersides and supports. */
  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    if (this.casters.length === 0) return;
    pass.setPipeline(this.casterPipeline);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setVertexBuffer(0, this.casterInstances);
    for (let i = 0; i < this.casters.length; i++) {
      const { mesh, distance } = this.casters[i];
      if (distance - mesh.radius > 1.5 * cascade.radius) continue;
      pass.setVertexBuffer(1, mesh.vertices);
      pass.setIndexBuffer(mesh.indices, "uint32");
      pass.drawIndexed(mesh.cast, 1, 0, 0, i);
    }
  }

  /** Whether rails or a bridge are drawn this frame: their edges need samples. */
  get thin(): boolean {
    return this.drawn.some(isThin);
  }

  /**
   * Call after the terrain: with `thin` false in the single-sample pass for the
   * roads on the ground, true in the multisampled one for rails and bridges.
   * Leaves group 0 as it was.
   */
  draw(pass: GPURenderPassEncoder, thin: boolean): void {
    if (this.drawn.length === 0) return;
    const lined = wire.vectors;
    pass.setPipeline(lined ? (this.wires[Number(thin)] ??= this.makeWire(thin)) : thin ? this.thinPipeline : this.pipeline);
    pass.setBindGroup(1, this.bindGroup);
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setVertexBuffer(0, this.instances);
    // Rails after every road.
    for (const rails of [false, true]) {
      for (let i = 0; i < this.drawn.length; i++) {
        const mesh = this.drawn[i];
        if ((mesh.rank === RAIL_RANK) !== rails || isThin(mesh) !== thin) continue;
        pass.setVertexBuffer(1, mesh.vertices);
        pass.setIndexBuffer(lined ? lineIndices(this.device, mesh.indices, "uint32") : mesh.indices, "uint32");
        pass.drawIndexed(lined ? 2 * mesh.count : mesh.count, 1, 0, 0, i);
      }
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

  /**
   * Works out what `choose` needs of roads that are new, a little each frame,
   * as a basin can bring a hundred kilometres of them; true once all is known.
   */
  private warm(camera: Vec3): boolean {
    const until = performance.now() + BUILD_BUDGET;
    for (const record of this.roadsNear(camera)) {
      if (this.paths.has(record) && this.decks.has(record)) continue;
      if (performance.now() > until) return false;
      this.decksOf(record, this.pathOf(record));
    }
    return true;
  }

  private roadsNear(camera: Vec3): CurveRecord[] {
    const length = Math.hypot(camera[0], camera[1], camera[2]);
    const centre: Vec3 = [camera[0] / length, camera[1] / length, camera[2] / length];
    return this.vectors.curvesNear({ centre, radius: Math.max(CEILING, BRIDGE_REACH) + MOVE }).filter((c) => c.curve.kind === "road");
  }

  /** The pieces in range, nearest first; drops the meshes of the others. */
  private choose(camera: Vec3, height: number): void {
    this.version = this.vectors.version;
    for (let c = 0; c < 3; c++) this.chosenAt[c] = camera[c];
    const length = Math.hypot(camera[0], camera[1], camera[2]);
    const centre: Vec3 = [camera[0] / length, camera[1] / length, camera[2] / length];
    const curves = this.roadsNear(camera);
    const pieces: Piece[] = [];
    const used = new Set<FeatureId>();
    const paths = curves.map((record) => this.pathOf(record));
    // Road points lie on the sea-level sphere: measured over it, and then by the height above the ground.
    const R = this.body.radius;
    const away = (p: Vec3): number => Math.hypot(Math.hypot(p[0] - centre[0] * R, p[1] - centre[1] * R, p[2] - centre[2] * R), height);
    for (const record of curves) {
      const path = this.pathOf(record);
      const from = this.node(record.curve.from), to = this.node(record.curve.to);
      used.add(record.curve.from).add(record.curve.to);
      const plans = [from.plan, to.plan] as const;
      const arms = [from.deps.indexOf(record), to.deps.lastIndexOf(record)] as const;
      const ribs = ribsOf(path, plans, arms);
      const decks = this.decksOf(record, path);
      // A deck's ends are cross-lines of their own.
      for (const run of decks?.runs ?? []) {
        for (const s of [run.from, run.to]) {
          const at = ribs.findIndex((r) => r > s - 0.05);
          if (at > 0 && ribs[at] > s + 0.05) ribs.splice(at, 0, s);
        }
      }
      const onDeck = (low: number, high: number): boolean => decks?.runs.some((r) => r.from < high && r.to > low) ?? false;
      const ends = [from.plan.ends[arms[0]], to.plan.ends[arms[1]]] as const;
      /** The path's own points that lie between two distances along it, and the one before. */
      const course = (deps: unknown[], low: number, high: number): void => {
        const { frames } = path;
        let lo = 0, hi = frames.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (frames[mid].s > low) hi = mid;
          else lo = mid;
        }
        for (let i = lo; i < frames.length; i++) {
          const { p, s } = frames[i];
          deps.push(p[0], p[1], p[2]);
          if (s >= high) break;
        }
      };
      for (let first = 0, k = 0; first + 1 < ribs.length; first += CHUNK_RIBS, k++) {
        const stretch = ribs.slice(first, first + CHUNK_RIBS + 1);
        const middle = frameAt(path, stretch[stretch.length >> 1]).p;
        const distance = away(middle) - (stretch[stretch.length - 1] - stretch[0]) / 2;
        const bridged = onDeck(stretch[0], stretch[stretch.length - 1]);
        if (distance > (bridged ? BRIDGE_REACH : 2 * fadeOf(path.profile)) + MOVE) continue;
        // All that shapes the mesh but the ground, whose changes are reported
        // by region: a stretch that an edit leaves alone keeps its mesh.
        const deps: unknown[] = [path.profile];
        for (const end of ends) {
          deps.push(end.trim, end.extend, end.stop, end.rank, end.taper?.length, end.open?.side, end.open?.from, end.open?.length);
          if (end.taper) deps.push(end.taper.to.right, end.taper.to.left, end.taper.to.median, end.taper.to.shoulder, end.taper.to.lane);
        }
        // What is measured from the far end moves with the length.
        if (ends[1].stop || ends[1].taper || ends[1].open) deps.push(path.length);
        for (const s of stretch) deps.push(s);
        if (bridged) for (const s of stretch) deps.push(decks!.height(s));
        const shared = deps.length;
        course(deps, stretch[0], stretch[stretch.length - 1]);
        const span = (stretch[stretch.length - 1] - stretch[0]) / 2;
        const ribbon = (row: number, heights: Heights): Build =>
          ribbonMesh(path, plans, arms, stretch, row, heights, bridged ? decks!.height : undefined);
        pieces.push({
          key: `${record.curve.id}:${k}`,
          deps,
          distance,
          profile: path.profile,
          rank: Math.max(from.plan.ends[arms[0]].rank, to.plan.ends[arms[1]].rank),
          build: (row) => ribbon(row, this.heights),
          rough: (row) => ribbon(row, pavementHeights(this.body.radius, curves, middle, span + 30, this.heights)),
        });
        const rails = path.profile.rails ?? "none";
        const railed = onDeck(stretch[0] - RAIL_SPAN, stretch[stretch.length - 1] + RAIL_SPAN);
        if ((rails === "none" && !railed) || distance > RAIL_REACH + MOVE) continue;
        const start = first === 0 ? -Infinity : stretch[0];
        const stop = first + CHUNK_RIBS + 1 >= ribs.length ? Infinity : stretch[stretch.length - 1];
        // Posts are spaced over the whole length, and a rail looks past the
        // ends of its stretch to agree with its neighbours.
        const railDeps = deps.slice(0, shared);
        railDeps.push(path.length);
        for (const r of decks?.runs ?? []) railDeps.push(r.from, r.to);
        course(railDeps, stretch[0] - RAIL_SPAN, stretch[stretch.length - 1] + RAIL_SPAN);
        pieces.push({
          key: `${record.curve.id}:${k}r`,
          deps: railDeps,
          distance,
          reach: span + RAIL_SPAN,
          profile: path.profile,
          rank: RAIL_RANK,
          build: () => railMesh(path, plans, arms, start, stop, this.heights, paths, railed ? decks!.height : undefined),
        });
      }
      for (const [index, run] of (decks?.runs ?? []).entries()) {
        // Where the next section's deck goes on from here there is no bank to meet.
        const goesOn = (node: FeatureId): boolean => this.vectors.curvesAt(node).some((other) => {
          const { deck, curve } = other as CurveRecord;
          return other !== record && deck !== undefined && !!(curve.from === node ? deck[0] : deck[deck.length - 2]);
        });
        const abutments = [
          run.from > 0.05 || !goesOn(record.curve.from),
          run.to < path.length - 0.05 || !goesOn(record.curve.to),
        ] as const;
        const half = (s: number): number => halfOf(sectionAt(path, ends, s));
        const parts = Math.ceil((run.to - run.from) / DECK_PART);
        for (let k = 0; k < parts; k++) {
          const low = run.from + ((run.to - run.from) * k) / parts, high = run.from + ((run.to - run.from) * (k + 1)) / parts;
          const distance = away(frameAt(path, (low + high) / 2).p) - (high - low) / 2;
          if (distance > BRIDGE_REACH + MOVE) continue;
          const deps: unknown[] = [path.profile, run.from, run.to, ...abutments, low, high];
          for (let s = low; s < high + 8; s += 8) {
            const at = Math.min(s, high);
            const { p } = frameAt(path, at);
            deps.push(p[0], p[1], p[2], decks!.height(at), half(at));
          }
          pieces.push({
            key: `${record.curve.id}:d${index}:${k}`,
            deps,
            distance,
            profile: path.profile,
            rank: 0,
            reach: (high - low) / 2 + 30,
            build: (row) => deckMesh(path, { ...run, abutments }, low, high, half, (s) => decks!.height(s)!, row, this.heights),
          });
        }
      }
    }
    for (const id of used) {
      const { plan } = this.nodes.get(id)!;
      const distance = away(plan.centre);
      if ((plan.outline.length === 0 && plan.gore.length < 2) || distance > 2 * fadeOf(plan.profile) + MOVE) continue;
      const deps: unknown[] = [plan.profile, ...plan.centre];
      for (const { p, edge, mouth, shoulder } of plan.outline) deps.push(p[0], p[1], p[2], edge, mouth, shoulder);
      for (const [a, b] of plan.gore) deps.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      pieces.push({
        key: `n${id}`,
        deps,
        distance,
        profile: plan.profile,
        // Junctions lie on top.
        rank: 3,
        build: (row) => nodeMesh(plan, row, plan.profile.laneWidth, this.heights),
        rough: (row) => {
          let radius = 0;
          for (const { p } of plan.outline) radius = Math.max(radius, Math.hypot(...sub(p, plan.centre)));
          for (const [, p] of plan.gore) radius = Math.max(radius, Math.hypot(...sub(p, plan.centre)));
          return nodeMesh(plan, row, plan.profile.laneWidth, pavementHeights(this.body.radius, curves, plan.centre, radius + 10, this.heights));
        },
      });
    }
    for (const id of this.nodes.keys()) if (!used.has(id)) this.nodes.delete(id);
    this.pieces = pieces.sort((a, b) => a.distance - b.distance).slice(0, MAX_MESHES);
    // Rails wait for the edit to rest, and meanwhile may not stand where the road has left.
    if (this.editing) {
      for (const piece of this.pieces) {
        if (piece.rank !== RAIL_RANK) continue;
        const mesh = this.meshes.get(piece.key);
        if (mesh && !same(mesh.deps, piece.deps)) this.destroy(piece.key);
      }
    }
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
    if (!path) this.paths.set(record, (path = buildPath(this.body.radius, this.vectors, record)));
    return path;
  }

  private decksOf(record: CurveRecord, path: Path): Decks | undefined {
    if (!this.decks.has(record)) this.decks.set(record, decksOf(record, path));
    return this.decks.get(record);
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
      const centre: Vec3 = [p[0] * this.body.radius, p[1] * this.body.radius, p[2] * this.body.radius];
      const arms = deps.map((record, i) => ({ path: this.pathOf(record), atStart: starts[i] }));
      this.nodes.set(id, (node = { deps, plan: planNode(this.body.radius, [...centre], arms) }));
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
        Number(p.lamps ?? false), 0, 0, 0,
      ]);
      this.device.queue.writeBuffer(this.profiles, row * PROFILE * 4, data);
    }
    return row;
  }

  /**
   * The piece to build: a missing one, or the outdated one made longest ago, so
   * that an edit reaches all in turn. Those whose ground moved come before those
   * that only the road's own markings shifted along, then those built roughly,
   * and rails last. While an edit goes on, only roads and junctions are built.
   */
  private next(): Piece | null {
    let next: Piece | null = null, first = Infinity;
    for (const piece of this.pieces) {
      const rails = piece.rank === RAIL_RANK;
      if (rails && this.editing) continue;
      const mesh = this.meshes.get(piece.key);
      const current = mesh && !mesh.stale && same(mesh.deps, piece.deps);
      if (current && (this.editing || !mesh.rough)) continue;
      // Serials stay far below one class's width.
      const kind = !mesh ? 0 : current ? 3 : mesh.stale ? 1 : 2;
      const order = ((rails ? 4 : 0) + kind) * 2 ** 40 + (mesh?.serial ?? 0);
      if (order < first) [next, first] = [piece, order];
    }
    return next;
  }

  /** Builds until the frame's time is used; the old mesh shows until its successor is whole. */
  private build(): void {
    const until = performance.now() + (this.editing ? EDIT_BUDGET : BUILD_BUDGET);
    do {
      if (!this.job) {
        const piece = this.next();
        if (!piece) {
          // Rails and exact meshes may still be waiting for the edit to rest.
          this.pending = this.editing;
          return;
        }
        const row = this.row(piece.profile);
        const rough = this.editing && piece.rough !== undefined;
        this.job = { piece, rough, steps: rough ? piece.rough!(row) : piece.build(row), changed: [] };
      }
      const { piece, rough, steps, changed } = this.job;
      const step = steps.next();
      if (step.done) {
        const radius = Math.max(step.value.radius, piece.reach ?? 0);
        this.upload(piece, step.value, radius, rough, touches(this.body.radius, changed, step.value.origin, radius));
        this.job = null;
      }
    } while (performance.now() < until);
  }

  private upload(piece: Piece, data: MeshData, radius: number, rough: boolean, stale: boolean): void {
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
      radius,
      stale,
      rough,
      serial: this.serial++,
      rank: piece.rank,
      vertices: buffer(data.vertices, GPUBufferUsage.VERTEX),
      indices: buffer(data.indices, GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE),
      count: data.indices.length,
      cast: data.cast ?? 0,
      rails: data.rails ?? [],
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
