/**
 * Shared contracts. Units are metres, seconds and radians.
 *
 * CPU positions are 64-bit. Nothing larger than a camera-relative offset may be
 * sent to the GPU as a position: f32 has 0.5 m steps at the planet's radius.
 *
 * All rendering uses SURFACE axes (they turn with the planet) with the camera
 * at the origin.
 */
export type Vec3 = readonly [number, number, number];
/** Unit quaternion, x y z w. */
export type Quat = readonly [number, number, number, number];

/**
 * surface: planet-centred, turns with the planet.
 * planet:  planet-centred, does not turn.
 * system:  sun-centred, does not turn.
 */
export type FrameId = "surface" | "planet" | "system";

export const SUN = { radius: 696_000_000 } as const;
export const AU = 149_597_870_700;
export const LIGHT_SPEED = 299_792_458;

/** Everything a renderer or the HUD may know about the viewer this frame. */
export interface ViewState {
  /** Simulation time in seconds. */
  readonly time: number;
  /** Seconds that have run by: `time` without the jumps of setting the clock. */
  readonly weatherTime: number;
  readonly frame: FrameId;
  /** Camera position in each frame. */
  readonly surfacePos: Vec3;
  readonly planetPos: Vec3;
  readonly systemPos: Vec3;
  /** Rotates camera space (-z forward, +y up) into surface axes. */
  readonly orientation: Quat;
  /** Vertical field of view. */
  readonly fovY: number;
  /** Camera to sun centre, in surface axes, metres. */
  readonly sunOffset: Vec3;
  /** Speed relative to `frame`, m/s. */
  readonly speed: number;
  /** Above sea level, or without a sea above the body's smooth shape. Null outside the sphere of influence. */
  readonly altitudeSea: number | null;
  readonly altitudeGround: number | null;
  /** Shift is held, which makes flying, walking and swimming faster. */
  readonly boost: boolean;
  readonly walking: boolean;
  /** Afloat in walk mode. */
  readonly swimming: boolean;
}

/** Metres below a bridge deck from which a point still counts as on it: less than the deck is deep. */
export const DECK_STEP = 0.8;

/** CPU terrain. Must match the GPU height producer; used by collision. */
export interface HeightField {
  /** Height above sea level at a unit direction in surface axes. */
  heightAt(dir: Vec3): number;
  /** Surface of a river or lake above sea level, or -Infinity where there is none. */
  waterAt?(dir: Vec3): number;
  /** Surface of a bridge deck above sea level, or -Infinity where there is none. */
  deckAt?(dir: Vec3): number;
}

