import { DEPTH_FORMAT, FRAME_UNIFORM_SIZE, HDR_FORMAT, SCENE_SAMPLES, type Quat, type ViewState } from "./contracts.ts";
import type { MainLight } from "./sky/light.ts";
import resolveShader from "./resolve.wgsl" with { type: "text" };

/** Distance of the near plane, metres; a pixel's depth is this over its distance straight ahead. */
export const NEAR = 0.1;

/** Owns the Frame uniform (group 0, binding 0). */
export class FrameUniforms {
  readonly layout: GPUBindGroupLayout;
  readonly bindGroup: GPUBindGroup;
  private readonly buffer: GPUBuffer;
  private readonly data = new Float32Array(FRAME_UNIFORM_SIZE / 4);

  constructor(private readonly device: GPUDevice) {
    this.layout = device.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE,
        buffer: { type: "uniform" },
      }],
    });
    this.buffer = device.createBuffer({
      size: FRAME_UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.bindGroup = device.createBindGroup({
      layout: this.layout,
      entries: [{ binding: 0, resource: { buffer: this.buffer } }],
    });
  }

  /** Camera-relative surface axes to clip, as last written. */
  get viewProj(): Float32Array {
    return this.data.subarray(0, 16);
  }

  /** `sea` is the radius at the foot of the air of the body the camera is at, `light` its main light: the sun, or at night a moon. */
  write(view: ViewState, sea: number, light: Pick<MainLight, "offset" | "angularRadius">, width: number, height: number): void {
    const d = this.data;
    writeViewProjection(d, view.orientation, view.fovY, width / height);

    const [px, py, pz] = view.surfacePos;
    const radius = Math.hypot(px, py, pz);
    d[32] = px / radius;
    d[33] = py / radius;
    d[34] = pz / radius;
    d[35] = radius;

    const [sx, sy, sz] = light.offset;
    const far = Math.hypot(sx, sy, sz);
    d[36] = sx / far;
    d[37] = sy / far;
    d[38] = sz / far;
    d[39] = light.angularRadius;

    d[40] = width;
    d[41] = height;
    d[42] = view.weatherTime % 3600;
    d[43] = radius - sea;
    this.device.queue.writeBuffer(this.buffer, 0, d);
  }
}

/** Column-major viewProj at 0 and its inverse at 16, reversed depth, infinite far plane. */
function writeViewProjection(d: Float32Array, q: Quat, fovY: number, aspect: number): void {
  const [x, y, z, w] = q;
  const rx = 1 - 2 * (y * y + z * z), ry = 2 * (x * y + w * z), rz = 2 * (x * z - w * y);
  const ux = 2 * (x * y - w * z), uy = 1 - 2 * (x * x + z * z), uz = 2 * (y * z + w * x);
  const fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y));
  const sy = 1 / Math.tan(fovY / 2);
  const sx = sy / aspect;

  d[0] = sx * rx; d[1] = sy * ux; d[2] = 0; d[3] = fx;
  d[4] = sx * ry; d[5] = sy * uy; d[6] = 0; d[7] = fy;
  d[8] = sx * rz; d[9] = sy * uz; d[10] = 0; d[11] = fz;
  d[12] = 0; d[13] = 0; d[14] = NEAR; d[15] = 0;

  d[16] = rx / sx; d[17] = ry / sx; d[18] = rz / sx; d[19] = 0;
  d[20] = ux / sy; d[21] = uy / sy; d[22] = uz / sy; d[23] = 0;
  d[24] = 0; d[25] = 0; d[26] = 0; d[27] = 1 / NEAR;
  d[28] = fx; d[29] = fy; d[30] = fz; d[31] = 0;
}

/**
 * HDR color and depth, recreated only when the size changes. The ground is drawn
 * with one sample into `base` and `depth`; `beginSamples` carries them into four
 * samples for what is thin and a game's things, with the lakes and rivers over
 * those, which resolve into `color` and `depth`. Everything
 * after reads those two. A frame with nothing thin draws into `color` itself.
 */
export class SceneTargets {
  width = 0;
  height = 0;
  color!: GPUTextureView;
  depth!: GPUTextureView;
  base!: GPUTextureView;
  private cover!: GPUTextureView;
  private colorSamples!: GPUTextureView;
  private depthSamples!: GPUTextureView;
  private textures: GPUTexture[] = [];
  private readonly resolve: GPURenderPipeline;
  private readonly carry: GPURenderPipeline;
  private readonly hide: GPURenderPipeline;
  private hideGroup!: GPUBindGroup;
  private samplesGroup!: GPUBindGroup;
  private carryGroup!: GPUBindGroup;

