/**
 * Rivers and lakes drawn over the terrain, with advected waves after Yu,
 * Neyret, Bruneton and Holzschuch 2009, "Scalable real-time animation of rivers".
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, FACE_U, FACE_V, HDR_FORMAT, type Lighting, type OceanSurface, type RiverCounts, type Vec3, type ViewState } from "../contracts.ts";
import { faceOf } from "../cube.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { Precipitation } from "../precipitation/index.ts";
import { FIRST_USER_ID } from "../vector/types.ts";
import { rotate } from "../nav/math.ts";
import { Mirror, splitPosition } from "../upload.ts";
import type { ResolvedArea, ResolvedCurve, VectorFeatures } from "../vector/types.ts";
import { Flow, Segments, toMetres } from "./flow.ts";
import { iceConstants, iceExcess, iceFrost } from "./ice.ts";
import iceSource from "./ice.wgsl" with { type: "text" };
import { Lakes, QUADS, RANGE } from "./lakes.ts";
import { lakeMesh, riverMesh, VERTEX, type MeshData } from "./mesh.ts";
import { Particles, PER_CELL } from "./particles.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import source from "./rivers.wgsl" with { type: "text" };
import { SpriteGrid } from "./sprites.ts";
import spriteSource from "./sprites.wgsl" with { type: "text" };
import { WAVE_LAYERS, WaveTextures } from "./waves.ts";
import { lineIndices, wire, wirePipeline } from "../wireframe.ts";

const MAX_MESHES = 1024;
/** Metres after which the ice's pattern repeats exactly. */
const PERIOD = 550;
/** Words per mesh instance: origin in whole metres and the rest with the depth rank, pattern anchor. */
const INSTANCE = 12;
/** Milliseconds of mesh building per frame. */
const BUILD_BUDGET = 4;
/** Water narrower than this share of the altitude is not drawn. */
const MIN_WIDTH = 0.0004;
/** Milliseconds between queries while features load or are edited. */
const QUERY_INTERVAL = 100;
/** Above this height over the ground a sprite would cover only unresolved waves. */
const SPRITE_CEILING = 1_500;
/** Milliseconds of boundary values per frame. */
const FLOW_BUDGET = 1;
/** Particles, and the velocity field, cover water this close to the camera, metres. */
const FLOW_RADIUS = 3_000;
/** Above this altitude no water is drawn or kept. */
const CEILING = 100_000;

type Feature = ResolvedCurve | ResolvedArea;

interface Bounds {
  readonly centre: Vec3;
  readonly reach: number;
}

interface Mesh {
  readonly feature: Feature;
  readonly origin: Vec3;
  readonly radius: number;
  /** Its origin on the ice's pattern, and the share of depth that breaks ties between meshes. */
  readonly anchor: number[];
  readonly tie: number;
  readonly vertices: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly count: number;
  /** Its place in the instance buffer. */
  readonly slot: number;
  /** How far off the outline may be, metres. */
  readonly detail: number;
  /** A feature it shares water with has changed. */
  stale: boolean;
}

/** A mesh being built over some frames. */
interface Work extends Pick<Mesh, "feature" | "detail" | "stale"> {
  readonly steps: Generator<void, MeshData>;
}

export class Rivers {
  /**
   * Depth first, then colour where it matches: one surface per pixel where meshes
   * overlap. With or without the wakes of hulls, for either pass, built when first drawn.
   */
  private readonly pipelines = new Map<string, readonly GPURenderPipeline[]>();
  private readonly compile: (wakes: boolean, samples: number) => readonly GPURenderPipeline[];
  private bindGroup!: GPUBindGroup;
  /** Lakes near enough for their waves to move them. */
  private readonly lakes: Lakes;
  private readonly waves: WaveTextures;
  private readonly params: Mirror;
  private readonly paramData = new ArrayBuffer(128);
  private readonly paramFloats = new Float32Array(this.paramData);
  private readonly paramInts = new Int32Array(this.paramData);
  private readonly paramWords = new Uint32Array(this.paramData);
  private readonly grid: SpriteGrid;
  /** Written once per mesh: where it stands. */
  private readonly instances: GPUBuffer;
  private readonly instanceData = new ArrayBuffer(INSTANCE * 4);
  private readonly freeSlots = Array.from({ length: MAX_MESHES }, (_, i) => i);
  private readonly particles: Particles;

