/** Screen-space ambient occlusion: darkens creases and the foot of things, from the depth alone. */
import { HDR_FORMAT } from "../contracts.ts";
import { NEAR } from "../frame.ts";
import frameSrc from "../frame.wgsl" with { type: "text" };
import type { PostFrame, PostStage } from "./index.ts";
import ssaoSrc from "./ssao.wgsl" with { type: "text" };

const HALF_FORMAT: GPUTextureFormat = "rg16float";

export class Ssao implements PostStage {
  readonly name = "ambient occlusion";
  readonly at = "scene";
  readonly inPlace = true;
  enabled = true;

  private readonly occlusion: GPURenderPipeline;
  private readonly apply: GPURenderPipeline;
  private readonly occlusionLayout: GPUBindGroupLayout;
  private readonly applyLayout: GPUBindGroupLayout;
  private half: GPUTexture | null = null;
  private halfView!: GPUTextureView;
  private depth: GPUTextureView | null = null;
  private occlusionGroup!: GPUBindGroup;
  private applyGroup!: GPUBindGroup;

  constructor(private readonly device: GPUDevice, frameLayout: GPUBindGroupLayout) {
    const depthEntry: GPUBindGroupLayoutEntry = { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } };
    this.occlusionLayout = device.createBindGroupLayout({ entries: [depthEntry] });
    this.applyLayout = device.createBindGroupLayout({
      entries: [depthEntry, { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float" } }],
    });
    const module = device.createShaderModule({ label: "ssao", code: `${frameSrc}\n${ssaoSrc}` });
    const pipeline = (entryPoint: string, layout: GPUBindGroupLayout, target: GPUColorTargetState): GPURenderPipeline =>
      device.createRenderPipeline({
        label: entryPoint,
        layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
        vertex: { module, entryPoint: "ssao_fullscreen" },
        fragment: { module, entryPoint, constants: { ssao_NEAR: NEAR }, targets: [target] },
      });
    this.occlusion = pipeline("ssao_occlusion", this.occlusionLayout, { format: HALF_FORMAT });
    this.apply = pipeline("ssao_apply", this.applyLayout, {
      format: HDR_FORMAT,
      blend: { color: { srcFactor: "zero", dstFactor: "src" }, alpha: { srcFactor: "zero", dstFactor: "one" } },
    });
  }

  encode(frame: PostFrame, _source: GPUTextureView, target: GPUTextureView): void {
    this.resize(Math.ceil(frame.width / 2), Math.ceil(frame.height / 2), frame.depth);
    this.draw(frame, this.occlusion, this.occlusionGroup, this.halfView, "clear");
    this.draw(frame, this.apply, this.applyGroup, target, "load");
  }

  private draw({ encoder, frameBindGroup }: PostFrame, pipeline: GPURenderPipeline, group: GPUBindGroup, view: GPUTextureView, loadOp: GPULoadOp): void {
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp: "store" }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, group);
    pass.draw(3);
    pass.end();
  }

  private resize(width: number, height: number, depth: GPUTextureView): void {
    if (depth === this.depth && this.half?.width === width && this.half.height === height) return;
    this.half?.destroy();
    this.half = this.device.createTexture({
      label: "ssao", size: [width, height], format: HALF_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.halfView = this.half.createView();
    this.depth = depth;
    this.occlusionGroup = this.device.createBindGroup({ layout: this.occlusionLayout, entries: [{ binding: 0, resource: depth }] });
    this.applyGroup = this.device.createBindGroup({
      layout: this.applyLayout,
      entries: [{ binding: 0, resource: depth }, { binding: 1, resource: this.halfView }],
    });
  }
}
