import { airFloor, bodyWgsl, type Body } from "../bodies/body.ts";
import { AU, HDR_FORMAT, SUN, type CloudField, type CloudLayer, type FrameTargets, type ReliefMap, type TreeShadowMap, type Vec3, type ViewState } from "../contracts.ts";
import { levelHeight, upAt } from "../bodies/shape.ts";
import { createForestTables } from "../forest/index.ts";
import { dot, normalize, rotate, set, type MQuat, type MVec3 } from "../nav/math.ts";
import { smoothstep } from "../planet/biomes.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { FLASHES } from "../lightning/index.ts";
import { AIR_FLOATS, type Air } from "./air.ts";
import { PlainSky } from "./plain.ts";
import atmosphereSrc from "./atmosphere.wgsl" with { type: "text" };
import ballsSrc from "../bodies/balls.wgsl" with { type: "text" };
import cloudSkySrc from "./cloudsky.wgsl" with { type: "text" };
import eclipseSrc from "../bodies/eclipse.wgsl" with { type: "text" };
import commonSrc from "./common.wgsl" with { type: "text" };
import type { MainLight } from "./light.ts";
import type { Part, Profiler } from "../shell/profiler.ts";
import lightingSrc from "./lighting.wgsl" with { type: "text" };
import lutSrc from "./luts.wgsl" with { type: "text" };
import marchSrc from "./march.wgsl" with { type: "text" };
import shaftSrc from "./shafts.wgsl" with { type: "text" };
import skyMapSrc from "./skymap.wgsl" with { type: "text" };
import type { Precipitation } from "../precipitation/index.ts";
import type { Aurora } from "../aurora/index.ts";
import { CityGlow } from "../cities/glow.ts";
import { Galaxy, galaxyWgsl } from "./galaxy.ts";
import meteorsSrc from "../meteors/meteors.wgsl" with { type: "text" };
import { METEORS } from "../meteors/index.ts";

/** vec3 + f32, vec3 + f32, mat3x3f, f32 padded to 16, vec3 + f32, vec3 + f32; then the air. */
const AIR_AT = 32;
const SHAFTS_AT = AIR_AT + 24;
const FLASH_AT = AIR_AT + AIR_FLOATS;
const FOG_AT = FLASH_AT + 4 * FLASHES;
/** light with whether cities light the air, airLight, occluder and umbra, each padded to 4. */
const LIGHT_AT = FOG_AT + 4;
const UNIFORM_FLOATS = LIGHT_AT + 16;
/** Where Air.pack puts the airglow and starlight. */
const NIGHT_AT = AIR_AT + 20;
/** The eclipse functions go with the common code, which uses them. */
const common = `${eclipseSrc}\n${commonSrc}`;
/** Extinction per metre of the thickest fog, and the metres in which it thins out: more by a share of how far the ground rises. */
const FOG_THICK = 0.012;
const FOG_HEIGHT = 40;
const FOG_SLOPE = 0.7;
/** Metres above the fog between which it goes from view. */
const FOG_FADE = [2000, 6000] as const;
/** Above this altitude the land casts no shadows, as in Relief. */
const SHAFT_CEILING = 200_000;
/** Cosine of the sun from the vertical below which no air in reach of a shadow is lit. */
const SHAFT_DARK = -0.2;
/** Damp air holds more haze, as its dust takes up water: at most this many times the dust. */
const HAZE_MOST = 5;
/** Altitudes, metres, between which the extra haze is left behind. */
const HAZE_FADE = [3000, 20_000] as const;
/** Seconds the haze takes to follow, and the change in it that is worth remaking the tables. */
const HAZE_SECONDS = 3;
const HAZE_STEP = 0.03;
/** A camera that moves this far in one frame, metres, has changed place. */
const HAZE_JUMP = 10_000;
/** Sun angles of the brightness curve; matches sky_computeCurve. */
const CURVE = 64;
/** Matches sky_MAP_SIZE and sky_STRIP_SIZE. */
const MAP_SIZE = 512;
const STRIP_SIZE: [number, number] = [96, 64];
/** Above this altitude the water no longer reads the sky map; see shade_water. */
const MAP_CEILING = 10_000;
/** The sky map is rebuilt after the sun turns this far (cosine), the camera moves this far (metres), or this much time passes. */
const MAP_SUN_STEP = Math.cos(0.003);
const MAP_CAMERA_STEP = 100;
const MAP_AGE_MS = 1000;
/** Matches sky_VIEW_SIZE. */
const VIEW_SIZE = [192, 108] as const;
/** Matches sky_SURFACE_SIZE. */
const SURFACE_SIZE = 32;
/** Above this altitude the sky-view table is unused, per kilometre of the air's height; matches sky_MARCH_FULL. */
const VIEW_TABLE_CEILING = 700;
/**
 * Clouds that let less than this share of the light through open the exposure,
 * as an eye or a camera would, by this power of what is missing.
 */
const OVERCAST = 0.4;
const OVERCAST_USED = 0.75;
/** An eye gets used to most of the difference that another air or a weaker sun makes, by this power of it. */
const USED = 0.75;
/** Cosine of the sun from the vertical below which the eye opens for it on a world without clouds. */
const LOW_SUN = 0.6;
/** e-folds by which it closes when it faces a setting sun there. */
const GLARE = 3.5;
/** What it opens by over ground that throws back half of what the Moon's does. */
const DARK_GROUND = 0.3;
/** Stands in for `CloudField.shadow.wgsl` when there are no clouds. */
const NO_SHADOW_WGSL = `struct cloud_Shadow { unused: vec4f }
fn cloud_shadow(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> f32 {
  return 1.0;
}
fn cloud_light(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> vec2f {
  return vec2f(1.0);
}`;

interface Targets {
  width: number;
  height: number;
  color: GPUTexture;
  colorView: GPUTextureView;
  apLight: GPUTexture;
  apLightView: GPUTextureView;
  apTrans: GPUTexture;
  apTransView: GPUTextureView;
  cloudHazed: GPUTexture;
  cloudHazedView: GPUTextureView;
  cloudSpan: GPUTexture;
  cloudSpanView: GPUTextureView;
  /** Raw, then averaged. */
  shafts: readonly [GPUTexture, GPUTexture];
  shaftViews: readonly [GPUTextureView, GPUTextureView];
}

interface MapStep {
  target: GPUTextureView;
  pipeline: GPURenderPipeline;
  group: GPUBindGroup;
}

