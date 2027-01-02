/** What stands in place of the sky while the atmosphere is switched off: one colour behind the scene and its clouds. */
import { HDR_FORMAT } from "../contracts.ts";
import source from "./plain.wgsl" with { type: "text" };

/** The colour behind it all, as it is to look: linear, before tone mapping. */
const BACKGROUND = [0.1, 0.13, 0.17] as const;

export class PlainSky {
  private readonly pipeline: GPURenderPipeline;
  private readonly uniform: GPUBuffer;
  private readonly data = new Float32Array(4);
  private readonly sampler: GPUSampler;
  /** In place of clouds where there are none: nothing added, all let through. */
  private readonly clear: GPUTextureView;
  private scene: GPUTextureView | null = null;
  private clouds: GPUTextureView | null = null;
  private group: GPUBindGroup | null = null;

  constructor(private readonly device: GPUDevice) {
    const module = device.createShaderModule({ label: "plain sky", code: source });
    this.pipeline = device.createRenderPipeline({
      label: "plain sky",
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
    });
    this.uniform = device.createBuffer({ label: "plain sky", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const clear = device.createTexture({ label: "plain sky no clouds", size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: clear }, new Uint8Array([0, 0, 0, 255]), {}, [1, 1]);
    this.clear = clear.createView();
  }

  /** Draws over all of `pass`. `exposure` is what the image is multiplied by later, which the background does not follow. */
  draw(pass: GPURenderPassEncoder, scene: GPUTextureView, clouds: GPUTextureView | undefined, exposure: number): void {
    const cloud = clouds ?? this.clear;
    if (scene !== this.scene || cloud !== this.clouds) {
      this.scene = scene;
      this.clouds = cloud;
      this.group = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: scene },
          { binding: 1, resource: cloud },
          { binding: 2, resource: this.sampler },
          { binding: 3, resource: { buffer: this.uniform } },
        ],
      });
    }
    const value = BACKGROUND[0] / exposure;
    if (this.data[0] !== Math.fround(value)) {
      for (let i = 0; i < 3; i++) this.data[i] = BACKGROUND[i] / exposure;
      this.device.queue.writeBuffer(this.uniform, 0, this.data);
    }
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group!);
    pass.draw(3);
  }
}
