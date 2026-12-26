/** What stages that only read one image share: a layout, the uniforms of shared.wgsl and full-screen passes. */
import sharedSrc from "./shared.wgsl" with { type: "text" };

const UNIFORM_FLOATS = 4;

export class PostPasses {
  /** Written by the pipeline before the frame is submitted; see post_Uniforms. */
  readonly data = new Float32Array(UNIFORM_FLOATS);
  private readonly uniforms: GPUBuffer;
  private readonly sampler: GPUSampler;
  private readonly layout: GPUBindGroupLayout;
  private readonly pipelineLayout: GPUPipelineLayout;
  /** By the image they read, so they go when it does. */
  private readonly groups = new WeakMap<GPUTextureView, GPUBindGroup>();

  constructor(readonly device: GPUDevice) {
    this.uniforms = device.createBuffer({ label: "post uniforms", size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    this.layout = device.createBindGroupLayout({
      label: "post",
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
  }

  /** One pipeline for each entry point; shared.wgsl comes before `code`. */
  module(label: string, code: string): (entryPoint: string, format: GPUTextureFormat, blend?: GPUBlendState) => GPURenderPipeline {
    const module = this.device.createShaderModule({ label, code: `${sharedSrc}\n${code}` });
    return (entryPoint, format, blend) => this.device.createRenderPipeline({
      label: entryPoint,
      layout: this.pipelineLayout,
      vertex: { module, entryPoint: "post_fullscreen" },
      fragment: { module, entryPoint, targets: [{ format, blend }] },
    });
  }

  upload(): void {
    this.device.queue.writeBuffer(this.uniforms, 0, this.data);
  }

  draw(encoder: GPUCommandEncoder, pipeline: GPURenderPipeline, source: GPUTextureView, target: GPUTextureView, loadOp: GPULoadOp = "clear", timestampWrites?: GPURenderPassTimestampWrites): void {
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target, loadOp, storeOp: "store" }], timestampWrites });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.group(source));
    pass.draw(3);
    pass.end();
  }

  private group(source: GPUTextureView): GPUBindGroup {
    let group = this.groups.get(source);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.layout,
        entries: [{ binding: 0, resource: { buffer: this.uniforms } }, { binding: 1, resource: this.sampler }, { binding: 2, resource: source }],
      });
      this.groups.set(source, group);
    }
    return group;
  }
}
