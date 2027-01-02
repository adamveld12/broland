/**
 * Auroras: curtains of light 95 to 400 km up, in an oval around each magnetic
 * pole that lies over the night side. They are drawn into two images of a third of
 * the scene's size, which src/sky lays behind the clouds or, from space, over the planet.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { HDR_FORMAT, type FrameTargets, type Vec3, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { addScaled, dot, normalize, scale } from "../nav/math.ts";
import { smoothstep } from "../planet/biomes.ts";
import source from "./aurora.wgsl" with { type: "text" };
import { auroraTable, BOTTOM, ENERGIES, HEIGHTS, TOP } from "./spectrum.ts";

/** Where the planet's magnetic axis comes out in the north: as on the Earth, some 10 degrees from the pole. */
const POLE = { lat: 80, lon: 150 } as const;
/** Radians by which the ovals' middles lie to the night side of the magnetic poles, and from there to the curtains, on a quiet night and in a storm. */
const NIGHTWARD = 0.07;
const RADIUS = [0.33, 0.38] as const;
/**
 * Radiance of a curtain that sheds one unit over its height, in a storm. The
 * Moon's light is 5000 times too strong here for the eye's sake (see
 * src/sky/light.ts), and an aurora keeps its place beside it: a moonlit land is
 * about as bright as the green line at 100 kilorayleigh, 0.01 here, and from the
 * side a curtain of this strength shows two to five times that.
 */
const BRIGHTNESS = 0.7;
/** Light on the ground under the oval in a storm, as `night` of the sky's uniforms. */
const GROUND = [0.02, 0.075, 0.025] as const;
/** Seconds between two storms, and how long each builds up and dies down. */
const STORM_EVERY = 9000;
const STORM_RISE = 400;
const STORM_FALL = 2600;
const QUIET = 0.22;
/** Turns of the oval a second, times their tiles, that folds, curls, rays and patches drift: 0.4 to 3 km/s. */
const DRIFT = [9 * 3e-5, -36 * 5e-5, 290 * 1.4e-4, 14 * 3e-5] as const;
/** Where each wraps around: whole tiles for all that the shader makes of it. */
const WRAP = [5, 1, 1, 100] as const;
const NOISE = 256;
/** Pixels of the scene to one of the images, each way: curtains are soft, and marching them is what costs. */
const FINENESS = 3;
/** Seen from farther than this many radii from the middle they are not drawn. */
const FARTHEST = 12;
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");

interface Targets {
  readonly width: number;
  readonly height: number;
  readonly textures: readonly GPUTexture[];
  readonly front: GPUTextureView;
  readonly behind: GPUTextureView;
}

/** 0 to 1: how strong the aurora is at a time of the clock, s. */
export function activityAt(time: number, seed: number): number {
  let most = QUIET;
  // Storms do not come like clockwork, and the last may still be dying down.
  for (let n = Math.floor(time / STORM_EVERY) - 1; n <= Math.floor(time / STORM_EVERY); n++) {
    const since = time - (n + 0.7 * random(seed, 2 * n)) * STORM_EVERY;
    if (since < 0) continue;
    const strength = 0.45 + 0.55 * random(seed, 2 * n + 1);
    most = Math.max(most, QUIET + (strength - QUIET) * Math.min(1, since / STORM_RISE) * Math.exp(-Math.max(0, since - STORM_RISE) / STORM_FALL));
  }
  return most;
}

