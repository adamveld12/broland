/**
 * Every city of the planet from orbit down to where the ground shows it: a grey
 * patch by day and lights by night. The cities come from a file, see census.ts;
 * without it the far ones are left out.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, type Lighting, type Vec3, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import terrainShader from "../planet/terrain.wgsl" with { type: "text" };
import { decode, sideOf, type Lit } from "./census.ts";
import { layoutWgsl } from "./layout.ts";
import source from "./afar.wgsl" with { type: "text" };
import type { CitySites } from "./sites.ts";
import { packReach, SECTORS, STEPS } from "./suburbs.ts";

/** Metres from the camera between which these come up even where the ground knows a city: its tiles get too coarse there. */
export const HANDOVER = [75_000, 105_000] as const;
/** Seconds that the tiles have to take up a city, and that its light then takes to go. */
const TAKEN = 1.5;
const GONE = 2.5;
/** Cities drawn or left out together. */
const GROUP = 256;
const WORDS = 16;

interface Group {
  /** Unit direction of its middle, and the angle to its farthest city, radians. */
  readonly dir: Vec3;
  readonly reach: number;
}

export class FarCities {
  private groups: Group[] = [];
  private count = 0;
  /** Unit direction of each. */
  private dirs = new Float32Array(0);
  private group: GPUBindGroup | null = null;
  private buffer: GPUBuffer | null = null;
  private land: GPUBuffer | null = null;
  private readonly layout: GPUBindGroupLayout;
  /** Towards the sun: `Frame` has the moon at night. */
  private readonly sun: GPUBuffer;
  private readonly pipeline: GPURenderPipeline;
  /** First city and count of each draw. */
  private readonly runs: [number, number][] = [];
  private gone = false;
  /** First city and count of each basin, until the ground has taken it over. */
  private readonly byBasin = new Map<number, [number, number]>();
  /** Those it is taking over, and when it began, ms. */
  private readonly going = new Map<number, number>();
  private version = -1;

