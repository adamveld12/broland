/** Smooths jagged edges in the finished image. */
import fxaaSrc from "./fxaa.wgsl" with { type: "text" };
import type { PostFrame, PostStage } from "./index.ts";
import type { PostPasses } from "./passes.ts";

export class Fxaa implements PostStage {
  readonly name = "FXAA";
  readonly at = "display";
  readonly inPlace = false;
  enabled = true;
  private readonly pipeline: GPURenderPipeline;

  constructor(private readonly passes: PostPasses, format: GPUTextureFormat) {
    this.pipeline = passes.module("fxaa", fxaaSrc)("post_fxaa", format);
  }

  encode({ encoder }: PostFrame, source: GPUTextureView, target: GPUTextureView, timestampWrites?: GPURenderPassTimestampWrites): void {
    this.passes.draw(encoder, this.pipeline, source, target, "clear", timestampWrites);
  }
}
