/**
 * Draws every other body as a lit ball in the sky, at its true place and size. The
 * body the camera is at fades into its ball on the way to where another takes over,
 * so that nothing changes there.
 * Each has a small cube map of its own colours, made once on the GPU.
 */
import { AU, HDR_FORMAT, SUN, type Vec3 } from "../contracts.ts";
import { bareCode, tileBytes } from "../planet/bare.ts";
import { landOf } from "../planet/lands.ts";
import { frameTile, terrainCode } from "../planet/producer.ts";
import { bodyWgsl, type Body } from "./body.ts";
import { shadowRadius } from "./eclipse.ts";
import type { Neighbour, Neighbours } from "./neighbours.ts";
import mipShader from "./balls-mip.wgsl" with { type: "text" };
import bareShader from "./balls-bare.wgsl" with { type: "text" };
import planetShader from "./balls-planet.wgsl" with { type: "text" };
import { dot, length } from "../nav/math.ts";
import { smoothstep } from "../planet/biomes.ts";

/** Texels a side of a face: 4.7 MB with mips, twice that for bare land in colour. */
const SIDE = 384;
const LEVELS = Math.floor(Math.log2(SIDE)) + 1;
/** Bytes of `balls_Ball`. */
const BALL_BYTES = 128;
/** What an eye adapted to it sees in the middle of an air's shadow, as a share of the sunlit ball: far more than is there. */
const COPPER = [0.5, 0.11, 0.035] as const;
/** Colour of the air at the rim of a world with clouds. */
const BLUE = [0.22, 0.42, 1] as const;
/** Shares of the way to where another world takes over, between which a world fades into its ball. */
const FADE = [0.35, 0.8] as const;
/** Light on a moon's night side under a full planet, as a share of sunlight: far more than true, so that it shows. */
const EARTHSHINE = 0.018;

