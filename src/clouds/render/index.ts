import { bodyWgsl, type Body } from "../../bodies/body.ts";
import { CLOUDS, type CloudField, type CloudLayer, type FrameTargets, type Lighting, type Vec3, type ViewState } from "../../contracts.ts";
import frameShader from "../../frame.wgsl" with { type: "text" };
import commonSrc from "./common.wgsl" with { type: "text" };
import marchSrc from "./march.wgsl" with { type: "text" };
import resolveSrc from "./resolve.wgsl" with { type: "text" };
import { CityGlow } from "../../cities/glow.ts";

/** Seven rows of vec4f: see `Pass` in common.wgsl. */
const UNIFORM_FLOATS = 28;
/** Order in which the four pixels of a 2x2 block are marched. */
const OFFSETS = [[0, 0], [1, 1], [1, 0], [0, 1]] as const;
/** Planets smaller than this on screen, in output pixels, are not marched. */
const MIN_PIXELS = 3;

interface Targets {
  width: number;
  height: number;
  textures: GPUTexture[];
  color: GPUTexture;
  colorView: GPUTextureView;
  distance: GPUTexture;
  distanceView: GPUTextureView;
  prevColor: GPUTexture;
  prevDistance: GPUTexture;
  marchViews: GPUTextureView[];
  /** Scene distance and sample count, written and read in turns. */
  auxViews: GPUTextureView[];
}

export class CloudRenderer implements CloudLayer {
  color!: GPUTextureView;
  distance!: GPUTextureView;
  gpuBytes = UNIFORM_FLOATS * 4;
  /** Rain under the clouds: metres upwind per metre still to fall, and the share of it that is snow. */
  rain: Float32Array | null = null;

