/**
 * Cascaded shadow maps of the trees: squares in light space around the camera,
 * snapped to their own texels. The far ones are redrawn less often and follow
 * the camera in between by moving their sampling matrix.
 */
import { DEPTH_FORMAT, type ShadowCascade, type ShadowCaster, type TreeShadowMap, type Vec3, type ViewState } from "../contracts.ts";
import shader from "./shadow.wgsl" with { type: "text" };

const SIZE = 2048;
/** Half sides, metres. The last reaches as far as trees are drawn. */
const RADII = [70, 450, 3000];
/** Frames between redraws. */
const PERIODS = [4, 4, 8];
/** Casters and receivers lie within this distance of the camera along the light. */
const DEPTH = 4000;
/** Above this height over the ground no tree is drawn. */
const CEILING = 3000;
/** The light direction is held until the sun has moved this far, radians. */
const SUN_STEP = 0.001;
/** The texel grid hangs from a point this close to the camera, so that turning the light barely shifts it. */
const ANCHOR_REACH = 2000;
/** 3 matrices and a vec4f. */
const PARAM_FLOATS = 52;

interface Cascade extends ShadowCascade {
  readonly view: GPUTextureView;
  readonly buffer: GPUBuffer;
  /** Camera position it was last drawn from. */
  readonly from: [number, number, number];
  drawn: boolean;
}

export class TreeShadows implements TreeShadowMap {
  readonly wgsl = shader;
  readonly map: GPUTextureView;
  readonly params: GPUBuffer;
  readonly casterLayout: GPUBindGroupLayout;

  private readonly cascades: Cascade[];
  private readonly texture: GPUTexture;
  private readonly data = new Float32Array(PARAM_FLOATS);
  /** Light space axes; z points at the sun. */
  private readonly x: [number, number, number] = [1, 0, 0];
  private readonly y: [number, number, number] = [0, 1, 0];
  private readonly z: [number, number, number] = [0, 0, 1];
  private anchor: Vec3 = [0, 0, 0];
  private frame = 0;

  constructor(private readonly device: GPUDevice) {
    this.texture = device.createTexture({
      label: "tree shadows",
      size: [SIZE, SIZE, RADII.length],
      format: DEPTH_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.map = this.texture.createView({ dimension: "2d-array" });
    this.params = device.createBuffer({ label: "tree shadow params", size: PARAM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.casterLayout = device.createBindGroupLayout({
      label: "shadow cascade",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }],
    });
    this.cascades = RADII.map((radius, index) => {
      const buffer = device.createBuffer({ label: "shadow cascade", size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      return {
        index,
        radius,
        viewProj: new Float32Array(16),
        bindGroup: device.createBindGroup({ layout: this.casterLayout, entries: [{ binding: 0, resource: { buffer } }] }),
        view: this.texture.createView({ dimension: "2d", baseArrayLayer: index, arrayLayerCount: 1 }),
        buffer,
        from: [0, 0, 0],
        drawn: false,
      };
    });
  }

  get gpuBytes(): number {
    return SIZE * SIZE * RADII.length * 4 + this.params.size + RADII.length * 64;
  }

  /** Redraws the cascades that are due. Call after the caster's own update for this frame. */
  update(view: ViewState, light: Vec3, encoder: GPUCommandEncoder, caster: ShadowCaster): void {
    const data = this.data;
    const [px, py, pz] = view.surfacePos;
    const [sx, sy, sz] = light;
    const sunK = 1 / Math.hypot(sx, sy, sz);
    const muS = ((px * sx + py * sy + pz * sz) * sunK) / Math.hypot(px, py, pz);
    const altitude = view.altitudeGround;
    // From just below the horizon, where its light ends, to full just above it.
    const strength = altitude === null || altitude > CEILING ? 0 : Math.min(1, Math.max(0, (muS + 0.02) / 0.04));
    data[51] = strength;
    if (strength === 0) {
      for (const cascade of this.cascades) cascade.drawn = false;
      this.device.queue.writeBuffer(this.params, 0, data);
      return;
    }

    const { x, y, z, anchor } = this;
    // A map drawn with an older light or anchor stays valid until its turn comes.
    if ((z[0] * sx + z[1] * sy + z[2] * sz) * sunK < Math.cos(SUN_STEP)) setBasis(x, y, z, sx * sunK, sy * sunK, sz * sunK);
    if (Math.hypot(px - anchor[0], py - anchor[1], pz - anchor[2]) > ANCHOR_REACH) this.anchor = [px, py, pz];

    this.frame++;
    for (const cascade of this.cascades) {
      const { index, radius, from, viewProj } = cascade;
      const moved = Math.hypot(px - from[0], py - from[1], pz - from[2]);
      // Offset by the index so that the cascades fall on different frames.
      if (!cascade.drawn || moved > radius * 0.05 || (this.frame + index) % PERIODS[index] === 0) {
        const texel = (2 * radius) / SIZE;
        const [ax, ay, az] = this.anchor;
        const cx = (px - ax) * x[0] + (py - ay) * x[1] + (pz - az) * x[2];
        const cy = (px - ax) * y[0] + (py - ay) * y[1] + (pz - az) * y[2];
        const k = 1 / radius, kz = 0.5 / DEPTH;
        for (let i = 0; i < 3; i++) {
          viewProj[i * 4] = x[i] * k;
          viewProj[i * 4 + 1] = y[i] * k;
          viewProj[i * 4 + 2] = z[i] * kz;
        }
        viewProj[12] = (cx - Math.round(cx / texel) * texel) * k;
        viewProj[13] = (cy - Math.round(cy / texel) * texel) * k;
        viewProj[14] = 0.5;
        viewProj[15] = 1;
        from[0] = px;
        from[1] = py;
        from[2] = pz;
        cascade.drawn = true;
        this.device.queue.writeBuffer(cascade.buffer, 0, viewProj as Float32Array<ArrayBuffer>);
        const pass = encoder.beginRenderPass({
          colorAttachments: [],
          depthStencilAttachment: { view: cascade.view, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
        });
        caster.drawShadow(pass, cascade);
        pass.end();
      }
      // The camera has moved on since the map was drawn.
      const at = index * 16;
      data.set(viewProj, at);
      const dx = px - from[0], dy = py - from[1], dz = pz - from[2];
      for (let row = 0; row < 3; row++) data[at + 12 + row] += viewProj[row] * dx + viewProj[4 + row] * dy + viewProj[8 + row] * dz;
      // Metres towards the sun, as a share of the depth range.
      data[48 + index] = (0.15 + (1.5 * radius) / SIZE) / (2 * DEPTH);
    }
    this.device.queue.writeBuffer(this.params, 0, data);
  }
}

/** Axes of a light's space, with z towards the light. */
export function setBasis(x: [number, number, number], y: [number, number, number], z: [number, number, number], sx: number, sy: number, sz: number): void {
  z[0] = sx;
  z[1] = sy;
  z[2] = sz;
  // x = reference x z, with a reference far from the sun.
  const [rx, ry, rz] = Math.abs(sz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cx = ry * sz - rz * sy, cy = rz * sx - rx * sz, cz = rx * sy - ry * sx;
  const k = 1 / Math.hypot(cx, cy, cz);
  x[0] = cx * k;
  x[1] = cy * k;
  x[2] = cz * k;
  y[0] = sy * x[2] - sz * x[1];
  y[1] = sz * x[0] - sx * x[2];
  y[2] = sx * x[1] - sy * x[0];
}
