/** Motion blur of the camera's movement; what moves by itself is not blurred. */
import { DEPTH_FORMAT, HDR_FORMAT, type Vec3, type ViewState } from "../contracts.ts";
import { NEAR, type FrameUniforms } from "../frame.ts";
import frameSrc from "../frame.wgsl" with { type: "text" };
import type { PostFrame, PostStage } from "./index.ts";
import motionSrc from "./motion.wgsl" with { type: "text" };

/** How long the shutter is open, milliseconds: the same smear at any frame rate. */
const SHUTTER_MS = 1000 / 120;
/** A mat4x4f, then a vec3f and an f32. */
const UNIFORM_FLOATS = 20;

export class MotionBlur implements PostStage {
  readonly name = "motion blur";
  readonly at = "hdr";
  readonly inPlace = false;

  private on = false;
  /** The last frame's camera; null when there is none to blur from. */
  private last: { position: Vec3; jumps: number } | null = null;
  private readonly data = new Float32Array(UNIFORM_FLOATS);
  private readonly uniforms: GPUBuffer;
  private readonly sampler: GPUSampler;
  private readonly layout: GPUBindGroupLayout;
  private readonly pipeline: GPURenderPipeline;
  /** Depth of what the camera travels with. */
  private riding: GPUTexture | null = null;
  private ridingView!: GPUTextureView;

  constructor(
    private readonly device: GPUDevice,
    private readonly frame: FrameUniforms,
    private readonly drawRiding: (pass: GPURenderPassEncoder, view: ViewState) => void,
  ) {
    this.uniforms = device.createBuffer({ label: "motion blur", size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const visibility = GPUShaderStage.FRAGMENT;
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility, buffer: {} }, { binding: 1, visibility, sampler: {} },
        { binding: 2, visibility, texture: {} }, { binding: 3, visibility, texture: { sampleType: "depth" } },
        { binding: 4, visibility, texture: { sampleType: "depth" } },
      ],
    });
    const module = device.createShaderModule({ label: "motion blur", code: `${frameSrc}\n${motionSrc}` });
    this.pipeline = device.createRenderPipeline({
      label: "motion_blur",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frame.layout, this.layout] }),
      vertex: { module, entryPoint: "motion_fullscreen" },
      fragment: { module, entryPoint: "motion_blur", constants: { motion_NEAR: NEAR }, targets: [{ format: HDR_FORMAT }] },
    });
  }

  get enabled(): boolean {
    return this.on;
  }

  set enabled(on: boolean) {
    this.on = on;
    if (!on) this.last = null;
  }

  encode({ encoder, frameBindGroup, depth, width, height, view, elapsed, jumps }: PostFrame, source: GPUTextureView, target: GPUTextureView): void {
    this.maskRiding(encoder, frameBindGroup, width, height, view);
    const { data, last } = this;
    const position: Vec3 = [...view.surfacePos];
    // Without a last frame to go by, the shutter stays shut.
    const known = last !== null && last.jumps === jumps && elapsed > 0;
    if (known) {
      for (let i = 0; i < 3; i++) data[16 + i] = position[i] - last.position[i];
      data[19] = Math.min(1, SHUTTER_MS / elapsed);
    } else {
      data[19] = 0;
    }
    this.device.queue.writeBuffer(this.uniforms, 0, data);
    // For the next frame.
    data.set(this.frame.viewProj);
    this.last = { position, jumps };

    // Made each frame: the source and the depth change with the size.
    const group = this.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } }, { binding: 1, resource: this.sampler },
        { binding: 2, resource: source }, { binding: 3, resource: depth }, { binding: 4, resource: this.ridingView },
      ],
    });
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target, loadOp: "clear", storeOp: "store" }] });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, group);
    pass.draw(3);
    pass.end();
  }

  /** At a change of world: the last frame's camera in the new axes, which the frame uniform must hold. */
  turn({ surfacePos }: ViewState): void {
    if (!this.last) return;
    this.data.set(this.frame.viewProj);
    this.last = { position: [...surfacePos], jumps: this.last.jumps };
  }

  private maskRiding(encoder: GPUCommandEncoder, frameBindGroup: GPUBindGroup, width: number, height: number, view: ViewState): void {
    if (this.riding?.width !== width || this.riding.height !== height) {
      this.riding?.destroy();
      this.riding = this.device.createTexture({
        label: "motion blur riding", size: [width, height], format: DEPTH_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.ridingView = this.riding.createView();
    }
    const pass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: this.ridingView, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
    });
    pass.setBindGroup(0, frameBindGroup);
    this.drawRiding(pass, view);
    pass.end();
  }
}
