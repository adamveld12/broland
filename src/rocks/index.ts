/**
 * Boulders on bare ground: the stones of its smallest crater levels, which are
 * low mounds in the ground itself, drawn as solids around the camera. Each level
 * has its own cells, so what lies where depends on the land alone.
 */
import { bodyWgsl } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, type Lighting, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { addScaled, cross, normalize } from "../nav/math.ts";
import type { Land } from "../planet/bare.ts";
import type { Colour } from "../sky/air.ts";
import { Mirror, splitPosition } from "../upload.ts";
import source from "./rocks.wgsl" with { type: "text" };
import { makeShapes, SHAPES, VERTICES } from "./shapes.ts";
import { drawTriangles, sequenceLines, wire, wirePipeline } from "../wireframe.ts";

/** Cells to which the stones of a level are drawn. */
const REACH = 26;
const CAPACITY = 6144;
/** Words of `Rock` in rocks.wgsl. */
const WORDS = 16;
/** Stones placed a frame, each of which asks for the ground twice. */
const PLACED = 70;
/** Above this many metres over the ground none is seen. */
const CEILING = 900;
/** Shadow cascades that boulders are large enough for. */
const CASCADES = 2;

interface Level {
  readonly level: number;
  readonly size: number;
  readonly shift: Vec3;
  /** Slot of each stone here by its cell, -1 for a cell without one. */
  readonly slots: Map<string, number>;
  /** Where the camera was when its cells were last gone through. */
  readonly from: [number, number, number];
  /** Cells still to be looked at, nearest first. */
  waiting: (readonly [number, number, number])[];
}

export class Rocks implements ShadowCaster {
  private readonly levels: Level[];
  private readonly free = Array.from({ length: CAPACITY }, (_, i) => CAPACITY - 1 - i);
  /** One past the last slot in use. */
  private count = 0;
  private readonly data = new ArrayBuffer(CAPACITY * WORDS * 4);
  private readonly ints = new Int32Array(this.data);
  private readonly floats = new Float32Array(this.data);
  private readonly words = new Uint32Array(this.data);
  private readonly rocks: Mirror;
  private readonly cameraData = new ArrayBuffer(32);
  private readonly camera: Mirror;
  private readonly group: GPUBindGroup;
  private readonly pipeline: GPURenderPipeline;
  private readonly caster: GPURenderPipeline;
  private near = false;

  private readonly device: GPUDevice;
  private readonly makeWire: () => GPURenderPipeline;
  /** The wireframe's pipeline, once shown. */
  private lines: GPURenderPipeline | null = null;