/** The sky at sea level that the water reflects, and the passes that build it with its mips. */
interface SkyMap {
  view: GPUTextureView;
  steps: MapStep[];
}

/** Measures the light under the clouds each time the sky map is built. */
interface Meter {
  readonly pipeline: GPUComputePipeline;
  readonly group: GPUBindGroup;
  readonly result: GPUBuffer;
  readonly readback: GPUBuffer;
  state: "idle" | "copied" | "mapping";
}

/** The passes that make the tables of the air, and the ground's brightness read back from them. */
interface Tables {
  steps: { pipeline: GPUComputePipeline; group: GPUBindGroup; size: readonly [number, number, number] }[];
  result: GPUBuffer;
  readback: GPUBuffer;
  /** `stale`: made again since the last copy. */
  state: "idle" | "stale" | "copied" | "mapping";
}

export interface GroundAir {
  /** Relative, 0 to 1. */
  readonly humidity: number;
  /** 0 to 1. */
  readonly fog: number;
  /** Metres above the sea of the ground, and of the lowest around, where the fog lies. */
  readonly height: number;
  readonly low: number;
  /** Of the sky with cloud, 0 to 1. */
  readonly cover: number;
}

/** What the ground's shaders read of the rain. */
export type SkyWeather = Pick<Precipitation, "wgsl" | "buffer" | "weatherView" | "climateView" | "historyView" | "sampler">;

/** Colour of the ground that throws light back, and the share of it that reaches shadows where there is no sky to light them. */
const groundWgsl = ({ airHeight, arid, moonlet }: Body): string => arid
  ? `const sky_GROUND = vec3f(${arid.ground.join(", ")});\nconst sky_AROUND = 0.0;`
  : airHeight > 0
  ? "const sky_GROUND = vec3f(0.22, 0.22, 0.14);\nconst sky_AROUND = 0.0;"
  : `const sky_GROUND = vec3f(${(moonlet?.colours.dust ?? [0.12, 0.116, 0.11]).join(", ")});\nconst sky_AROUND = 0.15;`;

export class Sky {
  /** What draws into the composite pass with the sky's functions builds on this: its groups 0 to 2 are bound there. */
  readonly composing: { readonly module: GPUShaderModule; readonly layouts: readonly GPUBindGroupLayout[] };
  readonly lightingWgsl: string;
  readonly lightingLayout: GPUBindGroupLayout;
  readonly lightingBindGroup: GPUBindGroup;

  private readonly device: GPUDevice;
  private readonly uniforms: GPUBuffer;
  private readonly data = new Float32Array(UNIFORM_FLOATS);
  /** The uniforms' lightning flashes, for `lightning` to write before `prepare`. */
  readonly flashes = this.data.subarray(FLASH_AT, FLASH_AT + 4 * FLASHES);
  private readonly sampler: GPUSampler;
  private readonly viewTable: GPUTextureView;
  private readonly skyMap: SkyMap;
  private readonly meter: Meter;
  /** Share of the light that the clouds around the camera let through. */
  private metered = 1;
  /** What the sky map was built from. */
  private readonly mapSun: MVec3 = [0, 0, 0];
  private readonly mapCamera: MVec3 = [0, 0, 0];
  private mapBuilt = -Infinity;
  private readonly commonGroup: GPUBindGroup;
  private readonly emptyGroup: GPUBindGroup;
  private readonly viewPipeline: GPURenderPipeline;
  private readonly aerialPipeline: GPURenderPipeline;
  private readonly compositePipeline: GPURenderPipeline;
  private readonly cloudCompositePipeline: GPURenderPipeline;
  private readonly shaftPipelines: { clear: GPURenderPipeline; clouded: GPURenderPipeline; blur: GPURenderPipeline };
  private readonly shaftLayout: GPUBindGroupLayout;
  private readonly blurLayout: GPUBindGroupLayout;
  /** The land's and the clouds' shadow maps. */
  private readonly shaftEntries: GPUBindGroupEntry[];
  private readonly noCloud: GPUTextureView;
  /** What a world with a magnetic field, or with cities, adds; set before the first frame. */
  aurora: Aurora | null = null;
  cityGlow: CityGlow | null = null;
  private readonly galaxy: Galaxy;
  private readonly noGlow: { readonly map: GPUTextureView; readonly params: GPUBuffer };
  private auroraShown: GPUTextureView | null = null;
  private shaftGroup: GPUBindGroup | null = null;
  private blurGroup: GPUBindGroup | null = null;
  private readonly hazePipeline: GPURenderPipeline;
  private readonly hazeLayout: GPUBindGroupLayout;
  private cloudColor: GPUTextureView | null = null;
  private hazeGroup: GPUBindGroup | null = null;
  private readonly tables: Tables;
  /** Made at the first frame without a sky. */
  private made: PlainSky | null = null;
  /** Version of the air the tables show. */
  private airShown: number;
  /** Airglow and starlight of the air shown, before any moon outshines them. */
  private readonly night: Float32Array;
  /** Times the dust of the settings: what it is easing through, and what the tables show. */
  private haze = 1;
  private hazeShown = 1;
  private readonly hazeCamera: MVec3 = [0, 0, 0];
  /** Brightness of level ground by the sun's cosine: the Earth's, and this air's. */
  private earthCurve: Float32Array | null = null;
  private curve: Float32Array | null = null;
  private readonly aerialLayout: GPUBindGroupLayout;
  private readonly compositeLayout: GPUBindGroupLayout;
  private targets: Targets | null = null;
  private curveMissed = false;
  private sceneColor: GPUTextureView | null = null;
  private sceneDepth: GPUTextureView | null = null;
  private aerialGroup: GPUBindGroup | null = null;
  private compositeGroup: GPUBindGroup | null = null;
  private logExposure = 0;
  private lastPrepare = -1;

