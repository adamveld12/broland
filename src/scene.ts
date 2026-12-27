/** Lets a simulator draw its own things into the scene: `window.broland.scene`. */
import { bodyWgsl, type Body } from "./bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type Lighting, type ViewState } from "./contracts.ts";
import frameShader from "./frame.wgsl" with { type: "text" };

/** Records draws in a render pass of the engine's. Group 0 holds the frame uniform. */
export type Draw = (pass: GPURenderPassEncoder, view: ViewState) => void;

/** What else a thing added to the scene may draw. */
export interface Also {
  /**
   * For what the camera travels with, as a cockpit: the same meshes, depth only,
   * from a pipeline with no fragment stage. Motion blur leaves them sharp.
   */
  readonly ridesCamera?: Draw;
  /** What is seen through, drawn over the finished scene: test depth, do not write it. */
  readonly transparent?: Draw;
}

type Entry = Also & { readonly draw: Draw };

export class Scene {
  /** `struct Frame` and its binding, group 0: prepend `frame.wgsl` to your shader. */
  readonly frame: { readonly layout: GPUBindGroupLayout; readonly wgsl: string };
  readonly colorFormat = HDR_FORMAT;
  /** Reversed depth: compare "greater". */
  readonly depthFormat = DEPTH_FORMAT;
  /** `add`'s pass is multisampled: a pipeline needs `multisample: { count: sampleCount }`, and alpha 1 where it covers. */
  readonly sampleCount = SCENE_SAMPLES;
  /** Sky's light; its bind group is group 2 and its WGSL follows the frame's. Another object at each world. */
  lighting!: Lighting;
  private readonly entries = new Set<Entry>();

  /** It has no light until `enter`. */
  constructor(
    readonly device: GPUDevice,
    private readonly uniforms: { readonly layout: GPUBindGroupLayout; readonly bindGroup: GPUBindGroup },
  ) {
    this.frame = { layout: uniforms.layout, wgsl: frameShader };
  }

  /** For the engine, when it changes worlds. What was added stays. */
  enter(body: Body, lighting: Lighting): void {
    // A simulator builds its own modules, so the constants its light needs come with it.
    this.lighting = { ...lighting, wgsl: bodyWgsl(body) + lighting.wgsl };
  }

  /** Calls `draw`, and what is in `also`, every frame until the returned function is called. */
  add(draw: Draw, also: Also = {}): () => void {
    const entry: Entry = { ...also, draw };
    this.entries.add(entry);
    return () => void this.entries.delete(entry);
  }

  /** Whether anything is added, so that the multisampled pass is needed for it. */
  get occupied(): boolean {
    return this.entries.size > 0;
  }

  /** Call in the multisampled pass after everything of the engine's own. */
  draw(pass: GPURenderPassEncoder, view: ViewState): void {
    this.each("draw", pass, view);
  }

  /** Call in a depth-only pass of its own. */
  drawRiding(pass: GPURenderPassEncoder, view: ViewState): void {
    this.each("ridesCamera", pass, view);
  }

  /** Draws what is seen through onto the finished scene, in a pass of its own if there is any. */
  drawTransparent(encoder: GPUCommandEncoder, color: GPUTextureView, depth: GPUTextureView, view: ViewState): void {
    if (![...this.entries].some((entry) => entry.transparent)) return;
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: color, loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: { view: depth, depthReadOnly: true },
    });
    this.each("transparent", pass, view);
    pass.end();
  }

  private each(kind: keyof Entry, pass: GPURenderPassEncoder, view: ViewState): void {
    for (const entry of this.entries) {
      const draw = entry[kind];
      if (!draw) continue;
      try {
        pass.setBindGroup(0, this.uniforms.bindGroup);
        draw(pass, view);
      } catch (error) {
        this.entries.delete(entry);
        console.error(error);
      }
    }
  }
}
