import { DEPTH_FORMAT, FRAME_UNIFORM_SIZE, HDR_FORMAT, PLANET, SUN, type Quat, type ViewState } from "./contracts.ts";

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

  write(view: ViewState, width: number, height: number): void {
    const d = this.data;
    writeViewProjection(d, view.orientation, view.fovY, width / height);

    const [px, py, pz] = view.surfacePos;
    const radius = Math.hypot(px, py, pz);
    d[32] = px / radius;
    d[33] = py / radius;
    d[34] = pz / radius;
    d[35] = radius;

    const [sx, sy, sz] = view.sunOffset;
    const sunDistance = Math.hypot(sx, sy, sz);
    d[36] = sx / sunDistance;
    d[37] = sy / sunDistance;
    d[38] = sz / sunDistance;
    d[39] = Math.asin(Math.min(1, SUN.radius / sunDistance));

    d[40] = width;
    d[41] = height;
    d[42] = view.weatherTime % 3600;
    d[43] = radius - PLANET.radius;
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

/** HDR color and depth, recreated only when the size changes. */
export class SceneTargets {
  width = 0;
  height = 0;
  color!: GPUTextureView;
  depth!: GPUTextureView;
  private textures: GPUTexture[] = [];

  constructor(private readonly device: GPUDevice) {}

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    for (const texture of this.textures) texture.destroy();
    this.width = width;
    this.height = height;
    this.textures = [HDR_FORMAT, DEPTH_FORMAT].map((format) => this.device.createTexture({
      size: [width, height],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    }));
    [this.color, this.depth] = this.textures.map((texture) => texture.createView());
  }
}