  /** By feature id. */
  private readonly meshes = new Map<number, Mesh>();
  private readonly drawn: Mesh[] = [];
  /** Everything the last query returned, what of it gets a mesh, and cached spheres. */
  private found: readonly Feature[] = [];
  private wanted: readonly Feature[] = [];
  /** `wanted` and the islands among them: what shapes depths and flow. */
  private shaping: readonly Feature[] = [];
  private chosenAt: Vec3 | null = null;
  private readonly bounds = new WeakMap<Feature, Bounds>();
  /** Centre lines of rivers and outlines of lakes. */
  private readonly lines = new WeakMap<Feature, Segments>();
  /** Single lakes, for `iceAt`. */
  private readonly pools = new WeakMap<Feature, Flow>();
  private queried: { version: number; position: Vec3; radius: number; time: number } | null = null;
  private pending = true;
  private work: Work | null = null;
  private flow: Flow;
  /** The next flow, while its boundary values are being computed. */
  private next: { flow: Flow; focus: Vec3 } | null = null;
  private flowCurves: readonly ResolvedCurve[] = [];
  private flowAreas: readonly ResolvedArea[] = [];
  private flowAt: { shaping: readonly Feature[]; position: Vec3 } | null = null;
  private waveTime = 0;
  /** Seconds by which sprites fade: real time, but a long frame counts as a short one. */
  private fadeTime = 0;
  private lastUpdate = 0;
  private gpuMeshBytes = 0;

  readonly counts: RiverCounts = { loaded: 0, drawn: 0, calls: 0, built: 0, ranks: 0, queries: 0, flows: 0, overrun: 0 };