/** Middle, right and down of each face of a cube map, as the GPU samples it. */
const FACES: readonly (readonly [Vec3, Vec3, Vec3])[] = [
  [[1, 0, 0], [0, 0, -1], [0, -1, 0]],
  [[-1, 0, 0], [0, 0, 1], [0, -1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
  [[0, 0, 1], [1, 0, 0], [0, -1, 0]],
  [[0, 0, -1], [-1, 0, 0], [0, -1, 0]],
];

interface Ball {
  readonly uniform: GPUBuffer;
  readonly data: Float32Array<ArrayBuffer>;
  /** Null until its map is made. */
  group: GPUBindGroup | null;
}

export class Balls {
  private readonly balls = new Map<Neighbour, Ball>();
  private readonly pipelines: { clear: GPURenderPipeline; clouded: GPURenderPipeline };
  private readonly order: Neighbour[];
  /** Every ball can be drawn. */
  readonly made: Promise<unknown>;

  /** `here` is the body the camera is at. */
  constructor(private readonly device: GPUDevice, composing: { readonly module: GPUShaderModule; readonly layouts: readonly GPUBindGroupLayout[] }, private readonly neighbours: Neighbours, private readonly here: Body) {
    const visibility = GPUShaderStage.FRAGMENT;
    const layout = device.createBindGroupLayout({
      label: "balls",
      entries: [
        { binding: 0, visibility: visibility | GPUShaderStage.VERTEX, buffer: {} },
        { binding: 1, visibility, texture: { viewDimension: "cube" } },
        { binding: 2, visibility, sampler: {} },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [...composing.layouts, layout] });
    const { module } = composing;
    const pipeline = (clouds: number): GPURenderPipeline => device.createRenderPipeline({
      label: "balls",
      layout: pipelineLayout,
      vertex: { module, entryPoint: "balls_vs" },
      fragment: { module, entryPoint: "balls_fs", constants: { sky_CLOUDS: clouds }, targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-strip" },
    });
    this.pipelines = { clear: pipeline(0), clouded: pipeline(1) };
    this.order = [neighbours.own, ...neighbours.all];
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
    this.made = Promise.all(this.order.map(async (neighbour) => {
      const uniform = device.createBuffer({ label: "ball", size: BALL_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const ball: Ball = { uniform, data: new Float32Array(BALL_BYTES / 4), group: null };
      this.balls.set(neighbour, ball);
      const { body } = neighbour.placed;
      const map = await (body.sea ? this.planetMap(body) : this.bareMap(body));
      ball.group = device.createBindGroup({
        layout,
        entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: map.createView({ dimension: "cube" }) }, { binding: 2, resource: sampler }],
      });
    }));
  }

  /** Into the sky's composite pass, after the sky; `cloudy` as the sky was drawn. */
  draw(pass: GPURenderPassEncoder, cloudy: boolean): void {
    const { own, parent: ownParent, handover } = this.neighbours;
    const faded = smoothstep(...FADE, own.distance / handover);
    pass.setPipeline(cloudy ? this.pipelines.clouded : this.pipelines.clear);
    this.order.sort((a, b) => b.distance - a.distance);
    for (const neighbour of this.order) {
      const { uniform, data, group } = this.balls.get(neighbour)!;
      if (!group || (neighbour === own && faded === 0)) continue;
      const { placed: { body, parent }, offset, distance, centre, toStar, sunlight, rotation } = neighbour;
      // Whose light and shadow it is in.
      const beside = neighbour === own ? ownParent?.placed.body : this.here;
      data.set([offset[0] / distance, offset[1] / distance, offset[2] / distance, body.radius / distance]);
      data.set([toStar[0], toStar[1], toStar[2], distance], 4);
      data.set([-rotation[0], -rotation[1], -rotation[2], rotation[3]], 8);
      // A full planet stands over a moon's night when the moon is on the sun's side of it.
      const shine = beside && parent === beside.name ? EARTHSHINE * 0.5 * (1 + dot(toStar, centre) / length(centre)) : 0;
      data.set([body.sea ? 0 : body.arid ? 2 : body.axes ? 3 : 1, shine, body.radius, (body.axes ? body.maxHeight : 0.06 * body.airHeight) / body.radius], 12);
      data.set([-centre[0], -centre[1], -centre[2], beside ? shadowRadius(beside) : 0], 16);
      data.set(beside && beside.airHeight > 0 ? COPPER : [0, 0, 0], 20);
      // The star is all but equally far from every body of a planet's family.
      data[23] = Math.asin(SUN.radius / AU);
      data.set(body.arid?.haze ?? BLUE, 24);
      data[27] = neighbour === own ? faded : 0;
      if (body.axes) data.set(body.axes.map((axis) => axis / body.radius), 28);
      data[31] = sunlight;
      this.device.queue.writeBuffer(uniform, 0, data);
      pass.setBindGroup(3, group);
      pass.draw(4);
    }
  }

  private async bareMap(body: Body): Promise<GPUTexture> {
    const device = this.device;
    const land = landOf(body), bytes = tileBytes(land);
    const coloured = body.arid || body.moonlet;
    const vectors = (i: 1 | 2): string => `array<vec3f, 6>(${FACES.map((face) => `vec3f(${face[i].join(".0, ")}.0)`).join(", ")})`;
    const module = device.createShaderModule({
      label: "ball bare map",
      code: `const balls_S = ${vectors(1)};\nconst balls_T = ${vectors(2)};\nconst balls_SIDE = ${SIDE}.0;\nconst balls_GREY = ${!coloured};\n${bodyWgsl(body)}${bareCode(land)}\n${bareShader}`,
    });
    const format: GPUTextureFormat = coloured ? "rgba16float" : "rg16float";
    const pipeline = await device.createRenderPipelineAsync({
      label: "ball bare map",
      layout: "auto",
      vertex: { module, entryPoint: "balls_faceVertex" },
      fragment: { module, entryPoint: "balls_bare", targets: [{ format }] },
    });
    const map = this.cube(body, format, GPUTextureUsage.RENDER_ATTACHMENT);
    const tile = new ArrayBuffer(bytes);
    const encoder = device.createCommandEncoder();
    const buffers = FACES.map(([middle], face) => {
      const buffer = device.createBuffer({ label: "ball bare face", size: bytes, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      land.writeTile(middle, tile);
      device.queue.writeBuffer(buffer, 0, tile);
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: layerView(map, face, 0), loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }] }));
      pass.draw(3, 1, 0, face);
      pass.end();
      return buffer;
    });
    this.mips(encoder, map);
    device.queue.submit([encoder.finish()]);
    for (const buffer of buffers) buffer.destroy();
    return map;
  }

  private async planetMap(body: Body): Promise<GPUTexture> {
    const device = this.device;
    const module = device.createShaderModule({ label: "ball planet map", code: `${terrainCode(body)}\n${planetShader}` });
    const pipeline = await device.createComputePipelineAsync({ label: "ball planet map", layout: "auto", compute: { module, entryPoint: "balls_planet" } });
    const map = this.cube(body, "rgba8unorm", GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT);
    const out = map.createView({ dimension: "2d-array", mipLevelCount: 1 });
    const encoder = device.createCommandEncoder();
    const buffers = FACES.map(([middle, right, down], face) => {
      const data = frameTile(body, middle, right, down, (2 * body.radius) / SIDE);
      new Uint32Array(data)[17] = face;
      const buffer = device.createBuffer({ label: "ball planet face", size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buffer, 0, data);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer } }, { binding: 20, resource: out }],
      }));
      pass.dispatchWorkgroups(SIDE / 8, SIDE / 8);
      pass.end();
      return buffer;
    });
    this.mips(encoder, map);
    device.queue.submit([encoder.finish()]);
    for (const buffer of buffers) buffer.destroy();
    return map;
  }

  private cube(body: Body, format: GPUTextureFormat, usage: GPUTextureUsageFlags): GPUTexture {
    return this.device.createTexture({
      label: `ball map ${body.name}`, size: [SIDE, SIDE, 6], format, mipLevelCount: LEVELS, usage: usage | GPUTextureUsage.TEXTURE_BINDING,
    });
  }

  private mips(encoder: GPUCommandEncoder, map: GPUTexture): void {
    const device = this.device;
    const module = device.createShaderModule({ label: "ball mips", code: mipShader });
    const pipeline = device.createRenderPipeline({
      label: "ball mips",
      layout: "auto",
      vertex: { module, entryPoint: "balls_mipVertex" },
      fragment: { module, entryPoint: "balls_mip", targets: [{ format: map.format }] },
    });
    for (let level = 1; level < LEVELS; level++) {
      for (let face = 0; face < 6; face++) {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: layerView(map, face, level), loadOp: "clear", storeOp: "store" }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: layerView(map, face, level - 1) }],
        }));
        pass.draw(3);
        pass.end();
      }
    }
  }
}

function layerView(map: GPUTexture, face: number, level: number): GPUTextureView {
  return map.createView({ dimension: "2d", baseArrayLayer: face, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1 });
}
