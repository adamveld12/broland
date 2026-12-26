/** Lets a simulator draw its own things into the scene: `window.broland.scene`. */
import { DEPTH_FORMAT, HDR_FORMAT, type Lighting, type ViewState } from "./contracts.ts";
import frameShader from "./frame.wgsl" with { type: "text" };

/** Records draws in the main render pass. Group 0 holds the frame uniform. */
export type Draw = (pass: GPURenderPassEncoder, view: ViewState) => void;

export class Scene {
  /** `struct Frame` and its binding, group 0: prepend `frame.wgsl` to your shader. */
  readonly frame: { readonly layout: GPUBindGroupLayout; readonly wgsl: string };
  readonly colorFormat = HDR_FORMAT;
  /** Reversed depth: compare "greater". */
  readonly depthFormat = DEPTH_FORMAT;
  private readonly draws = new Set<Draw>();

  constructor(
    readonly device: GPUDevice,
    private readonly uniforms: { readonly layout: GPUBindGroupLayout; readonly bindGroup: GPUBindGroup },
    /** Sky's light; its bind group is group 2 and its WGSL follows the frame's. */
    readonly lighting: Lighting,
  ) {
    this.frame = { layout: uniforms.layout, wgsl: frameShader };
  }

  /** Calls `draw` every frame until the returned function is called. */
  add(draw: Draw): () => void {
    this.draws.add(draw);
    return () => void this.draws.delete(draw);
  }

  /** Call in the scene pass after everything of the engine's own. */
  draw(pass: GPURenderPassEncoder, view: ViewState): void {
    for (const draw of this.draws) {
      try {
        pass.setBindGroup(0, this.uniforms.bindGroup);
        draw(pass, view);
      } catch (error) {
        this.draws.delete(draw);
        console.error(error);
      }
    }
  }
}
