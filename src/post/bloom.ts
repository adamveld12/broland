/** Light spread around what is bright, as a lens does, in linear light. */
import { HDR_FORMAT } from "../contracts.ts";
import bloomSrc from "./bloom.wgsl" with { type: "text" };
import type { PostFrame, PostStage } from "./index.ts";
import type { PostPasses } from "./passes.ts";

const LEVELS = 5;

export class Bloom implements PostStage {
  readonly name = "bloom";
  readonly at = "hdr";
  readonly inPlace = true;
  enabled = true;
  /** Share of the image that is bloom, 0 to 1. */
  strength = 0;

  private readonly down: GPURenderPipeline;
  private readonly up: GPURenderPipeline;
  private readonly mix: GPURenderPipeline;
  private texture: GPUTexture | null = null;
  private levels: GPUTextureView[] = [];

  constructor(private readonly passes: PostPasses) {
    const pipeline = passes.module("bloom", bloomSrc);
    const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
    this.down = pipeline("post_bloomDown", HDR_FORMAT);
    this.up = pipeline("post_bloomUp", HDR_FORMAT, { color: add, alpha: add });
    this.mix = pipeline("post_bloomMix", HDR_FORMAT, {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "zero", dstFactor: "one" },
    });
  }

  encode({ encoder, width, height }: PostFrame, source: GPUTextureView, target: GPUTextureView): void {
    this.resize(Math.ceil(width / 2), Math.ceil(height / 2));
    const { passes, levels } = this;
    passes.data[1] = this.strength;
    passes.data[2] = levels.length;
    levels.forEach((level, i) => passes.draw(encoder, this.down, i === 0 ? source : levels[i - 1], level));
    for (let i = levels.length - 2; i >= 0; i--) passes.draw(encoder, this.up, levels[i + 1], levels[i], "load");
    passes.draw(encoder, this.mix, levels[0], target, "load");
  }

  private resize(width: number, height: number): void {
    if (this.texture?.width === width && this.texture.height === height) return;
    this.texture?.destroy();
    const mipLevelCount = Math.min(LEVELS, Math.floor(Math.log2(Math.min(width, height))) + 1);
    const texture = this.passes.device.createTexture({
      label: "bloom", size: [width, height], format: HDR_FORMAT, mipLevelCount,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.texture = texture;
    this.levels = Array.from({ length: mipLevelCount }, (_, i) => texture.createView({ baseMipLevel: i, mipLevelCount: 1 }));
  }
}