  constructor(device: GPUDevice, private readonly land: Land, stone: Colour, frameLayout: GPUBindGroupLayout, private readonly lighting: Lighting, casterLayout: GPUBindGroupLayout) {
    this.levels = land.stony.map((level) => ({ ...level, slots: new Map(), from: [Infinity, 0, 0], waiting: [] }));
    const buffer = (label: string, size: number, usage: number): GPUBuffer => device.createBuffer({ label, size, usage: usage | GPUBufferUsage.COPY_DST });
    this.rocks = new Mirror(device, buffer("rocks", this.data.byteLength, GPUBufferUsage.STORAGE));
    this.camera = new Mirror(device, buffer("rocks camera", 32, GPUBufferUsage.UNIFORM));
    const shapes = makeShapes(land.body.seed);
    const corners = buffer("rock shapes", shapes.byteLength, GPUBufferUsage.STORAGE);
    device.queue.writeBuffer(corners, 0, shapes);
    const visibility = GPUShaderStage.VERTEX;
    const layout = device.createBindGroupLayout({
      label: "rocks",
      entries: [
        { binding: 0, visibility, buffer: { type: "read-only-storage" } }, { binding: 1, visibility, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility, buffer: {} },
      ],
    });
    this.group = device.createBindGroup({
      layout,
      entries: [this.rocks.buffer, corners, this.camera.buffer].map((each, binding) => ({ binding, resource: { buffer: each } })),
    });
    const code = source.replace("${VERTICES}", String(VERTICES)).replace("${STONE}", stone.join(", "));
    const split = code.indexOf("@group(0) @binding(0) var<uniform> cascade");
    const depth: GPUDepthStencilState = { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" };
    const module = device.createShaderModule({ label: "rocks", code: `${bodyWgsl(land.body)}${frameShader}\n${lighting.wgsl}\n${code.slice(0, split)}` });
    const describe: GPURenderPipelineDescriptor = {
      label: "rocks",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout, lighting.layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: depth,
    };
    this.pipeline = device.createRenderPipeline(describe);
    this.makeWire = () => wirePipeline(device, describe, "terrain");
    this.device = device;
    const shadow = device.createShaderModule({ label: "rock shadows", code: code.slice(0, code.indexOf("struct Varyings")) + code.slice(split) });
    this.caster = device.createRenderPipeline({
      label: "rock shadows",
      layout: device.createPipelineLayout({ bindGroupLayouts: [casterLayout, layout] }),
      vertex: { module: shadow, entryPoint: "vs_shadow" },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: depth,
    });
  }

  /** Every stone in reach is placed. */
  get settled(): boolean {
    return !this.near || this.levels.every(({ waiting }) => waiting.length === 0);
  }

  /** Call before the scene pass. */
  update({ surfacePos: at, altitudeGround }: ViewState): void {
    this.near = altitudeGround !== null && altitudeGround < CEILING;
    if (!this.near) return;
    // One level's cells a frame, the coarsest first.
    const due = this.levels.find(({ from, size }) => Math.hypot(at[0] - from[0], at[1] - from[1], at[2] - from[2]) > 2 * size);
    if (due) this.survey(due, at);
    let left = PLACED;
    for (const level of this.levels) {
      while (level.waiting.length > 0 && left > 0 && this.free.length > 0) left -= this.place(level, level.waiting.shift()!);
    }
    while (this.count > 0 && this.floats[(this.count - 1) * WORDS + 3] === 0) this.count--;
    this.rocks.write(this.words, this.count * WORDS);
    splitPosition(new Int32Array(this.cameraData), new Float32Array(this.cameraData), 0, at[0], at[1], at[2]);
    this.camera.write(new Uint32Array(this.cameraData));
  }

  /** Lets go of what is out of reach, and lists the cells about the ground that have not been looked at. */
  private survey(level: Level, camera: Vec3): void {
    const { size, shift, slots } = level;
    const radius = this.land.body.radius;
    level.from.splice(0, 3, ...camera);
    const reach = REACH * size, k = radius / Math.hypot(...camera);
    const foot: Vec3 = [camera[0] * k, camera[1] * k, camera[2] * k];
    const away = (x: number, y: number, z: number): number =>
      Math.hypot((x + 0.5 - shift[0]) * size - foot[0], (y + 0.5 - shift[1]) * size - foot[1], (z + 0.5 - shift[2]) * size - foot[2]);
    for (const [key, slot] of slots) {
      const [x, y, z] = key.split(",").map(Number);
      if (away(x, y, z) < 1.1 * reach) continue;
      if (slot >= 0) {
        this.floats[slot * WORDS + 3] = 0;
        this.free.push(slot);
      }
      slots.delete(key);
    }
    // Columns of cells along the axis nearest to the vertical, where they meet the sphere.
    const a = [0, 1, 2].reduce((most, i) => (Math.abs(foot[i]) > Math.abs(foot[most]) ? i : most)), b = (a + 1) % 3, c = (a + 2) % 3;
    const middle = foot.map((x, i) => Math.floor(x / size + shift[i]));
    const found: { readonly cell: readonly [number, number, number]; readonly away: number }[] = [];
    for (let i = -REACH; i <= REACH; i++) {
      for (let j = -REACH; j <= REACH; j++) {
        const cell: [number, number, number] = [0, 0, 0];
        cell[b] = middle[b] + i;
        cell[c] = middle[c] + j;
        const pb = (cell[b] + 0.5 - shift[b]) * size, pc = (cell[c] + 0.5 - shift[c]) * size;
        const height = Math.sign(foot[a]) * Math.sqrt(Math.max(radius * radius - pb * pb - pc * pc, 0));
        const first = Math.floor(height / size + shift[a]);
        for (let n = -2; n <= 2; n++) {
          cell[a] = first + n;
          const distance = away(cell[0], cell[1], cell[2]);
          if (distance < reach && !slots.has(cell.join())) found.push({ cell: [cell[0], cell[1], cell[2]], away: distance });
        }
      }
    }
    level.waiting = found.sort((p, q) => p.away - q.away).map(({ cell }) => cell);
  }

  /** Puts up the stone of a cell, if it has one; returns how much of the frame's share that took. */
  private place({ level, size, slots }: Level, [x, y, z]: readonly [number, number, number]): number {
    const key = `${x},${y},${z}`;
    slots.set(key, -1);
    const stone = this.land.stoneIn(level, x, y, z);
    if (!stone) return 0;
    const { dir, radius, roll } = stone;
    // The ground on both sides of it, without its mound.
    const sea = this.land.body.radius;
    const side = normalize(cross(dir, Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
    const beside = (far: number): Vec3 => normalize(addScaled(dir, side, (far * radius) / sea));
    const height = this.land.ground(beside(-1.5)).height;
    if (!this.land.bears(roll)) return 0.5;
    const { height: other, colour } = this.land.ground(beside(1.5));
    const slot = this.free.pop()!;
    slots.set(key, slot);
    this.count = Math.max(this.count, slot + 1);
    const at = slot * WORDS, out = sea + (height + other) / 2;
    splitPosition(this.ints, this.floats, at, dir[0] * out, dir[1] * out, dir[2] * out);
    this.floats[at + 3] = radius;
    this.floats[at + 7] = (roll & 0xffff) / 10_430;
    this.floats.set(colour, at + 8);
    this.floats[at + 11] = REACH * size;
    this.words[at + 12] = (roll >>> 11) % SHAPES;
    this.floats[at + 13] = 0.7 + (0.6 * ((roll >>> 4) & 255)) / 255;
    return 1;
  }

  /** With the ground, in the pass whose group 0 is the frame. */
  draw(pass: GPURenderPassEncoder): void {
    if (!this.near || this.count === 0) return;
    const lined = wire.terrain;
    pass.setPipeline(lined ? (this.lines ??= this.makeWire()) : this.pipeline);
    if (lined) pass.setIndexBuffer(sequenceLines(this.device, VERTICES), "uint32");
    pass.setBindGroup(1, this.group);
    pass.setBindGroup(2, this.lighting.bindGroup);
    drawTriangles(pass, lined, VERTICES, this.count);
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    if (!this.near || this.count === 0 || cascade.index >= CASCADES) return;
    pass.setPipeline(this.caster);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setBindGroup(1, this.group);
    pass.draw(VERTICES, this.count);
  }
}
