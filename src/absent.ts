/** What stands in for the trees, rain, wind and sea of a body that has none, where the ground's shaders and the simulators read them. */
import type { Body } from "./bodies/body.ts";
import { DEPTH_FORMAT, type OceanSurface, type TreeShadowMap } from "./contracts.ts";
import { Wake } from "./ocean/wake.ts";
import type { SkyWeather } from "./sky/index.ts";
import type { AirState } from "./weather/local.ts";

/** As large as any of the real ones, so that a pipeline which a game made at another world can still draw. */
const uniform = (device: GPUDevice): GPUBuffer => device.createBuffer({ label: "absent", size: 1024, usage: GPUBufferUsage.UNIFORM });

export function noTrees(device: GPUDevice): TreeShadowMap {
  return {
    wgsl: `struct shadow_Params { unused: vec4f }
fn shadow_trees(map: texture_depth_2d_array, samp: sampler_comparison, params: shadow_Params, offset: vec3f) -> f32 { return 1.0; }`,
    map: device.createTexture({ label: "absent", size: [1, 1, 1], format: DEPTH_FORMAT, usage: GPUTextureUsage.TEXTURE_BINDING }).createView({ dimension: "2d-array" }),
    params: uniform(device),
  };
}

export function noRain(device: GPUDevice): SkyWeather {
  const view = device.createTexture({ label: "absent", size: [1, 1, 6], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING }).createView({ dimension: "cube" });
  return {
    wgsl: `struct precip_Params { falling: f32, ripple: f32, unused: vec2f }
fn precip_ground(d: vec3f, height: f32) -> vec2f { return vec2f(0.0); }
// Without water nothing freezes.
fn precip_temperature(d: vec3f, height: f32) -> f32 { return 0.0; }`,
    buffer: uniform(device),
    weatherView: view,
    climateView: view,
    historyView: view,
    sampler: device.createSampler(),
  };
}

/** A hull or splash of a simulator finds its wake here, which is never drawn. */
export function noSea(device: GPUDevice, body: Body): OceanSurface & { readonly state: null; readonly wake: Wake } {
  const layout = device.createBindGroupLayout({ entries: [] });
  return {
    wgsl: `override ocean_WAKE: bool = false;
struct ocean_Surface { normal: vec3f, wind: vec3f, variance: vec2f, foam: f32 }
fn ocean_displace(offset: vec3f, vertical: vec3f, distance: f32, depth: f32) -> vec3f { return vec3f(0.0); }
fn ocean_surface(offset: vec3f, vertical: vec3f, dx: vec3f, dy: vec3f, depth: f32) -> ocean_Surface {
  return ocean_Surface(vertical, vertical, vec2f(0.0), 0.0);
}
fn ocean_inHull(offset: vec3f) -> bool { return false; }`,
    layout,
    bindGroup: device.createBindGroup({ layout, entries: [] }),
    heightAtCamera: 0,
    maxHeight: 0,
    hulls: false,
    lakeBelow: Infinity,
    state: null,
    wake: new Wake(device, body, () => {}),
  };
}

export const noWind = {
  at(_dir: unknown, _altitude: number, _options?: unknown, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
    out[0] = out[1] = out[2] = 0;
    return out;
  },
};

/** The mean of the ground stands for the temperature, as there is no air to have one. */
export const noAir = { at: (): AirState => ({ temperature: -20, dewPoint: -20, humidity: 0 }) };