  /** `turn` gives the rotation from the body's surface axes to the system's, in which the stars stand still. */
  constructor(device: GPUDevice, private readonly body: Body, private readonly turn: (time: number, out: MQuat) => MQuat, frameLayout: GPUBindGroupLayout, private readonly air: Air, trees: TreeShadowMap, relief: ReliefMap, precipitation: SkyWeather, shadow?: CloudField["shadow"]) {
    this.device = device;
    this.lightingWgsl = `${common}\n${shadow?.wgsl ?? NO_SHADOW_WGSL}\n${trees.wgsl}\n${relief.wgsl}\n${cloudSkySrc}\n${precipitation.wgsl}\n${groundWgsl(body)}\n${lightingSrc}`;
    this.uniforms = device.createBuffer({ label: "sky uniforms", size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const transmittance = this.table("sky transmittance", 256, 64);
    const multi = this.table("sky multiple scattering", 32, 32);
    const irradiance = this.table("sky irradiance", 64, 16);
    const surfaceSky = device.createTexture({ label: "sky at sea level", size: [SURFACE_SIZE, SURFACE_SIZE, SURFACE_SIZE], dimension: "3d", format: HDR_FORMAT, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING }).createView();
    this.tables = this.createTables(transmittance, multi, irradiance, surfaceSky);
    // Before any world is loaded, so these are the Earth's, which the exposure is tuned to.
    air.pack(this.data, AIR_AT);
    this.airShown = air.version;
    this.night = this.data.slice(NIGHT_AT, NIGHT_AT + 3);
    device.queue.writeBuffer(this.uniforms, 0, this.data);
    const encoder = device.createCommandEncoder();
    this.computeTables(encoder);
    device.queue.submit([encoder.finish()]);

    const stages = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const uniformEntry: GPUBindGroupLayoutEntry = { binding: 0, visibility: stages, buffer: {} };
    const samplerEntry: GPUBindGroupLayoutEntry = { binding: 1, visibility: stages, sampler: {} };
    const textureEntry = (binding: number, sampleType: GPUTextureSampleType = "float"): GPUBindGroupLayoutEntry =>
      ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType } });
    const lutEntry = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: stages, texture: {} });

    const [vw, vh] = VIEW_SIZE;
    this.viewTable = device.createTexture({ label: "sky view", size: [vw, vh], format: HDR_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }).createView();

    const shared = [{ binding: 0, resource: { buffer: this.uniforms } }, { binding: 1, resource: this.sampler }, { binding: 2, resource: transmittance }];
    const surfaceEntry: GPUBindGroupLayoutEntry = { binding: 4, visibility: stages, texture: { viewDimension: "3d" } };
    const cloudMap = shadow?.map ?? device.createTexture({ label: "sky no cloud shadow", size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
    // As large as the real one: see absent.ts.
    const cloudParams = shadow?.params ?? device.createBuffer({ label: "sky no cloud shadow", size: 1024, usage: GPUBufferUsage.UNIFORM });
    const skyMapModule = device.createShaderModule({ label: "sky map", code: `${bodyWgsl(body)}${common}\n${marchSrc}\n${shadow?.wgsl ?? NO_SHADOW_WGSL}\n${cloudSkySrc}\n${skyMapSrc}` });
    const cloudEntries = [{ binding: 5, resource: cloudMap }, { binding: 6, resource: { buffer: cloudParams } }];
    this.skyMap = this.createSkyMap(skyMapModule, [...shared, { binding: 3, resource: multi }], [{ binding: 4, resource: irradiance }, ...cloudEntries]);
    this.meter = this.createMeter(skyMapModule, [...shared.slice(0, 2), ...cloudEntries]);
    // Compute too: the cloud march lights itself with these bindings.
    this.lightingLayout = device.createBindGroupLayout({
      label: "sky lighting",
      entries: [
        uniformEntry, samplerEntry, lutEntry(2), lutEntry(3), surfaceEntry, lutEntry(5), { ...uniformEntry, binding: 6 },
        { binding: 7, visibility: stages, texture: { sampleType: "depth" as const, viewDimension: "2d-array" as const } },
        { binding: 8, visibility: stages, sampler: { type: "comparison" as const } },
        { ...uniformEntry, binding: 9 },
        lutEntry(10), { ...samplerEntry, binding: 11 },
        // The far forest's, declared in forest/light.wgsl.
        { binding: 12, visibility: stages, texture: { viewDimension: "3d" as const } },
        { binding: 13, visibility: stages, texture: { viewDimension: "2d-array" as const } },
        { ...uniformEntry, binding: 14 },
      ].map((entry) => ({ ...entry, visibility: stages | GPUShaderStage.COMPUTE }))
        // Ground weather, declared in lighting.wgsl: vertex stages only.
        .concat([
          ...[17, 18, 19].map((binding) => ({ binding, texture: { viewDimension: "cube" as const } })),
          { ...samplerEntry, binding: 20 },
        ].map((entry) => ({ ...entry, visibility: GPUShaderStage.VERTEX })))
        // The rain's parameters also serve the march's far rain and the rings on water.
        .concat({ ...uniformEntry, binding: 16, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT }),
    });
    this.lightingBindGroup = device.createBindGroup({
      layout: this.lightingLayout,
      entries: [...shared, { binding: 3, resource: irradiance }, { binding: 4, resource: surfaceSky },
        { binding: 5, resource: cloudMap }, { binding: 6, resource: { buffer: cloudParams } },
        { binding: 7, resource: trees.map },
        { binding: 8, resource: device.createSampler({ compare: "greater-equal", magFilter: "linear", minFilter: "linear" }) },
        { binding: 9, resource: { buffer: trees.params } },
        { binding: 10, resource: this.skyMap.view },
        { binding: 11, resource: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 16 }) },
        { binding: 12, resource: createForestTables(device) },
        { binding: 13, resource: relief.map },
        { binding: 14, resource: { buffer: relief.params } },
        { binding: 16, resource: { buffer: precipitation.buffer } },
        { binding: 17, resource: precipitation.weatherView },
        { binding: 18, resource: precipitation.climateView },
        { binding: 19, resource: precipitation.historyView },
        { binding: 20, resource: precipitation.sampler }],
    });
    // The sky's own passes render into the view table, so their group must not hold it.
    const commonLayout = device.createBindGroupLayout({ label: "sky common", entries: [uniformEntry, samplerEntry, lutEntry(2), lutEntry(3)] });
    this.commonGroup = device.createBindGroup({ layout: commonLayout, entries: [...shared, { binding: 3, resource: multi }] });

    this.aerialLayout = device.createBindGroupLayout({
      entries: [textureEntry(1), textureEntry(2, "depth"), textureEntry(18), { binding: 19, visibility: GPUShaderStage.FRAGMENT, buffer: {} }, { binding: 20, visibility: GPUShaderStage.FRAGMENT, sampler: {} }],
    });
    this.compositeLayout = device.createBindGroupLayout({
      entries: [textureEntry(0), textureEntry(1), textureEntry(2, "depth"), textureEntry(3), textureEntry(4),
        textureEntry(5), textureEntry(6), textureEntry(14), textureEntry(15), textureEntry(16),
        { binding: 17, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "cube" } }],
    });
    const uniformAt = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: GPUShaderStage.FRAGMENT, buffer: {} });
    this.shaftLayout = device.createBindGroupLayout({
      entries: [textureEntry(2, "depth"), textureEntry(7, "unfilterable-float"), textureEntry(8),
        { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } }, uniformAt(10), textureEntry(11), uniformAt(12)],
    });
    this.blurLayout = device.createBindGroupLayout({ entries: [textureEntry(13)] });
    this.shaftEntries = [
      { binding: 9, resource: relief.map }, { binding: 10, resource: { buffer: relief.params } },
      { binding: 11, resource: cloudMap }, { binding: 12, resource: { buffer: cloudParams } },
    ];
    this.noCloud = device.createTexture({ label: "sky no clouds", size: [1, 1], format: "r32float", usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
    this.noGlow = {
      map: device.createTexture({ label: "sky no city glow", size: [1, 1], format: "r16float", usage: GPUTextureUsage.TEXTURE_BINDING }).createView(),
      params: device.createBuffer({ label: "sky no city glow", size: 64, usage: GPUBufferUsage.UNIFORM }),
    };
    this.galaxy = new Galaxy(device);
    this.hazeLayout = device.createBindGroupLayout({ entries: [textureEntry(2, "depth"), textureEntry(7, "unfilterable-float"), textureEntry(8)] });
    const noneLayout = device.createBindGroupLayout({ entries: [] });

    const atmosphere = device.createShaderModule({ label: "sky atmosphere", code: `${bodyWgsl(body)}${frameShader}\n${common}\n${marchSrc}\n${shadow?.wgsl ?? NO_SHADOW_WGSL}\n${relief.wgsl}\n${CityGlow.wgsl}\n${galaxyWgsl}${atmosphereSrc}\n${shaftSrc}\n${ballsSrc}\n${meteorsSrc.replace("${MOST}", METEORS.toString())}` });
    this.composing = { module: atmosphere, layouts: [frameLayout, commonLayout, this.compositeLayout] };
    const atmospherePipeline = (entryPoint: string, group2: GPUBindGroupLayout, formats: GPUTextureFormat[], constants?: Record<string, number>): GPURenderPipeline =>
      device.createRenderPipeline({
        label: entryPoint,
        layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, commonLayout, group2] }),
        vertex: { module: atmosphere, entryPoint: "sky_fullscreen" },
        fragment: { module: atmosphere, entryPoint, constants, targets: formats.map((format) => ({ format })) },
      });
    this.viewPipeline = atmospherePipeline("sky_viewTable", noneLayout, [HDR_FORMAT]);
    this.emptyGroup = device.createBindGroup({ layout: noneLayout, entries: [] });
    this.aerialPipeline = atmospherePipeline("sky_aerialHalf", this.aerialLayout, [HDR_FORMAT, HDR_FORMAT]);
    this.hazePipeline = atmospherePipeline("sky_cloudHaze", this.hazeLayout, [HDR_FORMAT, "rg16float"]);
    this.shaftPipelines = {
      clear: atmospherePipeline("sky_shafts", this.shaftLayout, [HDR_FORMAT]),
      clouded: atmospherePipeline("sky_shafts", this.shaftLayout, [HDR_FORMAT], { sky_CLOUDS: 1 }),
      blur: atmospherePipeline("sky_shaftsBlur", this.blurLayout, [HDR_FORMAT]),
    };
    this.compositePipeline = atmospherePipeline("sky_composite", this.compositeLayout, [HDR_FORMAT]);
    this.cloudCompositePipeline = atmospherePipeline("sky_composite", this.compositeLayout, [HDR_FORMAT], { sky_CLOUDS: 1 });
  }

  private get plain(): PlainSky {
    return (this.made ??= new PlainSky(this.device));
  }

  /** What the finished image is to be multiplied by before tone mapping. */
  get exposure(): number {
    return this.data[20];
  }

  /** Eases on from another world's. */
  set exposure(exposure: number) {
    this.logExposure = Math.log(exposure);
  }

  /**
   * `ground` tells of the air on the ground around the camera. With `plain` no sky
   * will be shown, and only what lights the scene is kept up.
   */
  prepare(encoder: GPUCommandEncoder, frameBindGroup: GPUBindGroup, view: ViewState, ground: GroundAir, light: MainLight, plain = false): void {
    this.readCurve(encoder);
    this.readMeter();
    const altitude = (view.altitudeSea ?? Math.hypot(view.surfacePos[0], view.surfacePos[1], view.surfacePos[2]) - this.body.radius) - airFloor(this.body);
    const { settings } = this.air;
    this.easeHaze(view, altitude, ground);
    const renewed = this.airShown !== this.air.version || Math.abs(this.haze / this.hazeShown - 1) > HAZE_STEP;
    if (renewed) {
      this.airShown = this.air.version;
      this.hazeShown = this.haze;
      this.air.pack(this.data, AIR_AT, this.haze);
      this.night.set(this.data.subarray(NIGHT_AT, NIGHT_AT + 3));
      this.mapBuilt = -Infinity;
    }
    this.writeUniforms(view, light);
    const muSun = (view.surfacePos[0] * this.data[0] + view.surfacePos[1] * this.data[1] + view.surfacePos[2] * this.data[2]) / Math.hypot(...view.surfacePos);
    this.data[SHAFTS_AT] = settings.shafts && settings.density + settings.dust > 0 && altitude < SHAFT_CEILING && muSun > SHAFT_DARK ? 1 : 0;
    this.data[SHAFTS_AT + 1] = (performance.now() / 1000) % 3600;
    this.data[SHAFTS_AT + 2] = REDUCED.matches ? 0 : 1;
    this.data[SHAFTS_AT + 3] = this.aurora?.on ? 1 : 0;
    this.data[LIGHT_AT + 3] = this.cityGlow?.on ? 1 : 0;
    this.galaxy.prepare(encoder);
    const rebuild = altitude < MAP_CEILING && this.frameSkyMap(view, altitude);
    this.device.queue.writeBuffer(this.uniforms, 0, this.data);
    if (renewed) this.computeTables(encoder);
    if (rebuild) this.drawSkyMap(encoder);
    if (plain || altitude >= VIEW_TABLE_CEILING * this.air.settings.height) return;
    const pass = this.pass(encoder, this.viewTable);
    pass.setPipeline(this.viewPipeline);
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, this.commonGroup);
    pass.setBindGroup(2, this.emptyGroup);
    pass.draw(3);
    pass.end();
  }

  /**
   * The finished image, in linear light and not yet exposed. `overlay` draws its parts into it;
   * `glow` then adds to it what should bloom. With `plain` there is no air and no
   * sky: the scene and its clouds stand before one colour.
   */
  composite(targets: FrameTargets, scene: { color: GPUTextureView; depth: GPUTextureView }, perf: Profiler, clouds?: CloudLayer, overlay?: (part: Part) => void, glow?: (color: GPUTextureView) => void, plain = false): GPUTextureView {
    const { encoder, frameBindGroup } = targets;
    const own = this.resize(targets.width, targets.height);
    const { aurora } = this;
    const again = (): GPURenderPassEncoder => encoder.beginRenderPass({ colorAttachments: [{ view: own.colorView, loadOp: "load", storeOp: "store" }] });
    if (plain) {
      perf.stage("sky composite");
      const pass = this.pass(encoder, own.colorView);
      this.plain.draw(pass, scene.color, clouds?.color, this.exposure);
      // The overlays bind what they need themselves; the balls, which do not, are the sky's.
      perf.parts(pass, again, () => {}, (part) => overlay?.(part));
      glow?.(own.colorView);
      return own.colorView;
    }
    if (scene.color !== this.sceneColor || scene.depth !== this.sceneDepth || (clouds?.color ?? null) !== this.cloudColor || (aurora?.front ?? null) !== this.auroraShown || !this.aerialGroup) {
      this.auroraShown = aurora?.front ?? null;
      const city = this.cityGlow ?? this.noGlow;
      this.cloudColor = clouds?.color ?? null;
      this.hazeGroup = clouds
        ? this.device.createBindGroup({
          layout: this.hazeLayout,
          entries: [{ binding: 2, resource: scene.depth }, { binding: 7, resource: clouds.distance }, { binding: 8, resource: clouds.color }],
        })
        : null;
      this.sceneColor = scene.color;
      this.sceneDepth = scene.depth;
      this.aerialGroup = this.device.createBindGroup({
        layout: this.aerialLayout,
        entries: [
          { binding: 1, resource: scene.color }, { binding: 2, resource: scene.depth },
          { binding: 18, resource: city.map }, { binding: 19, resource: { buffer: city.params } }, { binding: 20, resource: this.cityGlow?.sampler ?? this.sampler },
        ],
      });
      this.compositeGroup = this.device.createBindGroup({
        layout: this.compositeLayout,
        entries: [
          { binding: 0, resource: this.viewTable },
          { binding: 1, resource: scene.color },
          { binding: 2, resource: scene.depth },
          { binding: 3, resource: own.apLightView },
          { binding: 4, resource: own.apTransView },
          { binding: 5, resource: own.cloudHazedView },
          { binding: 6, resource: own.cloudSpanView },
          { binding: 14, resource: own.shaftViews[1] },
          // Black without auroras.
          { binding: 15, resource: aurora?.front ?? this.noGlow.map },
          { binding: 16, resource: aurora?.behind ?? this.noGlow.map },
          { binding: 17, resource: this.galaxy.map },
        ],
      });
      this.shaftGroup = this.device.createBindGroup({
        layout: this.shaftLayout,
        entries: [
          { binding: 2, resource: scene.depth }, { binding: 7, resource: clouds?.distance ?? this.noCloud },
          // Without clouds nothing reads it.
          { binding: 8, resource: clouds?.color ?? own.apLightView }, ...this.shaftEntries,
        ],
      });
      this.blurGroup = this.device.createBindGroup({ layout: this.blurLayout, entries: [{ binding: 13, resource: own.shaftViews[0] }] });
    }

    perf.stage("aerial perspective");
    const aerial = this.pass(encoder, own.apLightView, own.apTransView);
    aerial.setPipeline(this.aerialPipeline);
    aerial.setBindGroup(0, frameBindGroup);
    aerial.setBindGroup(1, this.commonGroup);
    aerial.setBindGroup(2, this.aerialGroup);
    aerial.draw(3);
    aerial.end();

    if (this.hazeGroup) {
      perf.stage("cloud haze");
      const haze = this.pass(encoder, own.cloudHazedView, own.cloudSpanView);
      haze.setPipeline(this.hazePipeline);
      haze.setBindGroup(0, frameBindGroup);
      haze.setBindGroup(1, this.commonGroup);
      haze.setBindGroup(2, this.hazeGroup);
      haze.draw(3);
      haze.end();
    }

    if (this.data[SHAFTS_AT] === 1) {
      const { clear, clouded, blur } = this.shaftPipelines;
      for (const [stage, view, pipeline, group] of [
        ["shaft march", own.shaftViews[0], this.hazeGroup ? clouded : clear, this.shaftGroup!],
        ["shaft blur", own.shaftViews[1], blur, this.blurGroup!],
      ] as const) {
        perf.stage(stage);
        const pass = this.pass(encoder, view);
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, frameBindGroup);
        pass.setBindGroup(1, this.commonGroup);
        pass.setBindGroup(2, group);
        pass.draw(3);
        pass.end();
      }
    }

    perf.stage("sky composite");
    const sky = this.pass(encoder, own.colorView);
    sky.setPipeline(this.hazeGroup ? this.cloudCompositePipeline : this.compositePipeline);
    const setup = (pass: GPURenderPassEncoder): void => {
      pass.setBindGroup(0, frameBindGroup);
      pass.setBindGroup(1, this.commonGroup);
      pass.setBindGroup(2, this.compositeGroup!);
    };
    setup(sky);
    sky.draw(3);
    perf.parts(sky, again, setup, (part) => overlay?.(part));
    glow?.(own.colorView);
    return own.colorView;
  }

  private createMeter(module: GPUShaderModule, entries: GPUBindGroupEntry[]): Meter {
    const device = this.device;
    const visibility = GPUShaderStage.COMPUTE;
    // Its own layout: without clouds the shader leaves some of these out.
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility, buffer: {} }, { binding: 1, visibility, sampler: {} }, { binding: 5, visibility, texture: {} },
        { binding: 6, visibility, buffer: {} }, { binding: 9, visibility, buffer: { type: "storage" } },
      ],
    });
    const result = device.createBuffer({ label: "sky meter", size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    return {
      pipeline: device.createComputePipeline({
        label: "sky_meter", layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: "sky_meter" },
      }),
      group: device.createBindGroup({ layout, entries: [...entries, { binding: 9, resource: { buffer: result } }] }),
      result,
      readback: device.createBuffer({ label: "sky meter readback", size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      state: "idle",
    };
  }

  /** Maps the last frame's copy, which has been submitted by now. */
  private readMeter(): void {
    const { meter } = this;
    if (meter.state !== "copied") return;
    meter.state = "mapping";
    meter.readback.mapAsync(GPUMapMode.READ).then(() => {
      this.metered = new Float32Array(meter.readback.getMappedRange())[0];
      meter.readback.unmap();
      meter.state = "idle";
    }, () => {
      // Only a lost device rejects, and main reports that.
    });
  }

  private createSkyMap(module: GPUShaderModule, common: GPUBindGroupEntry[], lit: GPUBindGroupEntry[]): SkyMap {
    const device = this.device;
    const pipeline = (entryPoint: string): GPURenderPipeline => device.createRenderPipeline({
      label: entryPoint,
      layout: "auto",
      vertex: { module, entryPoint: "sky_fullscreen" },
      fragment: { module, entryPoint, targets: [{ format: HDR_FORMAT }] },
    });
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const mipLevelCount = Math.log2(MAP_SIZE) + 1;
    const map = device.createTexture({ label: "sky map", size: [MAP_SIZE, MAP_SIZE], format: HDR_FORMAT, usage, mipLevelCount });
    const strip = device.createTexture({ label: "sky map strip", size: STRIP_SIZE, format: HDR_FORMAT, usage }).createView();
    const levels = Array.from({ length: mipLevelCount }, (_, i) => map.createView({ baseMipLevel: i, mipLevelCount: 1 }));
    const step = (target: GPUTextureView, p: GPURenderPipeline, entries: GPUBindGroupEntry[]): MapStep =>
      ({ target, pipeline: p, group: device.createBindGroup({ layout: p.getBindGroupLayout(0), entries }) });
    const mip = pipeline("sky_mapMip");
    return {
      view: map.createView(),
      steps: [
        step(strip, pipeline("sky_mapStrip"), common),
        step(levels[0], pipeline("sky_map"), [...common.slice(0, 3), ...lit, { binding: 7, resource: strip }]),
        ...levels.slice(1).map((target, i) => step(target, mip, [{ binding: 1, resource: this.sampler }, { binding: 8, resource: levels[i] }])),
      ],
    };
  }

  /** Writes the sky map's uniforms when it is out of date, and says whether it was. */
  private frameSkyMap(view: ViewState, altitude: number): boolean {
    const data = this.data;
    const p = view.surfacePos;
    const last = this.mapSun;
    const at = this.mapCamera;
    const now = performance.now();
    if (now - this.mapBuilt < MAP_AGE_MS
      && data[0] * last[0] + data[1] * last[1] + data[2] * last[2] > MAP_SUN_STEP
      && Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) < MAP_CAMERA_STEP) return false;
    this.mapBuilt = now;
    for (let i = 0; i < 3; i++) {
      last[i] = data[i];
      at[i] = p[i];
    }
    const radius = Math.hypot(p[0], p[1], p[2]) || 1;
    const ux = p[0] / radius, uy = p[1] / radius, uz = p[2] / radius;
    // The last x axis, levelled: any tangent will do, as long as it does not jump.
    const along = data[24] * ux + data[25] * uy + data[26] * uz;
    let x = data[24] - ux * along, y = data[25] - uy * along, z = data[26] - uz * along;
    if (Math.hypot(x, y, z) < 0.1) [x, y, z] = Math.abs(ux) < 0.9 ? [1 - ux * ux, -ux * uy, -ux * uz] : [-uy * ux, 1 - uy * uy, -uy * uz];
    const length = Math.hypot(x, y, z);
    data[24] = x / length;
    data[25] = y / length;
    data[26] = z / length;
    data[27] = data[0] * ux + data[1] * uy + data[2] * uz;
    data[28] = ux;
    data[29] = uy;
    data[30] = uz;
    data[31] = altitude;
    return true;
  }

  private drawSkyMap(encoder: GPUCommandEncoder): void {
    for (const { target, pipeline, group } of this.skyMap.steps) this.fullscreen(encoder, target, pipeline, group);
    const { meter } = this;
    if (meter.state !== "idle") return;
    const pass = encoder.beginComputePass();
    pass.setPipeline(meter.pipeline);
    pass.setBindGroup(0, meter.group);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(meter.result, 0, meter.readback, 0, 4);
    meter.state = "copied";
  }

  private pass(encoder: GPUCommandEncoder, view: GPUTextureView, second?: GPUTextureView): GPURenderPassEncoder {
    const colorAttachments: GPURenderPassColorAttachment[] = [{ view, loadOp: "clear", storeOp: "store" }];
    if (second) colorAttachments.push({ view: second, loadOp: "clear", storeOp: "store" });
    return encoder.beginRenderPass({ colorAttachments });
  }

  private fullscreen(encoder: GPUCommandEncoder, view: GPUTextureView, pipeline: GPURenderPipeline, group: GPUBindGroup): void {
    const pass = this.pass(encoder, view);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  }

  private table(label: string, width: number, height: number): GPUTextureView {
    return this.device.createTexture({ label, size: [width, height], format: HDR_FORMAT, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING }).createView();
  }

  private createTables(transmittance: GPUTextureView, multi: GPUTextureView, irradiance: GPUTextureView, surfaceSky: GPUTextureView): Tables {
    const device = this.device;
    const module = device.createShaderModule({ label: "sky tables", code: `${bodyWgsl(this.body)}${common}\n${marchSrc}\n${lutSrc}` });
    const result = device.createBuffer({ label: "sky curve", size: CURVE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const readback = device.createBuffer({ label: "sky curve readback", size: CURVE * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const step = (entryPoint: string, size: readonly [number, number, number], entries: GPUBindGroupEntry[]): Tables["steps"][number] => {
      const pipeline = device.createComputePipeline({ label: entryPoint, layout: "auto", compute: { module, entryPoint } });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [...entries, { binding: 5, resource: { buffer: this.uniforms } }],
      });
      return { pipeline, group, size };
    };
    const sampled = [{ binding: 0, resource: this.sampler }, { binding: 1, resource: transmittance }];
    const lit = [...sampled, { binding: 2, resource: multi }];
    const cube = SURFACE_SIZE / 4;
    return {
      steps: [
        step("sky_computeTransmittance", [32, 8, 1], [{ binding: 3, resource: transmittance }]),
        step("sky_computeMulti", [4, 4, 1], [...sampled, { binding: 3, resource: multi }]),
        step("sky_computeIrradiance", [8, 2, 1], [...lit, { binding: 3, resource: irradiance }]),
        step("sky_computeSurfaceSky", [cube, cube, cube], [...lit, { binding: 4, resource: surfaceSky }]),
        step("sky_computeCurve", [1, 1, 1], [...sampled, { binding: 2, resource: irradiance }, { binding: 6, resource: { buffer: result } }]),
      ],
      result,
      readback,
      state: "idle",
    };
  }

  /** The uniforms must hold the air already. */
  private computeTables(encoder: GPUCommandEncoder): void {
    const { tables } = this;
    for (const { pipeline, group, size } of tables.steps) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(...size);
      pass.end();
    }
    if (tables.state === "idle") tables.state = "stale";
    else this.curveMissed = true;
  }

  /** Copies the brightness curve one frame, and maps it the next. */
  private readCurve(encoder: GPUCommandEncoder): void {
    const { tables } = this;
    if (tables.state === "idle" && this.curveMissed) {
      this.curveMissed = false;
      tables.state = "stale";
    }
    if (tables.state === "stale") {
      encoder.copyBufferToBuffer(tables.result, 0, tables.readback, 0, CURVE * 4);
      tables.state = "copied";
      return;
    }
    if (tables.state !== "copied") return;
    tables.state = "mapping";
    tables.readback.mapAsync(GPUMapMode.READ).then(() => {
      const curve = new Float32Array(tables.readback.getMappedRange().slice(0));
      tables.readback.unmap();
      this.earthCurve ??= curve;
      this.curve = curve;
      tables.state = "idle";
    }, () => {
      // Only a lost device rejects, and main reports that.
    });
  }

  /** How much darker level ground is than on the Earth under the same sun; 1 for the same. */
  private dimming(muSun: number): number {
    if (!this.curve || !this.earthCurve) return 1;
    const at = Math.min(CURVE - 1.001, Math.max(0, (muSun * 0.5 + 0.5) * (CURVE - 1)));
    const i = Math.floor(at);
    const value = (curve: Float32Array): number => mix(curve[i], curve[i + 1], at - i) + 0.05;
    return value(this.earthCurve) / value(this.curve);
  }

  private resize(width: number, height: number): Targets {
    const old = this.targets;
    if (old && old.width === width && old.height === height) return old;
    if (old) for (const texture of [old.color, old.apLight, old.apTrans, old.cloudHazed, old.cloudSpan, ...old.shafts]) texture.destroy();
    this.aerialGroup = null;

    const device = this.device;
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const make = (label: string, w: number, h: number, mipLevelCount = 1, format = HDR_FORMAT): GPUTexture =>
      device.createTexture({ label, size: [w, h], format, usage, mipLevelCount });
    const hw = Math.ceil(width / 2);
    const hh = Math.ceil(height / 2);
    const color = make("sky hdr", width, height);
    const apLight = make("sky aerial light", hw, hh);
    const apTrans = make("sky aerial transmittance", hw, hh);
    const cloudHazed = make("sky hazed clouds", hw, hh);
    const cloudSpan = make("sky cloud span", hw, hh, 1, "rg16float");
    const shafts = [make("sky shafts raw", hw, hh), make("sky shafts", hw, hh)] as const;

    return (this.targets = {
      width,
      height,
      color,
      colorView: color.createView(),
      apLight,
      apLightView: apLight.createView(),
      apTrans,
      apTransView: apTrans.createView(),
      cloudHazed,
      cloudHazedView: cloudHazed.createView(),
      cloudSpan,
      cloudSpanView: cloudSpan.createView(),
      shafts,
      shaftViews: [shafts[0].createView(), shafts[1].createView()],
    });
  }

  private writeUniforms(view: ViewState, light: MainLight): void {
    const data = this.data;
    const { surfacePos: s, sunOffset: o } = view;
    const sunDistance = Math.hypot(o[0], o[1], o[2]) || AU;
    const px = o[0] + s[0], py = o[1] + s[1], pz = o[2] + s[2];
    const planetSun = Math.hypot(px, py, pz) || 1;
    data[0] = px / planetSun;
    data[1] = py / planetSun;
    data[2] = pz / planetSun;
    const alpha = Math.asin(Math.min(1, SUN.radius / sunDistance));
    data[3] = alpha;
    data[4] = o[0] / sunDistance;
    data[5] = o[1] / sunDistance;
    data[6] = o[2] / sunDistance;
    data[7] = sunDistance;
    // Surface axes to the star field's, as a mat3x3f with padded columns.
    this.turn(view.time, rotation);
    for (let i = 0; i < 3; i++) data.set(rotate(rotation, AXES[i], column), 8 + i * 4);
    data[20] = this.adapt(view, data[0], data[1], data[2], alpha, light.eclipse);
    // From here on the main light's direction: the sun's, or a moon's from the camera.
    if (!light.isSun) {
      const [x, y, z] = light.offset;
      const far = Math.hypot(x, y, z);
      data[0] = x / far;
      data[1] = y / far;
      data[2] = z / far;
    }
    data.set(light.ground, LIGHT_AT);
    data.set(light.air, LIGHT_AT + 4);
    data.set(light.occluder, LIGHT_AT + 8);
    data.set(light.umbra, LIGHT_AT + 12);
    for (let i = 0; i < 3; i++) data[NIGHT_AT + i] = this.night[i] * light.night + (this.aurora?.ambient[i] ?? 0);
  }

  /** Moves the haze towards what the surroundings call for; call before `adapt` marks the frame's time. */
  private easeHaze(view: ViewState, altitude: number, ground: GroundAir): void {
    const p = view.surfacePos;
    const last = this.hazeCamera;
    const jumped = this.lastPrepare < 0 || Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) > HAZE_JUMP;
    for (let i = 0; i < 3; i++) last[i] = p[i];
    // A sky without clouds has no water in it.
    const wet = this.air.settings.clouds;
    const grown = wet ? Math.min(HAZE_MOST, 0.8 * (1.001 - ground.humidity) ** -0.7) : 1;
    const target = mix(grown, 1, smoothstep(...HAZE_FADE, altitude));
    const share = jumped ? 1 : 1 - Math.exp((this.lastPrepare - performance.now()) / 1000 / HAZE_SECONDS);
    this.haze = mix(this.haze, target, share);
    const { data } = this;
    const fog = wet ? FOG_THICK * ground.fog ** 2 * (1 - smoothstep(...FOG_FADE, altitude - ground.low)) : 0;
    data[FOG_AT] = mix(data[FOG_AT], fog, share);
    // So little is not worth its cost.
    if (fog === 0 && data[FOG_AT] < 1e-6) data[FOG_AT] = 0;
    data[FOG_AT + 1] = mix(data[FOG_AT + 1], ground.low, share);
    data[FOG_AT + 2] = mix(data[FOG_AT + 2], FOG_HEIGHT + FOG_SLOPE * (ground.height - ground.low), share);
    data[FOG_AT + 3] = 1 - 0.8 * ground.cover;
  }

  /** Exposure from where the camera and sun are; no image readback. */
  private adapt(view: ViewState, sx: number, sy: number, sz: number, alpha: number, eclipse: number): number {
    const p = view.surfacePos;
    const radius = Math.hypot(p[0], p[1], p[2]) || 1;
    const { body } = this;
    const height = radius - body.radius - levelHeight(body, normalize(p, column));
    // A small moon is seen whole from a tenth as high.
    const altitude = body.axes ? 10 * height : height;
    const [ux, uy, uz] = upAt(body, p, column);
    const muSun = ux * sx + uy * sy + uz * sz;
    // From over the night of a bare world, sunlit land in view counts as if it lay below: else it would be all white.
    const muLit = body.sea ? muSun : sunOnView(muSun, [ux, uy, uz], [sx, sy, sz], view, radius, Math.max(0, view.altitudeGround ?? height));
    const day = smoothstep(-0.18, 0.2, muLit);
    // Above the cloud tops, leave headroom so their shape shows.
    const above = this.body.arid ? 0 : smoothstep(2_000, 10_000, altitude);
    const used = USED * Math.log(this.dimming(muLit)) * (1 - smoothstep(10_000, 60_000, altitude));
    const clouded = OVERCAST_USED * Math.log(Math.max(1, OVERCAST / this.metered)) * day * (1 - above);
    // The eye opens as an eclipse closes, though never as far as at night.
    const eclipsed = 2 * smoothstep(0.6, 1, eclipse) * day;
    const ground = mix(Math.log(10), mix(Math.log(1.1), Math.log(0.7), above), day) + used + clouded + eclipsed;
    // It opens for ground as dark as a small moon's, too.
    const dark = body.moonlet ? DARK_GROUND : 0;
    // From space the lit planet and sun dominate; lift only on the close night side.
    const nightSide = smoothstep(0, 0.5, -muLit) * (1 - smoothstep(1, 4, height / body.radius));
    const space = mix(Math.log(0.65), Math.log(4), nightSide);
    // Further from the sun it opens for most of what is missing.
    const o = view.sunOffset;
    // The poles never see a high sun; from far off the whole ball is in view.
    const low = this.body.arid ? USED * Math.log(LOW_SUN / Math.min(LOW_SUN, Math.max(0.12, muLit))) * day * (1 - smoothstep(300_000, 3_000_000, altitude)) : 0;
    const far = low + mix(USED, 1, smoothstep(20_000, 300_000, altitude)) * 2 * Math.log(Math.hypot(o[0], o[1], o[2]) / AU);
    let target = mix(ground, space, smoothstep(20_000, 300_000, altitude)) + far + dark;

    const facing = dot(rotate(view.orientation, AHEAD, probe), o) / (Math.hypot(o[0], o[1], o[2]) || 1);
    const off = Math.acos(Math.max(-1, Math.min(1, facing)));
    const inView = 1 - smoothstep(0, view.fovY, off - alpha);
    // Nor do clouds or trees stand before a setting sun: it closes against the glow around it.
    if (this.body.arid) target -= GLARE * (1 - smoothstep(0, 0.9, off)) * (1 - smoothstep(0.05, 0.4, muSun)) * smoothstep(-0.25, -0.05, muSun) * (1 - smoothstep(20_000, 60_000, altitude));
    target = mix(target, Math.log(0.0007), smoothstep(0.03, 0.3, alpha) * inView);

    const now = performance.now();
    const dt = (now - this.lastPrepare) / 1000;
    this.logExposure = this.lastPrepare < 0 ? target : mix(this.logExposure, target, 1 - Math.exp(-dt * 2.5));
    this.lastPrepare = now;
    return Math.exp(this.logExposure);
  }
}