function random(seed: number, n: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(n | 0, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}

export class Aurora {
  /** Light on the ground from those overhead. */
  readonly ambient: [number, number, number] = [0, 0, 0];
  /** Some may be in view this frame. */
  on = false;
  private readonly pole: Vec3;
  private readonly uniforms: GPUBuffer;
  private readonly data = new Float32Array(24);
  private readonly layout: GPUBindGroupLayout;
  private readonly pipeline: GPURenderPipeline;
  private readonly noise: GPURenderPipeline;
  private readonly noiseMap: GPUTexture;
  private readonly group: GPUBindGroup;
  private readonly none: GPUTextureView;
  private readonly drift = [0, 0, 0, 0];
  private targets: Targets | null = null;
  private noisy = false;

  constructor(private readonly device: GPUDevice, private readonly body: Body, frameLayout: GPUBindGroupLayout) {
    const lat = (POLE.lat * Math.PI) / 180, lon = (POLE.lon * Math.PI) / 180;
    this.pole = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
    this.uniforms = device.createBuffer({ label: "aurora", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const visibility = GPUShaderStage.FRAGMENT;
    this.layout = device.createBindGroupLayout({
      label: "aurora",
      entries: [
        { binding: 0, visibility, buffer: {} }, { binding: 1, visibility, sampler: {} }, { binding: 2, visibility, texture: {} },
        { binding: 3, visibility, texture: {} }, { binding: 4, visibility, sampler: {} },
      ],
    });
    const words: Record<string, string> = { BOTTOM: BOTTOM.toFixed(1), TOP: TOP.toFixed(1), ENERGIES: ENERGIES.toFixed(1), ENERGIES_1: (ENERGIES - 1).toFixed(1) };
    const module = device.createShaderModule({ label: "aurora", code: `${bodyWgsl(body)}${frameShader}\n${source.replace(/\$\{(\w+)\}/g, (_, name: string) => words[name])}` });
    const pipeline = (entryPoint: string, layouts: GPUBindGroupLayout[], targets: number): GPURenderPipeline => device.createRenderPipeline({
      label: entryPoint,
      layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
      vertex: { module, entryPoint: "aurora_vs" },
      fragment: { module, entryPoint, targets: Array.from({ length: targets }, () => ({ format: HDR_FORMAT })) },
    });
    this.pipeline = pipeline("aurora_fs", [frameLayout, this.layout], 2);
    this.noise = pipeline("aurora_makeNoise", [], 1);
    const texture = (label: string, size: [number, number], usage: number): GPUTexture =>
      device.createTexture({ label, size, format: HDR_FORMAT, usage: usage | GPUTextureUsage.TEXTURE_BINDING });
    this.noiseMap = texture("aurora noise", [NOISE, NOISE], GPUTextureUsage.RENDER_ATTACHMENT);
    const table = texture("aurora light", [HEIGHTS, ENERGIES], GPUTextureUsage.COPY_DST);
    device.queue.writeTexture({ texture: table }, halves(auroraTable()), { bytesPerRow: HEIGHTS * 8 }, [HEIGHTS, ENERGIES]);
    this.none = texture("no aurora", [1, 1], 0).createView();
    const filter = { magFilter: "linear", minFilter: "linear" } as const;
    this.group = device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: device.createSampler({ ...filter, addressModeU: "repeat", addressModeV: "repeat" }) },
        { binding: 2, resource: this.noiseMap.createView() },
        { binding: 3, resource: table.createView() },
        { binding: 4, resource: device.createSampler(filter) },
      ],
    });
  }

  /** What is in front of the planet as seen from space, and all else; the same views as long as nothing changes. */
  get front(): GPUTextureView {
    return this.on && this.targets ? this.targets.front : this.none;
  }
  get behind(): GPUTextureView {
    return this.on && this.targets ? this.targets.behind : this.none;
  }

  /** Middle of the oval around the pole that `dir` is nearer to, for the sun's unit direction. */
  private middle(sun: Vec3, south: boolean): Vec3 {
    const pole = south ? scale(this.pole, -1) : this.pole;
    const night = normalize(addScaled(scale(sun, -1), pole, dot(sun, pole)));
    return normalize(addScaled(scale(pole, Math.cos(NIGHTWARD)), night, Math.sin(NIGHTWARD)));
  }

  /** How far a place lies away from the pole of the curtains, radians, with the sun in the unit direction `sun`. */
  offset(dir: Vec3, sun: Vec3, activity: number): number {
    const centre = this.middle(sun, dot(dir, this.pole) < 0);
    return Math.acos(Math.max(-1, Math.min(1, dot(dir, centre)))) - radiusAt(activity);
  }

  /** `step` is the real time since the last frame, s; without `air` there is nothing to glow. */
  update(view: ViewState, step: number, air: boolean): void {
    const { surfacePos: at, sunOffset } = view;
    const R = this.body.radius, r = Math.hypot(at[0], at[1], at[2]);
    const up = normalize(at), sun = normalize(sunOffset);
    const activity = activityAt(view.time, this.body.seed);
    const off = this.offset(up, sun, activity);
    // To the horizon, and on to the tops of those behind it.
    const seen = Math.acos(Math.min(1, R / r)) + Math.acos(R / (R + TOP * 1000)) + 0.07;
    this.on = air && r < FARTHEST * R && Math.abs(off) < seen && !(r < R + 60_000 && dot(up, sun) > -0.02);
    const overhead = this.on && r < R + 90_000 ? Math.exp(-((off / 0.05) ** 2)) * (1 - smoothstep(-0.2, -0.06, dot(up, sun))) * activity ** 2 : 0;
    for (let i = 0; i < 3; i++) this.ambient[i] = GROUND[i] * overhead;
    if (!this.on) return;
    if (!REDUCED.matches) for (let i = 0; i < 4; i++) this.drift[i] = (((this.drift[i] + DRIFT[i] * step * (0.6 + 0.8 * activity)) % WRAP[i]) + WRAP[i]) % WRAP[i];
    const { data } = this;
    data.set(this.pole, 0);
    data[3] = activity;
    data.set(this.middle(sun, false), 4);
    data[7] = radiusAt(activity);
    data.set(this.middle(sun, true), 8);
    data.set(sun, 12);
    data[15] = BRIGHTNESS * (0.12 + 0.88 * activity);
    data.set(this.drift, 16);
  }

  render({ encoder, frameBindGroup, width, height }: FrameTargets, { fovY }: ViewState): void {
    if (!this.on) return;
    if (!this.noisy) {
      this.noisy = true;
      this.pass(encoder, [this.noiseMap.createView()], this.noise);
    }
    const own = this.resize(Math.ceil(width / FINENESS), Math.ceil(height / FINENESS));
    this.data[11] = fovY / own.height;
    this.data[20] = own.width;
    this.data[21] = own.height;
    this.device.queue.writeBuffer(this.uniforms, 0, this.data);
    this.pass(encoder, [own.front, own.behind], this.pipeline, frameBindGroup, this.group);
  }

  private pass(encoder: GPUCommandEncoder, views: GPUTextureView[], pipeline: GPURenderPipeline, ...groups: GPUBindGroup[]): void {
    const pass = encoder.beginRenderPass({ label: "aurora", colorAttachments: views.map((view) => ({ view, loadOp: "clear", storeOp: "store" })) });
    pass.setPipeline(pipeline);
    groups.forEach((group, i) => pass.setBindGroup(i, group));
    pass.draw(3);
    pass.end();
  }

  private resize(width: number, height: number): Targets {
    if (this.targets?.width === width && this.targets.height === height) return this.targets;
    for (const texture of this.targets?.textures ?? []) texture.destroy();
    const textures = ["aurora front", "aurora behind"].map((label) => this.device.createTexture({
      label, size: [width, height], format: HDR_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    }));
    return (this.targets = { width, height, textures, front: textures[0].createView(), behind: textures[1].createView() });
  }
}

const radiusAt = (activity: number): number => RADIUS[0] + (RADIUS[1] - RADIUS[0]) * activity;

/** As 16-bit floats, for positive numbers under 65504. */
function halves(values: Float32Array): Uint16Array<ArrayBuffer> {
  const bits = new Uint32Array(Float32Array.from(values).buffer);
  return Uint16Array.from(bits, (b) => {
    // A zero may have a sign.
    if (b >>> 31) return 0;
    const exponent = (b >>> 23) - 112;
    if (exponent <= 0) return exponent < -10 ? 0 : (((b & 0x7fffff) | 0x800000) >>> (14 - exponent));
    return (exponent << 10) | ((b >>> 13) & 0x3ff);
  });
}
