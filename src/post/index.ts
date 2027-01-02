/** What happens to the image between drawing the scene and the canvas, in stages that can be turned off. */
import { HDR_FORMAT, type FrameTargets, type ViewState } from "../contracts.ts";
import type { PostPasses } from "./passes.ts";
import tonemapSrc from "./tonemap.wgsl" with { type: "text" };

export { Bloom } from "./bloom.ts";
export { Fxaa } from "./fxaa.ts";
export { MotionBlur } from "./motion.ts";
export { PostPasses } from "./passes.ts";
export { Ssao } from "./ssao.ts";

/**
 * `scene`: linear light of the solid scene and water, before air and clouds, as for ambient occlusion.
 * `hdr`: linear light of the finished scene, as for motion blur and bloom.
 * `display`: encoded colour, after tone mapping.
 */
export type PostPoint = "scene" | "hdr" | "display";

export interface PostFrame extends Omit<FrameTargets, "hdr"> {
  readonly view: ViewState;
  /** Milliseconds since the last frame. */
  readonly elapsed: number;
  /** Counts the camera's jumps: across one, the last frame's view tells of no motion. */
  readonly jumps: number;
}

export interface PostStage {
  /** As the debug HUD shows it. */
  readonly name: string;
  readonly at: PostPoint;
  /** Draws onto the image, without reading it in the same pass; `target` is then `source`. Not for `display`. */
  readonly inPlace: boolean;
  /** While off, it records nothing. */
  readonly enabled: boolean;
  /** `timestampWrites` belong to its last pass. */
  encode(frame: PostFrame, source: GPUTextureView, target: GPUTextureView, timestampWrites?: GPURenderPassTimestampWrites): void;
}

/** Two images of the scene's size that stages take turns to write; made when first needed. */
class Spares {
  private textures: GPUTexture[] = [];
  private views: GPUTextureView[] = [];

  constructor(private readonly device: GPUDevice, private readonly label: string, private readonly format: GPUTextureFormat) {}

  /** One that is not `source`. */
  other(source: GPUTextureView | null, width: number, height: number): GPUTextureView {
    if (this.textures[0] && (this.textures[0].width !== width || this.textures[0].height !== height)) {
      for (const texture of this.textures) texture.destroy();
      this.textures = [];
      this.views = [];
    }
    const at = source !== null && this.views[0] === source ? 1 : 0;
    if (!this.views[at]) {
      const texture = this.device.createTexture({
        label: this.label, size: [width, height], format: this.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.textures[at] = texture;
      this.views[at] = texture.createView();
    }
    return this.views[at];
  }
}

export class PostPipeline {
  private readonly spares: Record<PostPoint, Spares>;
  private readonly tonemap: GPURenderPipeline;

  /** Stages of the same point run in the order given. `format` is the canvas's, which `display` stages write. */
  constructor(private readonly passes: PostPasses, format: GPUTextureFormat, private readonly stages: readonly PostStage[],
    /** Called with the name of each pass or stage before it is recorded. */
    private readonly mark: (name: string) => void) {
    const { device } = passes;
    this.spares = {
      scene: new Spares(device, "post scene", HDR_FORMAT),
      hdr: new Spares(device, "post hdr", HDR_FORMAT),
      display: new Spares(device, "post display", format),
    };
    this.tonemap = passes.module("tone map", tonemapSrc)("post_tonemap", format);
  }

  /** Runs the stages of a point, and returns the image that holds the result. */
  apply(point: "scene" | "hdr", frame: PostFrame, color: GPUTextureView): GPUTextureView {
    return this.active(point).reduce((source, stage) => {
      const target = stage.inPlace ? source : this.spares[point].other(source, frame.width, frame.height);
      this.mark(stage.name);
      stage.encode(frame, source, target);
      return target;
    }, color);
  }

  /** From the sky's finished image to the canvas. `night` is how far the eye sees by night, 0 to 1. The last pass takes `timestampWrites`, so the GPU timer covers all. */
  present(frame: PostFrame, color: GPUTextureView, exposure: number, night: number, output: GPUTextureView,
    canvas: { readonly width: number; readonly height: number }, timestampWrites?: GPURenderPassTimestampWrites): void {
    this.passes.data[0] = exposure;
    this.passes.data[3] = night;
    let source = this.apply("hdr", frame, color);
    const stages = this.active("display");
    // A scene larger than the canvas is scaled down by the tone mapping.
    const width = Math.min(frame.width, canvas.width), height = Math.min(frame.height, canvas.height);
    let target = stages.length === 0 ? output : this.spares.display.other(null, width, height);
    this.mark("tone map");
    this.passes.draw(frame.encoder, this.tonemap, source, target, "clear", stages.length === 0 ? timestampWrites : undefined);
    stages.forEach((stage, i) => {
      const last = i === stages.length - 1;
      source = target;
      target = last ? output : this.spares.display.other(source, width, height);
      this.mark(stage.name);
      stage.encode(frame, source, target, last ? timestampWrites : undefined);
    });
    this.passes.upload();
  }

  private active(point: PostPoint): PostStage[] {
    return this.stages.filter((stage) => stage.at === point && stage.enabled);
  }
}