/**
 * Sine of the sun's height where it stands highest over the ground in view, at least `mu`, that
 * below the camera. `above` is the camera's height over the ground, `radius` from the centre;
 * `up` and `sun` are unit vectors.
 */
function sunOnView(mu: number, up: Vec3, sun: Vec3, { orientation, fovY }: ViewState, radius: number, above: number): number {
  const ground = radius - above;
  const reach = Math.tan(fovY / 2);
  let most = mu;
  for (let y = -1; y <= 1; y += 0.4) {
    for (let x = -1.8; x <= 1.8; x += 0.45) {
      const ray = normalize(rotate(orientation, set(x * reach, y * reach, -1, probe), probe), probe);
      const along = -dot(ray, up) * radius;
      const apart = Math.sqrt(Math.max(0, radius * radius - along * along));
      // Past the edge of the world it takes that, which may be a thin crescent.
      if (along <= 0 || apart > 1.15 * ground) continue;
      const far = along - Math.sqrt(Math.max(0, ground * ground - apart * apart));
      most = Math.max(most, (mu * radius + far * dot(ray, sun)) / Math.max(ground, apart));
    }
  }
  return most;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const;
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");
const rotation: MQuat = [0, 0, 0, 1];
const column: MVec3 = [0, 0, 0];
const AHEAD: Vec3 = [0, 0, -1];
const probe: MVec3 = [0, 0, 0];
