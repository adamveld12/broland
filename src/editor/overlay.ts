/** Draws the editor's lines and points over the finished image. */
import frameShader from "../frame.wgsl" with { type: "text" };
import source from "./overlay.wgsl" with { type: "text" };

export const enum Shape { Line, Disc, Square, Ring }

/** Two ends, radius, shape and colour. */
const STRIDE = 36;

export class Overlay {
  private readonly pipeline: GPURenderPipeline;
  private readonly screen: GPUBuffer;
  private readonly screenData = new Float32Array(4);
  private instances: GPUBuffer | null = null;
  private floats = new Float32Array(1024 * (STRIDE / 4));
  private words = new Uint32Array(this.floats.buffer);
  private count = 0;
  private depth: GPUTextureView | null = null;
  private group: GPUBindGroup | null = null;

  constructor(private readonly device: GPUDevice, format: GPUTextureFormat, frameLayout: GPUBindGroupLayout) {
    const module = device.createShaderModule({ label: "editor overlay", code: `${frameShader}\n${source}` });
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
      ],
    });
    this.pipeline = device.createRenderPipeline({
      label: "editor overlay",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
      vertex: {
        module,
        entryPoint: "vs",
        buffers: [{
          arrayStride: STRIDE,
          stepMode: "instance",
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x3" },
            { shaderLocation: 1, offset: 12, format: "float32x3" },
            { shaderLocation: 2, offset: 24, format: "float32" },
            { shaderLocation: 3, offset: 28, format: "uint32" },
            { shaderLocation: 4, offset: 32, format: "unorm8x4" },
          ],
        }],
      },
      fragment: {
        module,
        entryPoint: "fs",
        targets: [{
          format,
          blend: {
            color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
            alpha: { srcFactor: "zero", dstFactor: "one" },
          },
        }],
      },
    });
    this.screen = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  clear(): void {
    this.count = 0;
  }

  /** Ends are camera-relative, surface axes; `radius` is in CSS pixels; `color` is 0xAABBGGRR. */
  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, radius: number, shape: Shape, color: number): void {
    let at = this.count++ * (STRIDE / 4);
    if (at >= this.floats.length) {
      const floats = new Float32Array(this.floats.length * 2);
      floats.set(this.floats);
      this.floats = floats;
      this.words = new Uint32Array(floats.buffer);
    }
    const f = this.floats;
    f[at++] = ax; f[at++] = ay; f[at++] = az;
    f[at++] = bx; f[at++] = by; f[at++] = bz;
    f[at++] = radius;
    this.words[at++] = shape;
    this.words[at] = color;
  }

  draw(
    encoder: GPUCommandEncoder,
    output: GPUTextureView,
    depth: GPUTextureView,
    frameGroup: GPUBindGroup,
    width: number,
    height: number,
    scale: number,
  ): void {
    if (this.count === 0) return;
    const bytes = this.count * STRIDE;
    if (!this.instances || this.instances.size < bytes) {
      this.instances?.destroy();
      this.instances = this.device.createBuffer({ size: this.floats.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    }
    this.device.queue.writeBuffer(this.instances, 0, this.floats, 0, bytes / 4);
    this.screenData.set([width, height, scale]);
    this.device.queue.writeBuffer(this.screen, 0, this.screenData);
    if (depth !== this.depth) {
      this.depth = depth;
      this.group = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: depth }, { binding: 1, resource: { buffer: this.screen } }],
      });
    }
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: output, loadOp: "load", storeOp: "store" }] });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, frameGroup);
    pass.setBindGroup(1, this.group!);
    pass.setVertexBuffer(0, this.instances);
    pass.draw(6, this.count);
    pass.end();
  }
}