  private readonly makeWire: (samples: number) => GPURenderPipeline[];
  /** The wireframe's pipelines, once shown, by the pass's samples. */
  private readonly wires: GPURenderPipeline[][] = [];

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly vectors: VectorFeatures,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    private readonly precipitation: Pick<Precipitation, "temperatureAt">,
    private readonly ocean: OceanSurface,
  ) {
    this.flow = new Flow(body, [], []);
    this.waves = new WaveTextures(device, body);
    this.params = new Mirror(device, device.createBuffer({
      label: "river params",
      size: this.paramData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }));
    this.grid = new SpriteGrid(device, body, this.params.buffer);
    this.particles = new Particles(body, this.grid.sources);
    this.instances = device.createBuffer({ size: MAX_MESHES * INSTANCE * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.lakes = new Lakes(device, body);

    const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: V | F, buffer: {} },
        { binding: 1, visibility: F, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: F, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 4, visibility: F, sampler: {} },
        { binding: 5, visibility: V | F, buffer: {} },
        { binding: 6, visibility: V | F, texture: { viewDimension: "2d-array" } },
        { binding: 7, visibility: V | F, sampler: {} },
      ],
    });
    const repeat = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 4, addressModeU: "repeat", addressModeV: "repeat" });
    const clamp = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const bind = (): void => {
      this.bindGroup = device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: this.params.buffer } },
          { binding: 1, resource: { buffer: this.grid.sprites } },
          { binding: 2, resource: { buffer: this.grid.cells } },
          { binding: 3, resource: this.waves.view },
          { binding: 4, resource: repeat },
          { binding: 5, resource: { buffer: this.lakes.uniform } },
          { binding: 6, resource: this.lakes.view },
          { binding: 7, resource: clamp },
        ],
      });
    };
    bind();
    this.lakes.onView = bind;

    const ice = `${iceConstants()}\nconst ice_PERIOD: f32 = ${PERIOD};\n${iceSource}`;
    const module = device.createShaderModule({ label: "rivers", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${ocean.wgsl}\n${spriteSource}\n${ice}\nconst lake_QUADS = ${QUADS}u;\nconst lake_RANGE = ${RANGE}.0;\n${source}` });
    const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    const descriptor: GPURenderPipelineDescriptor = {
      label: "rivers",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout, lighting.layout, ocean.layout] }),
      vertex: {
        module,
        entryPoint: "vs",
        buffers: [
          {
            arrayStride: INSTANCE * 4,
            stepMode: "instance",
            attributes: [
              { shaderLocation: 0, offset: 0, format: "sint32x3" },
              { shaderLocation: 5, offset: 16, format: "float32x4" },
              { shaderLocation: 6, offset: 32, format: "float32x3" },
            ],
          },
          {
            arrayStride: VERTEX * 4,
            attributes: [
              { shaderLocation: 1, offset: 0, format: "float32x3" },
              { shaderLocation: 2, offset: 12, format: "float32x3" },
              { shaderLocation: 3, offset: 24, format: "float32x4" },
              { shaderLocation: 4, offset: 40, format: "float32x2" },
            ],
          },
        ],
      },
      // Sharp bends and lake outlines wind either way.
      primitive: { topology: "triangle-list", cullMode: "none" },
    };
    this.compile = (wakes, samples) => {
      const constants = { ocean_WAKE: wakes ? 1 : 0 };
      // The meshes, and the grids of the lakes near by.
      const meshes: GPURenderPipelineDescriptor = { ...descriptor, multisample: { count: samples } };
      const grids: GPURenderPipelineDescriptor = {
        ...meshes,
        vertex: {
          module,
          entryPoint: "vs_lake",
          constants,
          buffers: [{ arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }],
        },
      };
      const depth = (of: GPURenderPipelineDescriptor) => device.createRenderPipeline({
        ...of,
        label: "rivers depth",
        fragment: { module, entryPoint: "depth_fs", constants, targets: [{ format: HDR_FORMAT, writeMask: 0 }] },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
      });
      const color = (of: GPURenderPipelineDescriptor) => device.createRenderPipeline({
        ...of,
        fragment: { module, entryPoint: "fs", constants, targets: [{ format: HDR_FORMAT, blend: { color: blend, alpha: blend } }] },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "equal" },
      });
      return [depth(meshes), depth(grids), color(meshes), color(grids)];
    };
    // Without wakes, which change nothing of where the water lies. For the meshes of rivers, those of lakes and the lakes' grids.
    this.makeWire = (samples) => {
      const constants = { ocean_WAKE: 0 };
      const meshes: GPURenderPipelineDescriptor = {
        ...descriptor, multisample: { count: samples },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
      };
      const grids: GPURenderPipelineDescriptor = {
        ...meshes,
        vertex: {
          module, entryPoint: "vs_lake", constants,
          buffers: [{ arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }],
        },
      };
      return [wirePipeline(device, meshes, "vectors"), wirePipeline(device, meshes, "water"), wirePipeline(device, grids, "water")];
    };
    this.pipelines.set("false 1", this.compile(false, 1));
  }

  get gpuBytes(): number {
    return this.grid.gpuBytes + this.instances.size + this.gpuMeshBytes + this.lakes.gpuBytes;
  }

  /** The water found around the camera has its meshes. */
  get settled(): boolean {
    return this.found.length === 0 || (!this.pending && this.queried!.version === this.vectors.version);
  }

  /**
   * Call before the scene pass. `width` and `height` are the render target's.
   * `dt` is real seconds, 0 while the simulation is paused.
   */
  update(view: ViewState, width: number, height: number, dt: number, encoder: GPUCommandEncoder): void {
    this.drawn.length = 0;
    const { counts } = this;
    counts.drawn = counts.calls = 0;
    const camera = view.surfacePos;
    const radius = Math.hypot(camera[0], camera[1], camera[2]);
    const altitude = radius - this.body.radius;
    if (altitude > CEILING) {
      if (this.found.length > 0) this.release();
      counts.loaded = 0;
      this.ocean.lakeBelow = Infinity;
      return;
    }
    const ground: Vec3 = [camera[0] / radius, camera[1] / radius, camera[2] / radius];

    // Choosing and building on different frames, to keep the worst one short.
    if (!this.gather(camera, ground, altitude) && this.pending) {
      const began = performance.now();
      this.build(camera);
      counts.overrun = Math.max(counts.overrun, performance.now() - began - BUILD_BUDGET);
    }

    const forward = rotate(view.orientation, [0, 0, -1], [0, 0, 0]);
    const tan = Math.tan(view.fovY / 2);
    const cone = Math.atan(tan * Math.hypot(1, width / height));
    for (const mesh of this.meshes.values()) {
      const x = mesh.origin[0] - camera[0], y = mesh.origin[1] - camera[1], z = mesh.origin[2] - camera[2];
      const d = Math.hypot(x, y, z);
      if (d > mesh.radius) {
        const angle = Math.acos(Math.max(-1, Math.min(1, (x * forward[0] + y * forward[1] + z * forward[2]) / d)));
        if (angle > cone + Math.asin(mesh.radius / d)) continue;
      }
      this.drawn.push(mesh);
    }
    counts.loaded = this.meshes.size;
    counts.drawn = this.drawn.length;
    this.ocean.lakeBelow = this.lakes.update(camera, forward, cone, this.meshes.values(),
      (centre, reach) => this.touching(centre, reach), encoder);
    if (this.drawn.length === 0) {
      this.particles.clear();
      return;
    }

    const high = (view.altitudeGround ?? altitude) > SPRITE_CEILING;
    if (!high) this.gatherFlow(camera);
    if (high || this.flow.empty) this.particles.clear();
    else {
      const now = performance.now() / 1000;
      // A fading sprite must not jump to its end over a hitch.
      this.fadeTime += Math.min(now - this.lastUpdate, 0.05);
      this.lastUpdate = now;
      this.particles.update(view, width, height, this.flow, dt, this.fadeTime);
    }

    const particles = this.particles;
    const floats = this.paramFloats, uints = this.paramWords;
    const { right, focal } = particles;
    floats[0] = particles.radius;
    floats[1] = particles.radius / 2;
    uints[2] = particles.columns;
    uints[3] = particles.count > 0 ? PER_CELL : 0;
    floats.set([WAVE_LAYERS[0].tile, WAVE_LAYERS[1].tile, WAVE_LAYERS[0].variance, WAVE_LAYERS[1].variance], 4);
    this.waveTime += dt;
    floats[8] = particles.clock;
    floats[9] = this.fadeTime;
    uints[10] = particles.count;
    splitPosition(this.paramInts, floats, 12, camera[0], camera[1], camera[2]);
    floats[15] = focal;
    floats[19] = width;
    floats.set(right, 20);
    floats[23] = height;
    floats.set(particles.up, 24);
    floats.set(particles.forward, 28);
    this.params.write(uints);
    this.grid.update(encoder, particles.orderWords, particles.count, particles.columns * particles.rows);

    this.waves.update(encoder, this.waveTime);
  }

  /**
   * In place of `update` while the water is not drawn: keeps what `iceAt` and
   * `shoreAt` read around the camera, and no more.
   */
  survey(view: ViewState): void {
    this.ocean.lakeBelow = Infinity;
    this.counts.drawn = this.counts.calls = 0;
    const camera = view.surfacePos;
    const radius = Math.hypot(camera[0], camera[1], camera[2]);
    const altitude = radius - this.body.radius;
    if (altitude <= CEILING) this.gather(camera, [camera[0] / radius, camera[1] / radius, camera[2] / radius], altitude);
    else if (this.found.length > 0) this.release();
  }

  /**
   * Call after everything opaque in a pass of `samples` samples, so that what is
   * under the water shows through it. Leaves group 0 as it was.
   */
  draw(pass: GPURenderPassEncoder, samples = 1): void {
    if (this.drawn.length === 0) return;
    const wakes = this.ocean.hulls;
    const key = `${wakes} ${samples}`;
    let pipelines = this.pipelines.get(key);
    if (!pipelines) this.pipelines.set(key, (pipelines = this.compile(wakes, samples)));
    pass.setBindGroup(1, this.bindGroup);
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setBindGroup(3, this.ocean.bindGroup);
    const { lakes } = this;
    const { vectors, water } = wire;
    // All depths first, then all colour.
    for (let i = 0; i < pipelines.length; i += 2) {
      pass.setPipeline(pipelines[i]);
      pass.setVertexBuffer(0, this.instances);
      for (const mesh of this.drawn) {
        if (lakes.has(mesh) || ("curve" in mesh.feature ? vectors : water)) continue;
        pass.setVertexBuffer(1, mesh.vertices);
        pass.setIndexBuffer(mesh.indices, "uint32");
        pass.drawIndexed(mesh.count, 1, 0, 0, mesh.slot);
        this.counts.calls++;
      }
      if (water || lakes.draws.length === 0) continue;
      pass.setPipeline(pipelines[i + 1]);
      this.drawLakes(pass, false);
    }
    if (vectors || water) this.drawWire(pass, samples);
  }

  private drawWire(pass: GPURenderPassEncoder, samples: number): void {
    const { lakes } = this;
    const [rivers, shores, grids] = (this.wires[samples] ??= this.makeWire(samples));
    pass.setVertexBuffer(0, this.instances);
    for (const mesh of this.drawn) {
      const river = "curve" in mesh.feature;
      if (lakes.has(mesh) || !(river ? wire.vectors : wire.water)) continue;
      pass.setPipeline(river ? rivers : shores);
      pass.setVertexBuffer(1, mesh.vertices);
      pass.setIndexBuffer(lineIndices(this.device, mesh.indices, "uint32"), "uint32");
      pass.drawIndexed(2 * mesh.count, 1, 0, 0, mesh.slot);
      this.counts.calls++;
    }
    if (!wire.water || lakes.draws.length === 0) return;
    pass.setPipeline(grids);
    this.drawLakes(pass, true);
  }

  private drawLakes(pass: GPURenderPassEncoder, lined: boolean): void {
    const { lakes } = this;
    pass.setVertexBuffer(0, lakes.nodes);
    pass.setIndexBuffer(lined ? lineIndices(this.device, lakes.indices, "uint16") : lakes.indices, lined ? "uint32" : "uint16");
    for (const { first, count } of lakes.draws) {
      if (count === 0) continue;
      pass.drawIndexed(lined ? 2 * lakes.indexCount : lakes.indexCount, count, 0, 0, first);
      this.counts.calls++;
    }
  }

  /**
   * How far past freezing over the water at `dir` is, degrees, for `iceCover`
   * and `iceCarries`; -Infinity where there is no river or lake. Depth, speed
   * and white water are those of the meshes: see mesh.ts.
   */
  iceAt(dir: Vec3): number {
    const water = this.surfaceAt(dir);
    if (!water) return -Infinity;
    const { depth, level, speed, foam } = water;
    return iceExcess(this.body.radius, iceFrost(this.precipitation.temperatureAt(dir, level), speed, foam), depth, dir);
  }

  /**
   * Metres from `dir` to the shore of the lake it is on, islands' shores included;
   * 0 off the lakes. The lake's waves grow with the depth that goes with it.
   */
  shoreAt(dir: Vec3): number {
    const x = dir[0] * this.body.radius, y = dir[1] * this.body.radius, z = dir[2] * this.body.radius;
    let inside = 0, island = 40;
    for (const feature of this.shaping) {
      if ("curve" in feature || !this.near(feature, x, y, z)) continue;
      const depth = this.poolOf(feature).lakeAt(x, y, z).depth;
      const distance = this.lineOf(feature).distance(x, y, z, 40);
      if (feature.area.island) {
        if (depth > 0) return 0;
        island = Math.min(island, distance);
      } else if (depth > 0) inside = Math.max(inside, distance);
    }
    return Math.min(inside, island);
  }

  /** A lake alone, or an island as the lake it would be. */
  private poolOf(feature: ResolvedArea): Flow {
    let pool = this.pools.get(feature);
    if (!pool) {
      const area = { ...feature.area, island: false };
      this.pools.set(feature, (pool = new Flow(this.body, [], [{ ...feature, area }])));
    }
    return pool;
  }

  /** The river or lake at `dir`, as its mesh has it; null where there is none. */
  private surfaceAt(dir: Vec3): { depth: number; level: number; speed: number; foam: number } | null {
    const x = dir[0] * this.body.radius, y = dir[1] * this.body.radius, z = dir[2] * this.body.radius;
    let lakeDepth = 0, lakeLevel = 0;
    for (const feature of this.shaping) {
      if ("curve" in feature || !this.near(feature, x, y, z)) continue;
      const depth = this.poolOf(feature).lakeAt(x, y, z).depth;
      if (depth <= 0) continue;
      if (feature.area.island) return null;
      if (depth > lakeDepth) {
        lakeDepth = depth;
        lakeLevel = feature.z;
      }
    }
    // Where surfaces overlap the deepest is drawn. A lake stills the rivers that
    // enter it, and well inside, it alone is there.
    const moving = 1 - smoothstep(0, 1, lakeDepth);
    const covered = smoothstep(2.5, 4, lakeDepth);
    let best = lakeDepth, level = lakeLevel, speed = 0, foam = 0;
    for (const feature of this.shaping) {
      if (!("curve" in feature) || !this.near(feature, x, y, z)) continue;
      const line = this.lineOf(feature);
      const r = feature.curve.width / 2;
      const d = line.distance(x, y, z, r);
      if (d >= r) continue;
      const { index: i, t } = line;
      const depth = feature.depth * (1 - (d / r) ** 2) * (1 - covered);
      if (depth <= best || feature.buried?.[i]) continue;
      best = depth;
      level = feature.z[i] + (feature.z[i + 1] - feature.z[i]) * t;
      const own = feature.flow / Math.max(feature.depth * feature.curve.width * 0.67, 0.1);
      const { u } = feature;
      const slope = (feature.z[i] - feature.z[i + 1]) / Math.max(u[i + 1] - u[i], 1);
      speed = own * moving;
      foam = smoothstep(0.012, 0.08, slope) * smoothstep(0.6, 2.5, own)
        * smoothstep(r, 4 * r, Math.min(u[i], u[u.length - 1] - u[i])) * moving;
    }
    return best > 0 ? { depth: best, level, speed, foam } : null;
  }

  private lineOf(feature: Feature): Segments {
    let line = this.lines.get(feature);
    if (!line) {
      line = new Segments();
      const points = feature.points.map((p) => toMetres(this.body.radius, p));
      for (let i = 1; i < points.length; i++) line.add(points[i - 1], points[i]);
      // An outline is closed.
      if (!("curve" in feature)) line.add(points[points.length - 1], points[0]);
      this.lines.set(feature, line);
    }
    return line;
  }

  private near(feature: Feature, x: number, y: number, z: number): boolean {
    const { centre, reach } = this.boundsOf(feature);
    return Math.hypot(centre[0] - x, centre[1] - y, centre[2] - z) < reach;
  }

  /** Frees everything that is kept for the water in view. */
  private release(): void {
    for (const [id, mesh] of this.meshes) this.destroy(id, mesh);
    this.lakes.draws.length = 0;
    this.found = this.wanted = this.shaping = [];
    this.queried = this.chosenAt = this.flowAt = this.next = this.work = null;
    this.flow = new Flow(this.body, [], []);
    this.flowCurves = [];
    this.flowAreas = [];
    this.particles.clear();
  }

  /**
   * The features wide enough to see. The network is asked again only when it
   * changes or the camera has moved far, because the query scans every basin.
   */
  private gather(camera: Vec3, ground: Vec3, altitude: number): boolean {
    const radius = Math.min(200_000, 30_000 + 2 * Math.max(altitude, 0));
    const last = this.queried;
    const now = performance.now();
    const changed = last !== null && last.version !== this.vectors.version && now - last.time > QUERY_INTERVAL;
    let stale = !last || changed || Math.abs(radius - last.radius) > 0.25 * last.radius || apart(this.body.radius, ground, last.position) > 0.1 * radius;
    if (stale) {
      this.counts.queries++;
      this.queried = { version: this.vectors.version, position: ground, radius, time: now };
      const region = { centre: ground, radius };
      this.found = [
        ...this.vectors.curvesNear(region).filter((c) => c.curve.kind === "river"),
        ...this.vectors.areasNear(region).filter((a) => !a.buried),
      ];
    }
    stale ||= !this.chosenAt || Math.hypot(camera[0] - this.chosenAt[0], camera[1] - this.chosenAt[1], camera[2] - this.chosenAt[2])
      > Math.max(300, 0.1 * altitude);
    if (!stale) return false;
    this.counts.ranks++;
    // Copies: the navigator rewrites `camera` in place.
    this.chosenAt = [camera[0], camera[1], camera[2]];

    // By distance over size: what covers the most pixels comes first.
    const ranked: { feature: Feature; rank: number }[] = [];
    const islands: Feature[] = [];
    const narrowest = altitude * MIN_WIDTH;
    for (const feature of this.found) {
      const river = "curve" in feature;
      if (river && feature.curve.width < narrowest) continue;
      const { centre, reach } = this.boundsOf(feature);
      const size = river ? feature.curve.width : reach;
      if (size < narrowest) continue;
      const distance = Math.max(Math.hypot(centre[0] - camera[0], centre[1] - camera[1], centre[2] - camera[2]) - reach, 1);
      // Beyond this a river is under half a pixel.
      if (distance > 2_500 * size) continue;
      // Islands are boundaries of the flow, not water.
      if (!river && feature.area.island) islands.push(feature);
      else ranked.push({ feature, rank: distance / size });
    }
    ranked.sort((a, b) => a.rank - b.rank);
    if (ranked.length > MAX_MESHES) ranked.length = MAX_MESHES;
    this.wanted = ranked.map((r) => r.feature);
    this.shaping = this.wanted.concat(islands);

    const ids = new Set(this.wanted.map(idOf));
    const present = changed ? new Set(this.found.map(idOf)) : null;
    for (const [id, mesh] of this.meshes) {
      if (ids.has(id)) continue;
      this.destroy(id, mesh);
      // Removed, not just out of sight: what it overlapped has lost its water.
      if (present && !present.has(id)) this.staleAround(mesh.feature);
    }
    this.pending = true;
    return true;
  }

  /** Sphere about a feature, on the sea-level sphere, metres. */
  private boundsOf(feature: Feature): Bounds {
    let bounds = this.bounds.get(feature);
    if (!bounds) {
      const points = feature.points;
      const middle = points[points.length >> 1];
      // A sample of the points is enough for a sphere.
      let reach = apart(this.body.radius, points[0], middle);
      for (let i = 4; i < points.length; i += 8) reach = Math.max(reach, apart(this.body.radius, points[i], middle));
      reach = Math.max(reach, apart(this.body.radius, points[points.length - 1], middle));
      reach += "curve" in feature ? feature.curve.footprintWidth / 2 : feature.area.bankWidth;
      this.bounds.set(feature, (bounds = { centre: toMetres(this.body.radius, middle), reach }));
    }
    return bounds;
  }

  /** The gathered features whose spheres touch the given one. */
  private touching(centre: Vec3, reach: number): { curves: ResolvedCurve[]; areas: ResolvedArea[] } {
    const curves: ResolvedCurve[] = [], areas: ResolvedArea[] = [];
    for (const feature of this.shaping) {
      const bounds = this.boundsOf(feature);
      const d = Math.hypot(bounds.centre[0] - centre[0], bounds.centre[1] - centre[1], bounds.centre[2] - centre[2]);
      if (d >= bounds.reach + reach) continue;
      if ("curve" in feature) curves.push(feature);
      else areas.push(feature);
    }
    return { curves, areas };
  }

  /** Builds missing and changed meshes, nearest first, for a while each frame. */
  private build(camera: Vec3): void {
    const until = performance.now() + BUILD_BUDGET;
    if (this.work && !this.carryOn(this.work, until)) return;
    for (const feature of this.wanted) {
      const id = idOf(feature);
      const mesh = this.meshes.get(id);
      const { centre, reach } = this.boundsOf(feature);
      // About a pixel at the nearest it can be, never finer than the river needs.
      const distance = Math.hypot(centre[0] - camera[0], centre[1] - camera[1], centre[2] - camera[2]) - reach;
      const detail = Math.max(0.25, "curve" in feature ? 0.02 * feature.curve.width : 0, 0.0007 * distance);
      // Only what changed, or is now seen from much closer, is rebuilt.
      if (mesh?.feature === feature && !mesh.stale && mesh.detail <= 3 * detail) continue;
      if (performance.now() > until) return;
      // The water around it, for depths where surfaces overlap.
      const near = this.touching(centre, reach);
      const flow = new Flow(this.body, near.curves.filter((c) => c !== feature), near.areas.filter((a) => a !== feature));
      this.work = { feature, detail, stale: false, steps: "curve" in feature ? riverMesh(feature, flow, detail) : lakeMesh(feature, flow, detail) };
      if (!this.carryOn(this.work, until)) return;
    }
    this.pending = [...this.meshes.values()].some((mesh) => mesh.stale);
  }

  /** Goes on with a mesh until the time given; true once it is there. */
  private carryOn(work: Work, until: number): boolean {
    let step = work.steps.next();
    while (!step.done) {
      if (performance.now() > until) return false;
      step = work.steps.next();
    }
    this.work = null;
    const { feature, detail, stale } = work;
    // Gone, or replaced, since it was begun.
    if (!this.wanted.includes(feature)) return true;
    const id = idOf(feature);
    const mesh = this.meshes.get(id);
    if (mesh) this.destroy(id, mesh);
    this.meshes.set(id, this.upload(feature, step.value, detail, stale));
    this.counts.built++;
    // Depths are shared where surfaces overlap, so an edit reaches its neighbours.
    if (mesh ? mesh.feature !== feature : id >= FIRST_USER_ID) {
      if (mesh) this.staleAround(mesh.feature);
      this.staleAround(feature);
    }
    return true;
  }

  /** Marks the other meshes that share water with a feature. */
  private staleAround(feature: Feature): void {
    const { centre, reach } = this.boundsOf(feature);
    const id = idOf(feature);
    // Point by point: the sphere about a long river would take in everything near it.
    const points = feature.points.map((p) => toMetres(this.body.radius, p));
    for (const mesh of this.work ? [...this.meshes.values(), this.work] : this.meshes.values()) {
      if (mesh.stale || idOf(mesh.feature) === id) continue;
      const bounds = this.boundsOf(mesh.feature);
      if (Math.hypot(bounds.centre[0] - centre[0], bounds.centre[1] - centre[1], bounds.centre[2] - centre[2]) > bounds.reach + reach) continue;
      const theirs = this.lineOf(mesh.feature);
      const margin = widthOf(feature) + widthOf(mesh.feature);
      mesh.stale = points.some((p) => theirs.distance(p[0], p[1], p[2], margin) < margin);
    }
  }

  private upload(feature: Feature, data: MeshData, detail: number, stale: boolean): Mesh {
    const buffer = (array: Float32Array | Uint32Array, usage: GPUBufferUsageFlags): GPUBuffer => {
      // Not mappedAtCreation: WebKit loses data written that way.
      const out = this.device.createBuffer({ size: array.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(out, 0, array.buffer, 0, array.byteLength);
      this.gpuMeshBytes += out.size;
      return out;
    };
    const slot = this.freeSlots.pop()!;
    const floats = new Float32Array(this.instanceData);
    splitPosition(new Int32Array(this.instanceData), floats, 0, data.origin[0], data.origin[1], data.origin[2]);
    // Breaks depth ties between meshes.
    const tie = (slot % 16) * 2e-6;
    const anchor = patternAnchor(data.origin);
    floats[7] = tie;
    floats.set(anchor, 8);
    this.device.queue.writeBuffer(this.instances, slot * INSTANCE * 4, this.instanceData);
    return {
      feature,
      origin: data.origin,
      anchor,
      tie,
      slot,
      radius: data.radius,
      vertices: buffer(data.vertices, GPUBufferUsage.VERTEX),
      indices: buffer(data.indices, GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE),
      count: data.indices.length,
      detail,
      stale,
    };
  }

  private destroy(id: number, mesh: Mesh): void {
    this.lakes.forget(mesh);
    this.gpuMeshBytes -= mesh.vertices.size + mesh.indices.size;
    mesh.vertices.destroy();
    mesh.indices.destroy();
    this.freeSlots.push(mesh.slot);
    this.meshes.delete(id);
  }

  /** Keeps the velocity field to the water near the camera. */
  private gatherFlow(camera: Vec3): void {
    if (this.next?.flow.prepare(FLOW_BUDGET, this.next.focus, FLOW_RADIUS * 1.2)) {
      this.flow = this.next.flow;
      this.next = null;
    }
    const last = this.flowAt;
    if (this.next || (last && last.shaping === this.shaping && Math.hypot(camera[0] - last.position[0], camera[1] - last.position[1], camera[2] - last.position[2])
      < 0.2 * FLOW_RADIUS)) return;
    const position: Vec3 = [camera[0], camera[1], camera[2]];
    this.flowAt = { shaping: this.shaping, position };
    const { curves, areas } = this.touching(camera, FLOW_RADIUS * 1.2);
    if (same(curves, this.flowCurves) && same(areas, this.flowAreas)) return;
    this.flowCurves = curves;
    this.flowAreas = areas;
    this.counts.flows++;
    this.next = { flow: new Flow(this.body, curves, areas, (node) => this.vectors.curvesAt(node)), focus: position };
  }
}

/** A point on the ice's pattern: along the axes of the cube face it is on, wrapped. */
function patternAnchor(p: Vec3): number[] {
  const face = faceOf(p[0], p[1], p[2]);
  const along = (a: Vec3): number => (p[0] * a[0] + p[1] * a[1] + p[2] * a[2]) % PERIOD;
  return [along(FACE_U[face]), along(FACE_V[face]), face];
}

/** How far from its points a feature's water or banks may lie. */
function widthOf(feature: Feature): number {
  return "curve" in feature ? feature.curve.footprintWidth / 2 : feature.area.bankWidth;
}

function idOf(feature: Feature): number {
  return "curve" in feature ? feature.curve.id : feature.area.id;
}

/** Metres between two unit directions. */
function apart(radius: number, a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * radius;
}

function same<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}
