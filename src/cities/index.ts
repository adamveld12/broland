/**
 * The buildings of the cities around the camera: boxes with flat or pitched
 * roofs, all in one draw. settle.ts says where a city stands, layout.ts what is
 * in it; this puts each building on the ground, a few milliseconds a frame.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type Lighting, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { rotate } from "../nav/math.ts";
import type { GroundField } from "../planet/terrain.ts";
import { Mirror, splitPosition } from "../upload.ts";
import type { VectorRegion } from "../vector/types.ts";
import source from "./cities.wgsl" with { type: "text" };
import { BLOCK, buildingsOf, CORE, FRINGE, Kind, TOWN, placeIn, sprawlAt, urbanAt, type Building as Planned } from "./layout.ts";
import { type City, type CitySites } from "./sites.ts";
import { footprintOf, groundAt, type Footprint } from "./bend.ts";
import { outerOf } from "./suburbs.ts";
import { drawTriangles, sequenceLines, wire, wirePipeline } from "../wireframe.ts";

/** Metres to which houses, blocks and towers are drawn, by `Kind`; the streets and roofs in the terrain's tiles go on beyond. */
const REACHES = [5_000, 16_000, 25_000] as const;
const REACH = REACHES[Kind.Tower];
/** Buildings at once. */
const CAPACITY = 65_536;
/** Shadow maps wider than this, metres from their middle, leave houses out: they are too small to tell there. */
const COARSE = 1_000;
/** Slots uploaded together, if any of them changed. */
const RUN = 512;
/** Room for the draw lists of a frame, one for the scene and one for each shadow map drawn. */
const LISTED = 2 * CAPACITY;
/** Metres that a building may rise above the middle of its block's ground, or stand off to its side. */
const AROUND = 400;
/** Words of `Building` in cities.wgsl. */
const WORDS = 16;
const VERTICES = 42;
const MASK_VERTICES = 30;
/** Milliseconds a frame for putting buildings up, and for planning the cities that come into reach. */
const BUDGET = 2;
const PLANNING = 1;
/** Metres the camera moves before the blocks in reach are looked for again. */
const MOVE = 400;
/** Metres the walls go into the lowest ground under them. */
const FOOTING = 0.5;
/** A building's ground may not rise by more than this share of its shorter side, nor lie lower than this above the sea, metres. */
const STEEPEST = 0.3;
const LOWEST = 2;
/** Metres kept from rivers and lakes, and from the edge of a road. */
const BANK = 6;
const KERB = 3;
/** Metres between the points at which a large building looks for them: a shed of 4 m and its kerbs are as wide. */
const GAP = 10;

/** A building as it is drawn. */
export interface Building {
  /** The middle of its ground floor, surface axes, metres. */
  readonly point: Vec3;
  /** Unit vector along its width; its depth is across that and the vertical. */
  readonly along: Vec3;
  readonly width: number;
  readonly depth: number;
  /** From the ground floor to the top of the roof. */
  readonly height: number;
}

interface Block {
  readonly i: number;
  readonly j: number;
  readonly kind: Kind;
  /** Its middle at about the height of the city, surface axes, metres. */
  readonly at: Vec3;
  /** The same along the city's axes. */
  readonly near: readonly [number, number];
  /** Of its buildings; null until they are up. */
  slots: number[] | null;
  /** To be put up, or put up again as its ground has changed. */
  waiting: boolean;
}

/** A city in reach. Its plan is made a row of blocks at a time, from the middle outwards. */
interface Standing {
  readonly city: City;
  /** Blocks from the middle to the end along each axis. */
  readonly half: number;
  /** `Kind` + 1 of the blocks, row after row along x, 0 where there is none; and where their middles lie on the ground, along the city's axes. */
  readonly plan: Uint8Array;
  readonly middles: Float32Array;
  /** Rows planned so far. */
  rows: number;
  /** Those up or waiting, by their place in `plan`. */
  readonly blocks: Map<number, Block>;
}