/** Quadtree address on a cube face. Children of (x, y) are (2x+i, 2y+j). */
export interface TileId {
  readonly face: 0 | 1 | 2 | 3 | 4 | 5;
  readonly level: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Cube faces: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z. With u, v in [-1, 1] the
 * unnormalised direction is axis + u * FACE_U + v * FACE_V. FACE_U x FACE_V
 * points outward on every face.
 */
export const FACE_AXIS: readonly Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
export const FACE_U: readonly Vec3[] = [[0, 1, 0], [0, 0, 1], [0, 0, 1], [1, 0, 0], [1, 0, 0], [0, 1, 0]];
export const FACE_V: readonly Vec3[] = [[0, 0, 1], [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0]];

/** Grid quads per tile side. */
export const TILE_QUADS = 64;
/** Height texels per side: one sample per vertex plus a 2-texel border. */
export const TILE_TEXELS = TILE_QUADS + 1 + 4;
/** Samples of albedo, normal and cover per mesh quad side. */
export const TILE_SPLIT = 4;
/** Texels per side of those: their samples plus a 2-texel border. */
export const TILE_FINE_TEXELS = TILE_QUADS * TILE_SPLIT + 1 + 4;
export const MAX_LEVEL = 18;

/**
 * Array textures with one tile per layer; layer index = cache slot. `height` is
 * TILE_TEXELS wide, the others TILE_FINE_TEXELS.
 */
export interface TileTextures {
  /** rg32float: r = height, g = the parent mesh's height, for blending. */
  readonly height: GPUTexture;
  /** rgba8unorm: rgb = linear albedo, a = roughness. */
  readonly albedo: GPUTexture;
  /** rgba8snorm: xyz = normal in surface axes, a = linear crown red times 4. */
  readonly normal: GPUTexture;
  /**
   * rgba8unorm: r = share of the ground under crowns, g = linear crown green
   * times 4, b = sand above one half, gravel below; a = cracked ground above one
   * half, litter and moss below. Coarse tiles hold the average crown cover.
   */
  readonly cover: GPUTexture;
}

/** Records compute work that fills one cache slot. */
export interface TileProducer {
  produce(encoder: GPUCommandEncoder, tile: TileId, slot: number, out: TileTextures): void;
  /** Buffers it holds that grow with use. */
  readonly gpuBytes?: number;
}

export const HDR_FORMAT: GPUTextureFormat = "rgba16float";
/** Reversed: 1 at the near plane, 0 at infinity. Compare "greater", clear to 0. */
export const DEPTH_FORMAT: GPUTextureFormat = "depth32float";
/** Samples a pixel of the scene pass; every pipeline that draws in it takes this count. */
export const SCENE_SAMPLES = 4;

/**
 * Bytes of `struct Frame` (frame.wgsl), group 0, binding 0 in every render pipeline.
 */
export const FRAME_UNIFORM_SIZE = 176;

/**
 * Ocean, after Bruneton, Neyret and Holzschuch 2010, "Real-time Realistic Ocean
 * Lighting using Seamless Transitions from Geometry to BRDF". Water is part of
 * the terrain mesh: where terrain is below 0 the terrain shader draws sea level
 * plus waves. Each wavelength is drawn as geometry near the camera, as normals
 * further out, and as slope variance (a wider reflection) once it is smaller
 * than a pixel.
 *
 * `OceanSurface.wgsl` declares its bindings in group 3 and prefixes every
 * global name with `ocean_`. With its override `ocean_WAKE` the sea also shows
 * the wakes of hulls, and `ocean_inHull(offset)` says where a hull keeps it out.
 * `offset` is camera to sea level point, in metres, surface axes. `depth` is the
 * water depth, positive, in metres; waves shrink to nothing at the shoreline.
 *
 * // Vertex stage. Depends only on its arguments, so tiles meet without cracks.
 * fn ocean_displace(offset: vec3f, vertical: vec3f, distance: f32, depth: f32) -> vec3f
 *
 * struct ocean_Surface {
 *   normal: vec3f,    // surface axes, unit length
 *   wind: vec3f,      // unit axis of the local wind, perpendicular to vertical
 *   variance: vec2f,  // slope variance the normal does not resolve, along and across the wind
 *   foam: f32,        // 0 to 1
 * }
 * // Fragment stage. `dx`, `dy` are the screen derivatives of `offset`, taken by
 * // the caller in uniform control flow.
 * fn ocean_surface(offset: vec3f, vertical: vec3f, dx: vec3f, dy: vec3f, depth: f32) -> ocean_Surface
 *
 * Sky's lightingWgsl also defines:
 * fn shade_water(normal: vec3f, vertical: vec3f, wind: vec3f, variance: vec2f, foam: f32, depth: f32, offset: vec3f) -> vec3f
 */
export interface OceanSurface {
  readonly wgsl: string;
  readonly layout: GPUBindGroupLayout;
  readonly bindGroup: GPUBindGroup;
  /** Wave height at the camera above sea level, a few frames old. 0 over land or high up. */
  readonly heightAtCamera: number;
  /** No wave rises or falls further than this from sea level, in metres. */
  readonly maxHeight: number;
  /** Hulls are in the water and in sight: draw it with `ocean_WAKE` set, which adds their wakes. */
  readonly hulls: boolean;
  /**
   * Height of the camera over the level of the nearest lake, Infinity without one. Waves are
   * simulated near it as near the sea.
   */
  lakeBelow: number;
}

/** Clouds exist only between these heights above sea level, in metres. */
export const CLOUDS = { base: 1_200, top: 9_000 } as const;

/**
 * Where clouds are. Built before Sky, because Sky's lighting needs the shadow.
 *
 * `wgsl` declares its bindings in group 3 and prefixes every global name with
 * `cloud_`. `offset` is camera to point, in metres, surface axes. The pattern
 * is fixed to the ground apart from the wind, with no sliding or shaking.
 *
 * // Extinction per metre, 0 outside clouds. `altitude` is height above sea
 * // level. `footprint` is the sample size in metres: detail smaller than it
 * // is replaced by its average, so total cloud amount does not change.
 * fn cloud_density(offset: vec3f, altitude: f32, footprint: f32) -> f32
 * // Cheap upper bound, for skipping empty air: 0 means none within `footprint`.
 * fn cloud_bound(offset: vec3f, altitude: f32, footprint: f32) -> f32
 *
 * `shadow.wgsl` declares no bindings; Sky declares them in its own group 2.
 *
 * // Fraction of sunlight that comes straight through to a point, 0 to 1.
 * fn cloud_shadow(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> f32
 * // x: the same. y: share of the light on the clouds above that gets through,
 * // straight or scattered, never less than x.
 * fn cloud_light(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> vec2f
 * // For the cloud march. x: optical depth of all cloud on the sun ray through a
 * // point, y: how far that holds, 0 to 1.
 * fn cloud_column(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> vec2f
 * // Share of the light on a flat layer of optical depth `depth` that gets through.
 * fn cloud_share(depth: f32) -> f32
 */
export interface CloudField {
  readonly wgsl: string;
  readonly layout: GPUBindGroupLayout;
  readonly bindGroup: GPUBindGroup;
  readonly shadow: {
    /** Declares `struct cloud_Shadow` and the functions above. */
    readonly wgsl: string;
    readonly map: GPUTextureView;
    /** Uniform buffer holding one `cloud_Shadow`. */
    readonly params: GPUBuffer;
  };
}

/**
 * Tree shadow maps (src/shadows), read by Sky's lighting. `wgsl` declares no
 * bindings; Sky declares them in its group 2.
 *
 * // Fraction of sunlight that passes the trees, 0 to 1; 1 beyond 3 km.
 * fn shadow_trees(map: texture_depth_2d_array, samp: sampler_comparison, params: shadow_Params, offset: vec3f) -> f32
 */
export interface TreeShadowMap {
  /** Declares `struct shadow_Params` and `shadow_trees`. */
  readonly wgsl: string;
  readonly map: GPUTextureView;
  /** Uniform buffer holding one `shadow_Params`. */
  readonly params: GPUBuffer;
}

/**
 * Shadows the land casts on itself and the sky it hides (src/relief), read by
 * Sky's lighting. `wgsl` declares no bindings; Sky declares them in its group 2.
 *
 * // x: share of sunlight that passes the terrain, y: share of the sky it leaves
 * // open, at `p` metres from the planet's centre.
 * fn relief_light(map: texture_2d_array<f32>, samp: sampler, params: relief_Params, p: vec3f) -> vec2f
 *
 * // The same share of sunlight in the air at `p`, `altitude` metres above the sea.
 * fn relief_air(map: texture_2d_array<f32>, samp: sampler, params: relief_Params, p: vec3f, altitude: f32) -> f32
 */
export interface ReliefMap {
  /** Declares `struct relief_Params`, `relief_light` and `relief_air`. */
  readonly wgsl: string;
  readonly map: GPUTextureView;
  /** Uniform buffer holding one `relief_Params`. */
  readonly params: GPUBuffer;
}

/** One square of the tree shadow maps, being drawn. */
export interface ShadowCascade {
  /** 0 is the nearest and finest. */
  readonly index: number;
  /** Half the side of the square, metres. */
  readonly radius: number;
  /**
   * Camera-relative surface axes to the cascade's clip space, column-major.
   * Clip w is 1, x and y span the square, and z is larger nearer the sun.
   */
  readonly viewProj: Float32Array;
  /** Holds `viewProj` as a uniform mat4x4f at binding 0, for group 0. */
  readonly bindGroup: GPUBindGroup;
}

/**
 * Whatever casts tree shadows. Its pipelines are depth-only (DEPTH_FORMAT,
 * compare "greater"), with `TreeShadows.casterLayout` as group 0. It must cull
 * against the cascade, not the camera.
 */
export interface ShadowCaster {
  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void;
}

/** Sky's lighting, as the renderers that shade surfaces take it. */
export interface Lighting {
  readonly wgsl: string;
  readonly layout: GPUBindGroupLayout;
  /** Group 2 of their pipelines. */
  readonly bindGroup: GPUBindGroup;
}

/** The clouds of this frame, below the output resolution; Sky composites them. */
export interface CloudLayer {
  /** rgba16float: rgb = light scattered to the camera, a = transmittance of what is behind. */
  readonly color: GPUTextureView;
  /** r32float: mean distance to the cloud light, in metres; 0 where there is none. */
  readonly distance: GPUTextureView;
}

export interface FrameTargets {
  readonly encoder: GPUCommandEncoder;
  readonly frameBindGroup: GPUBindGroup;
  readonly hdr: GPUTextureView;
  readonly depth: GPUTextureView;
  readonly width: number;
  readonly height: number;
}

/** What the rivers and lakes count, for the debug HUD. The first three are of the last frame, the rest totals. */
export interface RiverCounts {
  loaded: number;
  drawn: number;
  calls: number;
  built: number;
  /** Choices of what gets a mesh, and queries of the network, which scan every basin. */
  ranks: number;
  queries: number;
  flows: number;
  /** The most that building ran past its share of a frame since a reader last set it to 0, ms. */
  overrun: number;
}

export interface EngineStats {
  readonly cpuMs: number;
  /** Null when timestamp queries are unavailable. */
  readonly gpuMs: number | null;
  readonly tilesDrawn: number;
  readonly tilesCached: number;
  /** Tiles the cache has room for. */
  readonly tileSlots: number;
  /** Tiles drawn of each level of the quadtree. */
  readonly tilesByLevel: ArrayLike<number>;
  readonly tilesPending: number;
  readonly gpuBytes: number;
  readonly renderScale: number;
}