  private readonly uniforms: GPUBuffer;
  private readonly data = new Float32Array(UNIFORM_FLOATS);
  private readonly sampler: GPUSampler;
  private readonly marchLayout: GPUBindGroupLayout;
  private readonly resolveLayout: GPUBindGroupLayout;
  private readonly marchPipeline: GPURenderPipeline;
  private readonly resolvePipeline: GPURenderPipeline;
  private targets: Targets | null = null;
  private depth: GPUTextureView | null = null;
  private marchGroup!: GPUBindGroup;
  private resolveGroups!: GPUBindGroup[];
  private frame = 0;
  /** Set while lightning lights the clouds. */
  lit = false;
  private hasHistory = false;
  private wasLit = 0;
  private cleared = false;
  private readonly prevPos = [0, 0, 0];
  private readonly prevBasis = new Float64Array(9);
  private prevTime = 0;
  private prevOffset = 0;
  private prevDrift = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    frameLayout: GPUBindGroupLayout,
    private readonly field: CloudField & { readonly velocity: Vec3; readonly weather: { readonly drift: number; readonly repainting: boolean } },
    private readonly lighting: Lighting,
    private readonly cityGlow: CityGlow,
  ) {
    this.uniforms = device.createBuffer({ label: "cloud pass", size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const visibility = GPUShaderStage.FRAGMENT;
    const shared: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility, buffer: {} },
      { binding: 1, visibility, texture: { sampleType: "depth" } },
    ];
    const texture = (binding: number, sampleType: GPUTextureSampleType): GPUBindGroupLayoutEntry => ({ binding, visibility, texture: { sampleType } });
    this.marchLayout = device.createBindGroupLayout({ label: "cloud march", entries: [...shared, texture(8, "float"), { binding: 9, visibility, buffer: {} }, { binding: 10, visibility, sampler: {} }] });
    this.resolveLayout = device.createBindGroupLayout({
      label: "cloud resolve",
      entries: [
        ...shared,
        texture(2, "float"),
        texture(3, "unfilterable-float"),
        texture(4, "float"),
        texture(5, "unfilterable-float"),
        texture(6, "unfilterable-float"),
        { binding: 7, visibility, sampler: {} },
      ],
    });
    const pipeline = (label: string, code: string, entryPoint: string, layouts: GPUBindGroupLayout[], formats: GPUTextureFormat[]): GPURenderPipeline => {
      const module = device.createShaderModule({ label, code });
      return device.createRenderPipeline({
        label,
        layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
        vertex: { module, entryPoint: "fullscreen" },
        fragment: { module, entryPoint, targets: formats.map((format) => ({ format })) },
      });
    };
    this.marchPipeline = pipeline(
      "cloud march",
      `${bodyWgsl(body)}${frameShader}\n${CityGlow.wgsl}\n${commonSrc}\n${lighting.wgsl}\n${field.wgsl}\n${marchSrc}`,
      "march",
      [frameLayout, this.marchLayout, lighting.layout, field.layout],
      ["rgba16float", "rg32float"],
    );
    this.resolvePipeline = pipeline(
      "cloud resolve",
      `${bodyWgsl(body)}${frameShader}\n${CityGlow.wgsl}\n${commonSrc}\n${resolveSrc}`,
      "resolve",
      [frameLayout, this.resolveLayout],
      ["rgba16float", "r32float", "rg32float"],
    );
  }

  /** A frame without clouds: the last ones are not to be carried into the next. */
  forget(): void {
    this.hasHistory = false;
  }

  render(targets: FrameTargets, view: ViewState): void {
    const width = Math.ceil(targets.width / 2);
    const height = Math.ceil(targets.height / 2);
    const own = this.resize(width, height);
    const { encoder } = targets;

    const [px, py, pz] = view.surfacePos;
    const radius = Math.hypot(px, py, pz);
    const basis = cameraBasis(view);
    if (!visible(this.body.radius, radius, basis, px, py, pz, view.fovY, width / height, height)) {
      this.hasHistory = false;
      if (!this.cleared) {
        encoder.beginRenderPass({
          colorAttachments: [
            { view: own.colorView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] },
            { view: own.distanceView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] },
          ],
        }).end();
        this.cleared = true;
      }
      return;
    }
    this.cleared = false;

    if (targets.depth !== this.depth) this.bind(targets.depth, own);
    const current = this.frame & 1;
    this.writeUniforms(view, basis, width, height, targets.width / targets.height);

    const march = encoder.beginRenderPass({
      colorAttachments: own.marchViews.map((v) => ({ view: v, loadOp: "clear", storeOp: "store" })),
    });
    march.setPipeline(this.marchPipeline);
    march.setBindGroup(0, targets.frameBindGroup);
    march.setBindGroup(1, this.marchGroup);
    march.setBindGroup(2, this.lighting.bindGroup);
    march.setBindGroup(3, this.field.bindGroup);
    march.draw(3);
    march.end();

    if (this.hasHistory) {
      encoder.copyTextureToTexture({ texture: own.color }, { texture: own.prevColor }, [width, height]);
      encoder.copyTextureToTexture({ texture: own.distance }, { texture: own.prevDistance }, [width, height]);
    }
    const resolve = encoder.beginRenderPass({
      colorAttachments: [own.colorView, own.distanceView, own.auxViews[current]].map((v) => ({ view: v, loadOp: "clear", storeOp: "store" })),
    });
    resolve.setPipeline(this.resolvePipeline);
    resolve.setBindGroup(0, targets.frameBindGroup);
    resolve.setBindGroup(1, this.resolveGroups[current]);
    resolve.draw(3);
    resolve.end();

    this.hasHistory = true;
    this.frame++;
  }

  private writeUniforms(view: ViewState, basis: Float64Array, width: number, height: number, aspect: number): void {
    const data = this.data;
    const prev = this.prevBasis;
    const delta = view.surfacePos.map((v, i) => v - this.prevPos[i]);
    const moved = Math.hypot(delta[0], delta[1], delta[2]);
    const simDt = Math.abs(view.weatherTime - this.prevTime);
    // How far the winds carried the clouds, which the weather's own speed also sets.
    const drift = this.field.weather.drift;
    // How far the clock was set, which moves the sun and not the clouds.
    const set = Math.abs(view.time - view.weatherTime - this.prevOffset);
    const turnedCos = basis[6] * prev[6] + basis[7] * prev[7] + basis[8] * prev[8];
    const altitude = Math.hypot(view.surfacePos[0], view.surfacePos[1], view.surfacePos[2]) - this.body.radius;
    // A jump, not flight: the history shows somewhere else.
    const cut = !this.hasHistory || moved > Math.max(2_000, 0.1 * altitude) || turnedCos < 0.5 || simDt > 900 || set > 900;

    const sy = 1 / Math.tan(view.fovY / 2);
    const sx = sy / aspect;
    const offset = OFFSETS[this.frame & 3];
    data[0] = width;
    data[1] = height;
    data[2] = offset[0];
    data[3] = offset[1];
    data[4] = prev[0] * sx;
    data[5] = prev[1] * sx;
    data[6] = prev[2] * sx;
    data[7] = cut ? 1 : 0;
    data[8] = prev[3] * sy;
    data[9] = prev[4] * sy;
    data[10] = prev[5] * sy;
    // A repaint after a change must not be averaged with the sky before it.
    data[11] = Math.max(simDt, Math.abs(drift - this.prevDrift), this.field.weather.repainting ? 4 : 0);
    data[12] = prev[6];
    data[13] = prev[7];
    data[14] = prev[8];
    data[15] = (this.frame >> 2) % 64;
    data[16] = delta[0];
    data[17] = delta[1];
    data[18] = delta[2];
    data[19] = view.fovY / height;
    // Below this many drift seconds a frame the history is left where it is,
    // as resampling it every frame would blur more than the clouds have moved.
    const carried = drift - this.prevDrift;
    for (let i = 0; i < 3; i++) data[20 + i] = Math.abs(carried) > 0.2 ? this.field.velocity[i] * carried : 0;
    // A few frames more, until every pixel has been marched in the dark again.
    this.wasLit = this.lit ? 6 : Math.max(0, this.wasLit - 1);
    data[23] = this.wasLit > 0 ? 1 : 0;
    if (this.rain) data.set(this.rain, 24);
    this.device.queue.writeBuffer(this.uniforms, 0, data);

    prev.set(basis);
    for (let i = 0; i < 3; i++) this.prevPos[i] = view.surfacePos[i];
    this.prevTime = view.weatherTime;
    this.prevDrift = drift;
    this.prevOffset = view.time - view.weatherTime;
  }

  private resize(width: number, height: number): Targets {
    const old = this.targets;
    if (old && old.width === width && old.height === height) return old;
    if (old) for (const texture of old.textures) texture.destroy();
    this.depth = null;
    this.hasHistory = false;
    this.cleared = false;

    const textures: GPUTexture[] = [];
    let bytes = UNIFORM_FLOATS * 4;
    const attachment = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const make = (label: string, format: GPUTextureFormat, w: number, h: number, usage: number): GPUTexture => {
      const texture = this.device.createTexture({ label, size: [w, h], format, usage });
      textures.push(texture);
      bytes += w * h * (format === "r32float" ? 4 : 8);
      return texture;
    };
    const mw = Math.ceil(width / 2);
    const mh = Math.ceil(height / 2);
    const color = make("cloud color", "rgba16float", width, height, attachment | GPUTextureUsage.COPY_SRC);
    const distance = make("cloud distance", "r32float", width, height, attachment | GPUTextureUsage.COPY_SRC);
    const history = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const prevColor = make("cloud color history", "rgba16float", width, height, history);
    const prevDistance = make("cloud distance history", "r32float", width, height, history);
    const marchViews = [
      make("cloud march color", "rgba16float", mw, mh, attachment).createView(),
      make("cloud march distance", "rg32float", mw, mh, attachment).createView(),
    ];
    const auxViews = [0, 1].map(() => make("cloud history aux", "rg32float", width, height, attachment).createView());
    this.gpuBytes = bytes;
    this.color = color.createView();
    this.distance = distance.createView();
    return (this.targets = {
      width, height, textures, color, colorView: this.color, distance, distanceView: this.distance,
      prevColor, prevDistance, marchViews, auxViews,
    });
  }

  private bind(depth: GPUTextureView, own: Targets): void {
    this.depth = depth;
    const shared: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: this.uniforms } }, { binding: 1, resource: depth }];
    this.marchGroup = this.device.createBindGroup({ layout: this.marchLayout, entries: [
      ...shared, { binding: 8, resource: this.cityGlow.map }, { binding: 9, resource: { buffer: this.cityGlow.params } }, { binding: 10, resource: this.cityGlow.sampler },
    ] });
    const prevColor = own.prevColor.createView();
    const prevDistance = own.prevDistance.createView();
    this.resolveGroups = [0, 1].map((current) =>
      this.device.createBindGroup({
        layout: this.resolveLayout,
        entries: [
          ...shared,
          { binding: 2, resource: own.marchViews[0] },
          { binding: 3, resource: own.marchViews[1] },
          { binding: 4, resource: prevColor },
          { binding: 5, resource: prevDistance },
          { binding: 6, resource: own.auxViews[1 - current] },
          { binding: 7, resource: this.sampler },
        ],
      }),
    );
  }
}

/** Camera right, up and forward in surface axes. */
function cameraBasis(view: ViewState): Float64Array {
  const [x, y, z, w] = view.orientation;
  return Float64Array.of(
    1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y),
    2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x),
    -2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y)),
  );
}

/** Whether any view ray can reach the cloud shell, on a planet big enough to see. */
function visible(planetRadius: number, radius: number, basis: Float64Array, px: number, py: number, pz: number, fovY: number, aspect: number, height: number): boolean {
  const corner = Math.atan(Math.tan(fovY / 2) * Math.hypot(1, aspect));
  const fromNadir = Math.acos(Math.max(-1, Math.min(1, -(basis[6] * px + basis[7] * py + basis[8] * pz) / radius)));
  const top = planetRadius + CLOUDS.top;
  if (radius > top) {
    const disc = Math.asin(top / radius);
    return fromNadir - corner < disc && (2 * disc * height) / fovY > MIN_PIXELS;
  }
  // Under the clouds and looking only at the sea.
  const altitude = radius - planetRadius;
  return !(altitude > 0 && altitude < CLOUDS.base && fromNadir + corner < Math.asin(planetRadius / radius));
}