  constructor(private readonly device: GPUDevice, private readonly body: Body, frameLayout: GPUBindGroupLayout, private readonly lighting: Lighting, private readonly sites: CitySites, file: string) {
    this.layout = device.createBindGroupLayout({
      label: "far cities",
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
      ],
    });
    this.sun = device.createBuffer({ label: "far cities", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const shader = source.replace("${RADIUS}", body.radius.toFixed(1)).replace("${NEAR}", HANDOVER.map((d) => d.toFixed(1)).join(", "));
    const random = terrainShader.match(/^fn hash\([\s\S]*?^}/m)![0];
    const module = device.createShaderModule({ label: "far cities", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${layoutWgsl()}\n${random}\n${shader}` });
    const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    this.pipeline = device.createRenderPipeline({
      label: "far cities",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.layout, lighting.layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT, blend: { color: over, alpha: { srcFactor: "zero", dstFactor: "one" } } }] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "greater" },
    });
    void this.load(file);
  }

  destroy(): void {
    this.gone = true;
    this.sun.destroy();
    this.buffer?.destroy();
    this.land?.destroy();
  }

  private async load(file: string): Promise<void> {
    try {
      const answer = await fetch(new URL(file, import.meta.url));
      if (!answer.ok) throw new Error(`${answer.status}`);
      const reading = decode(await answer.arrayBuffer(), this.body.seed, this.body.radius);
      for (;;) {
        const { done, value } = reading.next();
        if (this.gone) return;
        if (done) return this.show(value);
        await new Promise((next) => setTimeout(next));
      }
    } catch (error) {
      console.warn(`Far cities do not show: ${file} could not be read. ${error instanceof Error ? error.message : error}`);
    }
  }

  private show(cities: readonly Lit[]): void {
    const { device } = this;
    this.count = cities.length;
    this.dirs = Float32Array.from(cities.flatMap(({ dir }) => dir));
    const data = new ArrayBuffer(Math.max(1, cities.length) * WORDS * 4), floats = new Float32Array(data), words = new Uint32Array(data);
    // The first word is for all cities with nothing but land around them.
    const bits = [0];
    cities.forEach((city, i) => {
      const { dir, height, radius, x, seed, land, basin, reach } = city;
      const at = i * WORDS;
      floats.set(dir, at);
      floats[at + 3] = radius;
      floats.set(x, at + 4);
      words[at + 7] = seed;
      floats[at + 8] = height;
      // Of a circle as large as the city with its suburbs, about.
      floats[at + 10] = radius * Math.sqrt(0.55 + (0.45 * reach.reduce((sum, r) => sum + r * r, 0)) / (SECTORS * STEPS * STEPS));
      words[at + 11] = land ? bits.length * 32 + sideOf(radius) : 0;
      if (land) bits.push(...land);
      packReach(reach, words, at + 12);
      const run = this.byBasin.get(basin);
      if (run) run[1]++;
      else this.byBasin.set(basin, [i, 1]);
    });
    for (let first = 0; first < cities.length; first += GROUP) {
      const some = cities.slice(first, first + GROUP);
      const sum = [0, 1, 2].map((k) => some.reduce((t, { dir }) => t + dir[k], 0)), l = Math.hypot(...sum) || 1;
      const dir: Vec3 = [sum[0] / l, sum[1] / l, sum[2] / l];
      const least = some.reduce((t, { dir: d }) => Math.min(t, d[0] * dir[0] + d[1] * dir[1] + d[2] * dir[2]), 1);
      this.groups.push({ dir, reach: Math.acos(Math.max(-1, Math.min(1, least))) });
    }
    this.buffer = device.createBuffer({ label: "far cities", size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.buffer, 0, data);
    this.land = device.createBuffer({ label: "far cities' land", size: 4 * bits.length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.land, 0, Uint32Array.from(bits));
    this.group = device.createBindGroup({ layout: this.layout, entries: [{ binding: 0, resource: { buffer: this.buffer } }, { binding: 1, resource: { buffer: this.sun } }, { binding: 2, resource: { buffer: this.land } }] });
  }

  /** Takes away the cities that the ground shows by now. */
  private handOver(now: number): void {
    if (this.sites.version !== this.version) {
      this.version = this.sites.version;
      for (const basin of this.sites.basins()) if (this.byBasin.has(basin) && !this.going.has(basin)) this.going.set(basin, now);
    }
    for (const [basin, since] of this.going) {
      const near = Math.min(1, ((now - since) / 1000 - TAKEN) / GONE);
      if (near <= 0) continue;
      const [first, count] = this.byBasin.get(basin)!;
      for (let i = first; i < first + count; i++) this.device.queue.writeBuffer(this.buffer!, (i * WORDS + 9) * 4, Float32Array.of(near));
      if (near < 1) continue;
      this.going.delete(basin);
      this.byBasin.delete(basin);
    }
  }

  /** `struct City` of each, and the bits of their ground; null until they are read. */
  get buffers(): { readonly cities: GPUBuffer; readonly land: GPUBuffer } | null {
    return this.buffer && this.land && { cities: this.buffer, land: this.land };
  }

  /** First city and count of those within an angle of a unit direction, and of some farther ones; into `runs` if given. */
  within(up: Vec3, angle: number, runs: [number, number][] = []): [number, number][] {
    runs.length = 0;
    for (let g = 0; g < this.groups.length; g++) {
      const { dir, reach } = this.groups[g];
      const away = Math.acos(Math.max(-1, Math.min(1, dir[0] * up[0] + dir[1] * up[1] + dir[2] * up[2])));
      if (away - reach > angle) continue;
      const first = g * GROUP, count = Math.min(GROUP, this.count - first), last = runs[runs.length - 1];
      if (last && last[0] + last[1] === first) last[1] += count;
      else runs.push([first, count]);
    }
    return runs;
  }

  /** Whether there is a city within an angle of a unit direction. */
  anyWithin(up: Vec3, angle: number): boolean {
    const least = Math.cos(angle);
    return this.within(up, angle).some(([first, count]) => {
      for (let i = 3 * first; i < 3 * (first + count); i += 3) {
        if (this.dirs[i] * up[0] + this.dirs[i + 1] * up[1] + this.dirs[i + 2] * up[2] > least) return true;
      }
      return false;
    });
  }

  /** Finds the groups above the horizon. Call before `draw`. */
  update({ surfacePos: at, sunOffset: sun }: ViewState): void {
    const { runs } = this;
    runs.length = 0;
    if (!this.buffer) return;
    this.handOver(performance.now());
    const r = Math.hypot(at[0], at[1], at[2]), s = Math.hypot(sun[0], sun[1], sun[2]);
    // To the horizon, and on to what stands behind it: hills of a few kilometres.
    this.within([at[0] / r, at[1] / r, at[2] / r], Math.acos(Math.min(1, this.body.radius / r)) + 0.03, runs);
    if (runs.length > 0) this.device.queue.writeBuffer(this.sun, 0, new Float32Array([sun[0] / s, sun[1] / s, sun[2] / s, 0]));
  }

  /** After the ground, in the pass whose group 0 is the frame. */
  draw(pass: GPURenderPassEncoder): void {
    if (!this.group || this.runs.length === 0) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.group);
    pass.setBindGroup(2, this.lighting.bindGroup);
    for (const [first, count] of this.runs) pass.draw(6, count, 0, first);
  }
}
