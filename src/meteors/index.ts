/**
 * Meteors: grains that burn up 115 to 75 km above the ground, now and then
 * somewhere in the night sky. They run in real time, whatever the clock does.
 */
import type { Body } from "../bodies/body.ts";
import { HDR_FORMAT, type Vec3, type ViewState } from "../contracts.ts";
import { addScaled, cross, dot, normalize, scale } from "../nav/math.ts";

/** At once; the shader's array has as many. */
export const METEORS = 4;
const FLOATS = 8;
/** Mean seconds from one to the next within REACH of a camera near the ground, faint ones too: about twice the best hour of the Geminids. */
const EVERY = 12;
/** Metres along the ground. */
const REACH = 450_000;
/** Above this height, m, none are drawn. */
const CEILING = 3_000_000;
/** Altitudes where they light up and go out, m. */
const BEGIN = [108_000, 122_000] as const;
const END = [74_000, 94_000] as const;
/** m/s: from those that catch up with the planet to those it runs into. */
const SPEED = [18_000, 66_000] as const;
/** Seconds that the train is seen for, and that the light of the streak goes back. */
const TRAIN = 0.7;
const STREAK = 0.3;
/** Radiance of one of the commonest at 100 km. */
const LIGHT = 1.2;
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");

interface Meteor {
  /** From the planet's middle, m, and its unit direction. */
  readonly from: Vec3;
  readonly dir: Vec3;
  readonly length: number;
  readonly speed: number;
  readonly light: number;
  /** Seconds since it lit up. */
  age: number;
}

export class Meteors {
  private readonly meteors: Meteor[] = [];
  private readonly data = new Float32Array(METEORS * FLOATS);
  private readonly uniforms: GPUBuffer;
  private readonly group: GPUBindGroup;
  private readonly pipelines: { clear: GPURenderPipeline; clouded: GPURenderPipeline };
  private wait = EVERY / 3;
  private count = 0;

  constructor(private readonly device: GPUDevice, private readonly body: Body, composing: { readonly module: GPUShaderModule; readonly layouts: readonly GPUBindGroupLayout[] }) {
    this.uniforms = device.createBuffer({ label: "meteors", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const layout = device.createBindGroupLayout({ label: "meteors", entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
    this.group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.uniforms } }] });
    const { module } = composing;
    const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
    const pipeline = (clouds: number): GPURenderPipeline => device.createRenderPipeline({
      label: "meteors",
      layout: device.createPipelineLayout({ bindGroupLayouts: [...composing.layouts, layout] }),
      vertex: { module, entryPoint: "meteors_vs" },
      fragment: { module, entryPoint: "meteors_fs", constants: { sky_CLOUDS: clouds }, targets: [{ format: HDR_FORMAT, blend: { color: add, alpha: add } }] },
      primitive: { topology: "triangle-strip" },
    });
    this.pipelines = { clear: pipeline(0), clouded: pipeline(1) };
  }

  /** `step` is the real time since the last frame, s. */
  update({ surfacePos: at, sunOffset }: ViewState, step: number): void {
    const height = Math.hypot(...at) - this.body.radius, sun = normalize(sunOffset);
    for (const meteor of this.meteors) meteor.age += step;
    for (let i = this.meteors.length; i--; ) {
      const { age, length, speed } = this.meteors[i];
      if (age > length / speed + TRAIN) this.meteors.splice(i, 1);
    }
    this.count = 0;
    if (height > CEILING || REDUCED.matches) return;
    // From higher up more of the planet is in view, and more of them.
    const reach = Math.max(REACH, 0.7 * this.body.radius * Math.acos(Math.min(1, this.body.radius / (this.body.radius + height))));
    this.wait -= step * (reach / REACH);
    if (this.wait <= 0) {
      this.wait = -EVERY * Math.log(1 - Math.random());
      const meteor = this.light(normalize(at), reach);
      if (this.meteors.length < METEORS && dot(normalize(meteor.from), sun) < -0.12) this.meteors.push(meteor);
    }
    for (const { from, dir, length, speed, light, age } of this.meteors) {
      const lasts = length / speed, gone = Math.min(length, age * speed);
      const train = Math.min(1, Math.max(0, (age - lasts) / TRAIN));
      const back = Math.max(0, gone - Math.max(STREAK * speed, 0.5 * gone));
      const base = this.count++ * FLOATS;
      const head = addScaled(from, dir, gone), tail = addScaled(from, dir, back);
      for (let k = 0; k < 3; k++) {
        this.data[base + k] = tail[k] - at[k];
        this.data[base + 4 + k] = head[k] - at[k];
      }
      const away = Math.hypot(head[0] - at[0], head[1] - at[1], head[2] - at[2]);
      // Brightest two thirds of the way down.
      const x = gone / length, curve = Math.min(1, 0.15 + 1.3 * x) * Math.min(1, 0.3 + 4 * (1 - x));
      this.data[base + 3] = light * curve * (100_000 / away) ** 1.4 * (1 - train) ** 2;
      this.data[base + 7] = train > 0 ? 1 : 0;
    }
    if (this.count > 0) this.device.queue.writeBuffer(this.uniforms, 0, this.data);
  }

  draw(pass: GPURenderPassEncoder, cloudy: boolean): void {
    if (this.count === 0) return;
    pass.setPipeline(cloudy ? this.pipelines.clouded : this.pipelines.clear);
    pass.setBindGroup(3, this.group);
    pass.draw(4, this.count);
  }

  /** One that lights up at random within `reach` of the point below. */
  private light(up: Vec3, reach: number): Meteor {
    const random = (range: readonly [number, number]): number => range[0] + (range[1] - range[0]) * Math.random();
    const x = normalize(cross(Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], up)), y = cross(up, x);
    const level = (turn: number): Vec3 => addScaled(scale(x, Math.cos(turn)), y, Math.sin(turn));
    const angle = (reach * Math.sqrt(Math.random())) / this.body.radius;
    const over = addScaled(scale(up, Math.cos(angle)), level(2 * Math.PI * Math.random()), Math.sin(angle));
    const begin = random(BEGIN), drop = begin - random(END);
    // As many come at each height of the sky as its area seen from the side: few straight down, few level.
    const down = Math.max(0.2, Math.sqrt(Math.random()));
    const dir = normalize(addScaled(scale(over, -down), normalize(cross(level(2 * Math.PI * Math.random()), over)), Math.sqrt(1 - down * down)));
    return {
      from: scale(over, this.body.radius + begin), dir, length: drop / down, speed: random(SPEED), age: 0,
      // For each one, two and a half times as many that are a magnitude fainter.
      light: LIGHT * Math.min(20, (1 - Math.random()) ** -1),
    };
  }
}