  constructor(private readonly device: GPUDevice) {
    const module = device.createShaderModule({ label: "depth resolve", code: resolveShader });
    this.resolve = device.createRenderPipeline({
      label: "depth resolve",
      layout: "auto",
      vertex: { module, entryPoint: "resolve_vs" },
      fragment: { module, entryPoint: "resolve_fs", targets: [] },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "always" },
    });
    this.carry = device.createRenderPipeline({
      label: "into samples",
      layout: "auto",
      vertex: { module, entryPoint: "resolve_vs" },
      fragment: { module, entryPoint: "carry_fs", targets: [{ format: HDR_FORMAT }] },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "always" },
      multisample: { count: SCENE_SAMPLES },
    });
    this.hide = device.createRenderPipeline({
      label: "tree cover",
      layout: "auto",
      vertex: { module, entryPoint: "resolve_vs" },
      fragment: { module, entryPoint: "cover_fs", targets: [{ format: HDR_FORMAT, writeMask: 0 }] },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "always" },
    });
  }

  /** The depth-only pass for what will hide the ground. End it, then call `drawCover` in the ground's pass. */
  beginCover(encoder: GPUCommandEncoder): GPURenderPassEncoder {
    return encoder.beginRenderPass({
      label: "tree cover",
      colorAttachments: [],
      depthStencilAttachment: { view: this.cover, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
    });
  }

  /** Writes the depth of that pass, drawn in by a pixel, into a pass of one sample. */
  drawCover(pass: GPURenderPassEncoder): void {
    pass.setPipeline(this.hide);
    pass.setBindGroup(0, this.hideGroup);
    pass.draw(3);
  }

  /** With split passes: the ground's pass again, keeping what is there. */
  moreGround(encoder: GPUCommandEncoder, color: GPUTextureView): GPURenderPassEncoder {
    return encoder.beginRenderPass({
      label: "ground",
      colorAttachments: [{ view: color, loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: { view: this.depth, depthLoadOp: "load", depthStoreOp: "store" },
    });
  }

  /** With split passes: the multisampled pass again, keeping what is there. */
  moreSamples(encoder: GPUCommandEncoder): GPURenderPassEncoder {
    return encoder.beginRenderPass({
      colorAttachments: [{ view: this.colorSamples, loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: { view: this.depthSamples, depthLoadOp: "load", depthStoreOp: "store" },
    });
  }

  /** With split passes: resolves the samples into `color`, after the last of them. */
  resolveColor(encoder: GPUCommandEncoder): void {
    encoder.beginRenderPass({
      colorAttachments: [{ view: this.colorSamples, resolveTarget: this.color, loadOp: "load", storeOp: "discard" }],
    }).end();
  }

  /** The multisampled pass, holding what `base` and `depth` hold. End it, then call `resolveDepth`. */
  beginSamples(encoder: GPUCommandEncoder, split: boolean): GPURenderPassEncoder {
    const pass = encoder.beginRenderPass({
      // Split, the samples are kept for the passes that follow and `resolveColor` resolves them.
      colorAttachments: [{
        view: this.colorSamples, resolveTarget: split ? undefined : this.color,
        loadOp: "clear", storeOp: split ? "store" : "discard", clearValue: [0, 0, 0, 0],
      }],
      depthStencilAttachment: { view: this.depthSamples, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
    });
    pass.setPipeline(this.carry);
    pass.setBindGroup(0, this.carryGroup);
    pass.draw(3);
    return pass;
  }

  /** Fills `depth` from the samples. */
  resolveDepth(encoder: GPUCommandEncoder): void {
    const pass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: this.depth, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
    });
    pass.setPipeline(this.resolve);
    pass.setBindGroup(0, this.samplesGroup);
    pass.draw(3);
    pass.end();
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    for (const texture of this.textures) texture.destroy();
    this.width = width;
    this.height = height;
    const texture = (format: GPUTextureFormat, sampleCount = 1): GPUTexture => this.device.createTexture({
      size: [width, height],
      format,
      sampleCount,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.textures = [
      texture(HDR_FORMAT), texture(DEPTH_FORMAT), texture(HDR_FORMAT),
      texture(HDR_FORMAT, SCENE_SAMPLES), texture(DEPTH_FORMAT, SCENE_SAMPLES), texture(DEPTH_FORMAT),
    ];
    [this.color, this.depth, this.base, this.colorSamples, this.depthSamples, this.cover] = this.textures.map((made) => made.createView());
    this.samplesGroup = this.device.createBindGroup({
      layout: this.resolve.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: this.depthSamples }],
    });
    this.hideGroup = this.device.createBindGroup({
      layout: this.hide.getBindGroupLayout(0),
      entries: [{ binding: 3, resource: this.cover }],
    });
    this.carryGroup = this.device.createBindGroup({
      layout: this.carry.getBindGroupLayout(0),
      entries: [{ binding: 1, resource: this.base }, { binding: 2, resource: this.depth }],
    });
  }
}
