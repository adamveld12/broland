/**
 * Cascaded shadow maps of the trees: squares in light space around the camera,
 * snapped to their own texels. The far ones are redrawn less often and follow
 * the camera in between by moving their sampling matrix. A lightning strike has
 * two of its own, drawn once.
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
/** Cascades for a strike, as wide as the sun's first ones. */
const STRIKES = 2;
/** 3 matrices and a vec4f. */
const PARAM_FLOATS = 52;
/** The same for a strike's 2, as `Strike` in src/lightning/strike.wgsl. */
const STRIKE_FLOATS = STRIKES * 16 + 4;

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
  /** The same for a lightning strike, apart from what all surfaces read. */
  readonly strikeMap: GPUTextureView;
  readonly strikeParams: GPUBuffer;
  readonly casterLayout: GPUBindGroupLayout;

  private readonly cascades: Cascade[];
  private readonly strikes: Cascade[];
  /** The strike whose maps are drawn. */
  private struck: Vec3 | null = null;
  private readonly data = new Float32Array(PARAM_FLOATS);
  private readonly strikeData = new Float32Array(STRIKE_FLOATS);
  /** Light space axes; z points at the sun. */
  private readonly x: [number, number, number] = [1, 0, 0];
  private readonly y: [number, number, number] = [0, 1, 0];
  private readonly z: [number, number, number] = [0, 0, 1];
  private anchor: Vec3 = [0, 0, 0];
  private frame = 0;

  constructor(private readonly device: GPUDevice) {
    const maps = (label: string, layers: number): GPUTexture => device.createTexture({
      label,
      size: [SIZE, SIZE, layers],
      format: DEPTH_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const sun = maps("tree shadows", RADII.length), strike = maps("strike tree shadows", STRIKES);
    this.map = sun.createView({ dimension: "2d-array" });
    this.strikeMap = strike.createView({ dimension: "2d-array" });
    this.strikeParams = device.createBuffer({ label: "strike shadow params", size: STRIKE_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.params = device.createBuffer({ label: "tree shadow params", size: PARAM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.casterLayout = device.createBindGroupLayout({
      label: "shadow cascade",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }],
    });
    const cascade = (texture: GPUTexture, radius: number, index: number): Cascade => {
      const buffer = device.createBuffer({ label: "shadow cascade", size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      return {
        index,
        radius,
        viewProj: new Float32Array(16),
        bindGroup: device.createBindGroup({ layout: this.casterLayout, entries: [{ binding: 0, resource: { buffer } }] }),
        view: texture.createView({ dimension: "2d", baseArrayLayer: index, arrayLayerCount: 1 }),
        buffer,
        from: [0, 0, 0],
        drawn: false,
      };
    };
    this.cascades = RADII.map((radius, index) => cascade(sun, radius, index));
    this.strikes = RADII.slice(0, STRIKES).map((radius, index) => cascade(strike, radius, index));
  }

  get gpuBytes(): number {
    const layers = RADII.length + STRIKES;
    return SIZE * SIZE * layers * 4 + this.params.size + this.strikeParams.size + layers * 64;
  }

  /**
   * Redraws the cascades that are due. Call after the caster's own update for this frame.
   * `strike` is where a lightning strike shines from, in surface axes, the same array as long as it lasts.
   * While nothing is `casting`, the sun's maps are neither drawn nor read.
   */
  update(view: ViewState, light: Vec3, encoder: GPUCommandEncoder, caster: ShadowCaster, strike: Vec3 | null = null, casting = true): void {
    this.updateSun(view, light, encoder, caster, casting);
    this.updateStrike(view, strike, encoder, caster);
    this.device.queue.writeBuffer(this.params, 0, this.data);
  }

  /** What casts has changed: every cascade is drawn again at the next update. */
  redraw(): void {
    for (const cascade of this.cascades) cascade.drawn = false;
    this.struck = null;
  }

  private updateStrike(view: ViewState, strike: Vec3 | null, encoder: GPUCommandEncoder, caster: ShadowCaster): void {
    const { strikeData, struck } = this;
    this.struck = strike;
    if (!strike) return;
    const p = view.surfacePos;
    if (strike !== struck) {
      const x: [number, number, number] = [0, 0, 0], y: [number, number, number] = [0, 0, 0], z: [number, number, number] = [0, 0, 0];
      const dx = strike[0] - p[0], dy = strike[1] - p[1], dz = strike[2] - p[2];
      const k = 1 / Math.hypot(dx, dy, dz);
      setBasis(x, y, z, dx * k, dy * k, dz * k);
      for (const cascade of this.strikes) this.draw(cascade, p, x, y, z, 0, 0, encoder, caster);
    }
    this.strikes.forEach((cascade, i) => this.place(cascade, p, strikeData, i * 16, STRIKES * 16 + i));
    this.device.queue.writeBuffer(this.strikeParams, 0, strikeData);
  }

  /** Draws a cascade around the camera, whose middle lies `cx` and `cy` from it. */
  private draw(cascade: Cascade, p: Vec3, x: Vec3, y: Vec3, z: Vec3, cx: number, cy: number, encoder: GPUCommandEncoder, caster: ShadowCaster): void {
    const { radius, viewProj, from } = cascade;
    const k = 1 / radius, kz = 0.5 / DEPTH;
    for (let i = 0; i < 3; i++) {
      viewProj[i * 4] = x[i] * k;
      viewProj[i * 4 + 1] = y[i] * k;
      viewProj[i * 4 + 2] = z[i] * kz;
      from[i] = p[i];
    }
    viewProj[12] = cx * k;
    viewProj[13] = cy * k;
    viewProj[14] = 0.5;
    viewProj[15] = 1;
    cascade.drawn = true;
    this.device.queue.writeBuffer(cascade.buffer, 0, viewProj as Float32Array<ArrayBuffer>);
    const pass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: cascade.view, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
    });
    caster.drawShadow(pass, cascade);
    pass.end();
  }

  /** Writes a cascade's matrix and bias for this frame: the camera has moved on since it was drawn. */
  private place({ viewProj, from, radius }: Cascade, p: Vec3, data: Float32Array, at: number, bias: number): void {
    data.set(viewProj, at);
    const dx = p[0] - from[0], dy = p[1] - from[1], dz = p[2] - from[2];
    for (let row = 0; row < 3; row++) data[at + 12 + row] += viewProj[row] * dx + viewProj[4 + row] * dy + viewProj[8 + row] * dz;
    // Metres towards the light, as a share of the depth range.
    data[bias] = (0.15 + (1.5 * radius) / SIZE) / (2 * DEPTH);
  }

  private updateSun(view: ViewState, light: Vec3, encoder: GPUCommandEncoder, caster: ShadowCaster, casting: boolean): void {
    const data = this.data;
    const [px, py, pz] = view.surfacePos;
    const [sx, sy, sz] = light;
    const sunK = 1 / Math.hypot(sx, sy, sz);
    const muS = ((px * sx + py * sy + pz * sz) * sunK) / Math.hypot(px, py, pz);
    const altitude = view.altitudeGround;
    // From just below the horizon, where its light ends, to full just above it.
    const strength = !casting || altitude === null || altitude > CEILING ? 0 : Math.min(1, Math.max(0, (muS + 0.02) / 0.04));
    data[51] = strength;
    if (strength === 0) {
      for (const cascade of this.cascades) cascade.drawn = false;
      return;
    }

    const { x, y, z, anchor } = this;
    // A map drawn with an older light or anchor stays valid until its turn comes.
    if ((z[0] * sx + z[1] * sy + z[2] * sz) * sunK < Math.cos(SUN_STEP)) setBasis(x, y, z, sx * sunK, sy * sunK, sz * sunK);
    if (Math.hypot(px - anchor[0], py - anchor[1], pz - anchor[2]) > ANCHOR_REACH) this.anchor = [px, py, pz];

    this.frame++;
    for (const cascade of this.cascades) {
      const { index, radius, from } = cascade;
      const moved = Math.hypot(px - from[0], py - from[1], pz - from[2]);
      // Offset by the index so that the cascades fall on different frames.
      if (!cascade.drawn || moved > radius * 0.05 || (this.frame + index) % PERIODS[index] === 0) {
        const texel = (2 * radius) / SIZE;
        const [ax, ay, az] = this.anchor;
        const cx = (px - ax) * x[0] + (py - ay) * x[1] + (pz - az) * x[2];
        const cy = (px - ax) * y[0] + (py - ay) * y[1] + (pz - az) * y[2];
        this.draw(cascade, view.surfacePos, x, y, z, cx - Math.round(cx / texel) * texel, cy - Math.round(cy / texel) * texel, encoder, caster);
      }
      this.place(cascade, view.surfacePos, data, index * 16, 48 + index);
    }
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