/** The rows of a city from its middle outwards: 0, -1, 1, -2 and so on. */
const rowOf = (n: number): number => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

export class Cities implements ShadowCaster {
  private readonly standing = new Map<City, Standing>();
  private readonly free = Array.from({ length: CAPACITY }, (_, i) => CAPACITY - 1 - i);
  private readonly built: (Building | null)[] = new Array(CAPACITY).fill(null);
  /** One past the last slot in use. */
  private count = 0;
  /** Runs of slots changed since the last upload. */
  private readonly dirty = new Uint8Array(CAPACITY / RUN);
  /** Every block that is up; made anew when `changed`. */
  private up: Block[] = [];
  private changed = false;
  /** Blocks to put up, the nearest last. */
  private queue: { readonly city: City; readonly block: Block }[] = [];
  /** The slots to draw, list after list; `listed` counts those of this frame, `seen` those for the scene. */
  private readonly list = new Uint32Array(LISTED);
  private readonly listBuffer: GPUBuffer;
  private listed = 0;
  private seen = 0;
  private readonly at: [number, number, number] = [0, 0, 0];
  private readonly forward: [number, number, number] = [0, 0, 0];
  private readonly data = new ArrayBuffer(CAPACITY * WORDS * 4);
  private readonly ints = new Int32Array(this.data);
  private readonly floats = new Float32Array(this.data);
  private readonly words = new Uint32Array(this.data);
  private readonly buffer: GPUBuffer;
  private readonly cameraData = new ArrayBuffer(32);
  private readonly camera: Mirror;
  private readonly group: GPUBindGroup;
  private readonly pipeline: GPURenderPipeline;
  private readonly masks: GPURenderPipeline;
  private readonly makeWire: () => GPURenderPipeline;
  /** The wireframe's pipeline, once shown. */
  private lines: GPURenderPipeline | null = null;
  private readonly caster: GPURenderPipeline;
  private full = false;
  /** Where the camera was when the cities in reach were last looked for. */
  private from: Vec3 | null = null;
  /** The version of `sites` at that time. */
  private version = -1;

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly sites: CitySites,
    private readonly ground: Pick<GroundField, "heightAt" | "edges" | "pond">,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    casterLayout: GPUBindGroupLayout,
  ) {
    this.buffer = device.createBuffer({ label: "buildings", size: this.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.listBuffer = device.createBuffer({ label: "buildings drawn", size: this.list.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.camera = new Mirror(device, device.createBuffer({ label: "buildings camera", size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    const visibility = GPUShaderStage.VERTEX;
    const layout = device.createBindGroupLayout({
      label: "buildings",
      entries: [{ binding: 0, visibility, buffer: { type: "read-only-storage" } }, { binding: 1, visibility, buffer: {} }, { binding: 2, visibility, buffer: { type: "read-only-storage" } }],
    });
    this.group = device.createBindGroup({
      layout,
      entries: [this.buffer, this.camera.buffer, this.listBuffer].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const code = source.replace("${REACHES}", REACHES.map((d) => d.toFixed(1)).join(", "));
    const split = code.indexOf("@group(0) @binding(0) var<uniform> cascade");
    const depthStencil: GPUDepthStencilState = { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" };
    const module = device.createShaderModule({ label: "buildings", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${code.slice(0, split)}` });
    const describe: GPURenderPipelineDescriptor = {
      label: "buildings",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout, lighting.layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil,
      multisample: { count: SCENE_SAMPLES },
    };
    this.pipeline = device.createRenderPipeline(describe);
    this.makeWire = () => wirePipeline(device, describe, "towns");
    this.masks = device.createRenderPipeline({
      label: "building masks",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
      vertex: { module, entryPoint: "vs_mask" },
      fragment: { module, entryPoint: "fs_mask", targets: [{ format: HDR_FORMAT, writeMask: 0 }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil,
    });
    const shadow = device.createShaderModule({ label: "building shadows", code: code.slice(0, code.indexOf("struct Varyings")) + code.slice(split) });
    this.caster = device.createRenderPipeline({
      label: "building shadows",
      layout: device.createPipelineLayout({ bindGroupLayouts: [casterLayout, layout] }),
      vertex: { module: shadow, entryPoint: "vs_shadow" },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil,
    });
  }

  /** Every building in reach stands. */
  get settled(): boolean {
    return this.queue.length === 0 && [...this.standing.values()].every(({ rows, half }) => rows === 2 * half);
  }

  private askedAt = -Infinity;

  /** Whether `buildings` was asked for in the last second, so that they are to be kept up though none is drawn. */
  get asked(): boolean {
    return performance.now() - this.askedAt < 1000;
  }

  /** The buildings, as drawn, whose walls come within `radius` metres of `at`, measured along the ground. */
  buildings(at: Vec3, radius: number): Building[] {
    this.askedAt = performance.now();
    const found: Building[] = [];
    const up = Math.hypot(...at);
    const v: Vec3 = [at[0] / up, at[1] / up, at[2] / up];
    for (let slot = 0; slot < this.count; slot++) {
      const building = this.built[slot];
      if (!building) continue;
      const { point: p, along: a, width, depth } = building;
      const x = at[0] - p[0], y = at[1] - p[1], z = at[2] - p[2];
      if (x * x + y * y + z * z > (radius + width + depth + up - Math.hypot(...p) + 1000) ** 2) continue;
      const across: Vec3 = [v[1] * a[2] - v[2] * a[1], v[2] * a[0] - v[0] * a[2], v[0] * a[1] - v[1] * a[0]];
      const outX = Math.max(0, Math.abs(x * a[0] + y * a[1] + z * a[2]) - width / 2);
      const outY = Math.max(0, Math.abs(x * across[0] + y * across[1] + z * across[2]) - depth / 2);
      if (outX * outX + outY * outY <= radius * radius) found.push(building);
    }
    return found;
  }

  /** Call when the ground has changed in these places: the blocks over them are put up again. */
  invalidate(regions: readonly VectorRegion[]): void {
    const R = this.body.radius;
    let more = false;
    for (const { city, blocks } of this.standing.values()) {
      const { centre, outer } = city;
      const near = regions.filter((r) => Math.hypot(r.centre[0] - centre[0], r.centre[1] - centre[1], r.centre[2] - centre[2]) * R < r.radius + outer + BLOCK);
      if (near.length === 0) continue;
      for (const block of blocks.values()) {
        const [x, y, z] = block.at, k = 1 / Math.hypot(x, y, z);
        if (!block.slots || block.waiting || !near.some((r) => Math.hypot(r.centre[0] - x * k, r.centre[1] - y * k, r.centre[2] - z * k) * R < r.radius + BLOCK)) continue;
        block.waiting = more = true;
        this.queue.push({ city, block });
      }
    }
    if (more) this.order();
  }

  /** Call before the shadows and the scene pass. */
  update(view: ViewState, aspect: number): void {
    const { surfacePos: at } = view, { from } = this;
    this.listed = this.seen = 0;
    if (!from || this.version !== this.sites.version || Math.hypot(at[0] - from[0], at[1] - from[1], at[2] - from[2]) > MOVE) this.survey(at);
    if (this.standing.size === 0) return;
    this.draft();
    const end = performance.now() + BUDGET;
    while (this.queue.length > 0 && performance.now() < end) {
      const { city, block } = this.queue.pop()!;
      if (block.waiting) this.putUp(city, block);
    }
    while (this.count > 0 && !this.built[this.count - 1]) this.count--;
    for (let run = 0; run < this.dirty.length; run++) {
      if (!this.dirty[run]) continue;
      const first = run;
      while (this.dirty[run]) this.dirty[run++] = 0;
      this.device.queue.writeBuffer(this.buffer, first * RUN * WORDS * 4, this.words, first * RUN * WORDS, (run - first) * RUN * WORDS);
    }
    splitPosition(new Int32Array(this.cameraData), new Float32Array(this.cameraData), 0, at[0], at[1], at[2]);
    this.camera.write(new Uint32Array(this.cameraData));

    if (this.changed) {
      this.changed = false;
      this.up = [];
      for (const { blocks } of this.standing.values()) for (const block of blocks.values()) if (block.slots && block.slots.length > 0) this.up.push(block);
    }
    this.at[0] = at[0];
    this.at[1] = at[1];
    this.at[2] = at[2];
    const f = rotate(view.orientation, [0, 0, -1], this.forward);
    const cone = Math.atan(Math.tan(view.fovY / 2) * Math.hypot(1, aspect)), sin = Math.sin(cone), cos = Math.cos(cone);
    this.seen = this.choose((x, y, z) => {
      // Within the cone around the view, or no farther from it than a block reaches.
      const ahead = x * f[0] + y * f[1] + z * f[2], aside = Math.sqrt(Math.max(0, x * x + y * y + z * z - ahead * ahead));
      return aside * cos - ahead * sin < AROUND;
    }).count;
  }

  /** Lists the buildings of the blocks whose middle, from the camera, passes the test. */
  private choose(test: (x: number, y: number, z: number) => boolean, houses = true): { first: number; count: number } {
    const { list, at } = this, first = this.listed;
    let n = first;
    for (const { slots, at: p, kind } of this.up) {
      if (!slots || (kind === Kind.House && !houses) || n + slots.length > LISTED || !test(p[0] - at[0], p[1] - at[1], p[2] - at[2])) continue;
      for (let i = 0; i < slots.length; i++) list[n++] = slots[i];
    }
    this.listed = n;
    if (n > first) this.device.queue.writeBuffer(this.listBuffer, first * 4, list, first, n - first);
    return { first, count: n - first };
  }

  /** Lets go of the blocks out of reach and takes up those now in it. */
  private survey(at: Vec3): void {
    this.from = [at[0], at[1], at[2]];
    this.version = this.sites.version;
    const R = this.body.radius, r = Math.hypot(...at);
    const dir: Vec3 = [at[0] / r, at[1] / r, at[2] / r];
    const away = ([x, y, z]: Vec3, k: number): number => Math.hypot(x * k - at[0], y * k - at[1], z * k - at[2]);
    for (const standing of this.standing.values()) {
      const gone = away(standing.city.centre, R) > 1.2 * REACH;
      for (const [n, block] of standing.blocks) {
        if (!gone && away(block.at, 1) < 1.1 * REACHES[block.kind]) continue;
        this.takeDown(block);
        standing.blocks.delete(n);
      }
      if (gone) this.standing.delete(standing.city);
    }
    if (r - R < REACH) {
      for (const city of this.sites.near(dir, REACH / R)) {
        if (this.standing.has(city) || away(city.centre, R) > REACH) continue;
        const half = Math.ceil(outerOf(city) / BLOCK);
        this.standing.set(city, { city, half, plan: new Uint8Array(4 * half * half), middles: new Float32Array(8 * half * half), rows: 0, blocks: new Map() });
      }
    }
    for (const standing of this.standing.values()) this.takeUp(standing, 0, standing.rows);
    this.order();
  }

  /** Goes on with the plans of the cities in reach. */
  private draft(): void {
    const end = performance.now() + PLANNING;
    let more = false;
    for (const standing of this.standing.values()) {
      const { city, half, plan, middles } = standing, first = standing.rows;
      while (standing.rows < 2 * half && performance.now() < end) {
        const row = rowOf(standing.rows++);
        let near: [number, number] | undefined;
        for (let i = -half; i < half; i++) {
          const sprawl = sprawlAt(city, i, row), urban = urbanAt(city, sprawl, i, row);
          if (sprawl <= -FRINGE) continue;
          const place = (row + half) * 2 * half + i + half;
          middles.set((near = groundAt(city.bend, (i + 0.5) * BLOCK, (row + 0.5) * BLOCK, near)), 2 * place);
          plan[place] = 1 + (urban >= CORE ? Kind.Tower : urban >= TOWN ? Kind.Block : Kind.House);
        }
      }
      if (standing.rows > first) more = this.takeUp(standing, first, standing.rows) || more;
    }
    if (more) this.order();
  }

  /** Queues the blocks in reach of some of a city's rows, and says whether there were any. */
  private takeUp({ city, half, plan, middles, blocks }: Standing, first: number, last: number): boolean {
    const R = this.body.radius, at = this.from!, level = R + this.ground.heightAt(city.centre);
    const r = Math.hypot(...at), [a, b] = placeIn(city, R, [at[0] / r, at[1] / r, at[2] / r]);
    // Of the camera above the city, metres; the ground's curve does not count for these distances.
    const above = r - level, side = 2 * half, before = this.queue.length;
    for (let n = first; n < last; n++) {
      const j = rowOf(n);
      for (let i = -half, place = (j + half) * side; i < half; i++, place++) {
        const code = plan[place];
        if (code === 0) continue;
        const kind: Kind = code - 1, px = middles[2 * place], py = middles[2 * place + 1], x = px - a, y = py - b;
        if (x * x + y * y + above * above > REACHES[kind] ** 2 || blocks.has(place)) continue;
        const dir = this.direction(city, px, py);
        const block: Block = { i, j, kind, near: [px, py], at: [dir[0] * level, dir[1] * level, dir[2] * level], slots: null, waiting: true };
        blocks.set(place, block);
        this.queue.push({ city, block });
      }
    }
    return this.queue.length > before;
  }

  /** Puts the nearest blocks at the end of the queue, and forgets those no longer wanted. */
  private order(): void {
    const at = this.from!;
    this.queue = this.queue.filter(({ block }) => block.waiting)
      .map((each) => ({ each, d: Math.hypot(each.block.at[0] - at[0], each.block.at[1] - at[1], each.block.at[2] - at[2]) }))
      .sort((a, b) => b.d - a.d).map(({ each }) => each);
  }

  private takeDown(block: Block): void {
    block.waiting = false;
    if (block.slots) this.clear(block.slots);
    block.slots = null;
    this.changed = true;
  }

  private clear(slots: readonly number[]): void {
    for (const slot of slots) {
      this.built[slot] = null;
      this.free.push(slot);
    }
  }

  /** Puts up the buildings of a block, in place of those that stood there. */
  private putUp(city: City, block: Block): void {
    this.takeDown(block);
    const slots: number[] = [];
    block.slots = slots;
    let last: { readonly plan: Planned; readonly level: { low: number; high: number } | null } | null = null;
    for (const plan of buildingsOf(city, block.i, block.j)) {
      // A tower shares its base's ground, and does not stand without it.
      const foot = footprintOf(city.bend, plan, block.near);
      const level: { low: number; high: number } | null = last && last.plan.x === plan.x && last.plan.y === plan.y ? last.level : this.level(city, foot);
      last = { plan, level };
      if (!level) continue;
      if (this.free.length === 0) {
        if (!this.full) console.warn(`More than ${CAPACITY} buildings are in reach; the farthest are left out.`);
        this.full = true;
        return;
      }
      const slot = this.free.pop()!;
      slots.push(slot);
      this.count = Math.max(this.count, slot + 1);
      this.write(slot, city, plan, foot, level.low - FOOTING, level.high);
    }
  }

  private direction({ centre, x, y }: City, a: number, b: number): Vec3 {
    const R = this.body.radius;
    const p = [0, 1, 2].map((c) => centre[c] + (a * x[c] + b * y[c]) / R);
    const k = 1 / Math.hypot(p[0], p[1], p[2]);
    return [p[0] * k, p[1] * k, p[2] * k];
  }

  /** The lowest and highest ground under a building, or null where it cannot stand. */
  private level(city: City, { x, y, cos, sin, width, depth }: Footprint): { low: number; high: number } | null {
    const { ground } = this;
    const at = (a: number, b: number): Vec3 => {
      const w = (a * width) / 2, d = (b * depth) / 2;
      return this.direction(city, x + w * cos - d * sin, y + w * sin + d * cos);
    };
    let low = Infinity, high = -Infinity;
    for (const [a, b] of [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const dir = at(a, b), height = ground.heightAt(dir);
      if (height < LOWEST || ground.pond > 0.3 || this.taken(dir)) return null;
      low = Math.min(low, height);
      high = Math.max(high, height);
    }
    if (high - low > STEEPEST * Math.min(width, depth)) return null;
    // A lane or a town's shed fits between the corners of a large building.
    const across = Math.ceil(width / GAP), along = Math.ceil(depth / GAP);
    if (across > 1 || along > 1) {
      for (let i = 0; i <= across; i++) for (let k = 0; k <= along; k++) if (this.taken(at((2 * i) / across - 1, (2 * k) / along - 1))) return null;
    }
    return { low, high };
  }

  /** Whether water, a road or a town drawn by hand has the ground here. */
  private taken(dir: Vec3): boolean {
    const { water, road, deck, building, plot } = this.ground.edges(dir);
    return water < BANK || Math.min(road, deck, building) < KERB || plot >= 0;
  }

  private write(slot: number, city: City, { height, ridge, kind, look }: Planned, { x, y, cos, sin, width, depth }: Footprint, foot: number, floor: number): void {
    const { floats, words } = this;
    const dir = this.direction(city, x, y), out = this.body.radius + foot;
    const at = slot * WORDS;
    splitPosition(this.ints, floats, at, dir[0] * out, dir[1] * out, dir[2] * out);
    floats[at + 3] = width;
    floats[at + 7] = depth;
    const along: Vec3 = [cos * city.x[0] + sin * city.y[0], cos * city.x[1] + sin * city.y[1], cos * city.x[2] + sin * city.y[2]];
    floats.set(along, at + 8);
    floats[at + 11] = height;
    floats[at + 12] = floor - foot;
    floats[at + 13] = ridge;
    words[at + 14] = kind satisfies Kind;
    words[at + 15] = look;
    const level = this.body.radius + floor;
    this.built[slot] = { point: [dir[0] * level, dir[1] * level, dir[2] * level], along, width, depth, height: height + ridge };
    this.dirty[Math.floor(slot / RUN)] = 1;
  }

  /** Whether `draw` has anything to draw this frame. */
  get inView(): boolean {
    return this.seen > 0;
  }

  /** Before the ground, in the pass whose group 0 is the frame: keeps what is behind buildings from being shaded. `draw` has to follow. */
  mask(pass: GPURenderPassEncoder): void {
    if (this.seen === 0 || wire.towns) return;
    pass.setPipeline(this.masks);
    pass.setBindGroup(1, this.group);
    pass.draw(MASK_VERTICES, this.seen);
  }

  /** In the multisampled pass, whose group 0 is the frame. */
  draw(pass: GPURenderPassEncoder): void {
    if (this.seen === 0) return;
    const lined = wire.towns;
    pass.setPipeline(lined ? (this.lines ??= this.makeWire()) : this.pipeline);
    if (lined) pass.setIndexBuffer(sequenceLines(this.device, VERTICES), "uint32");
    pass.setBindGroup(1, this.group);
    pass.setBindGroup(2, this.lighting.bindGroup);
    drawTriangles(pass, lined, VERTICES, this.seen);
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    if (this.count === 0) return;
    // Clip x and y span the map; a building stands off its block's middle.
    const m = cascade.viewProj, more = 1 + AROUND / cascade.radius;
    const { first, count } = this.choose((x, y, z) =>
      Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) < more && Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) < more, cascade.radius < COARSE);
    if (count === 0) return;
    pass.setPipeline(this.caster);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setBindGroup(1, this.group);
    pass.draw(VERTICES, count, 0, first);
  }
}
