// Cutout plants under a sun and sky, after shade_occluded in ../../sky/lighting.wgsl,
// with light passing through leaves.

struct View {
  viewProj: mat4x4f,
  eye: vec3f,
  turn: f32, // radians about y
  sun: vec3f,
  offset: vec3f,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var atlas: texture_2d_array<f32>;
@group(0) @binding(2) var atlasSampler: sampler;
@group(0) @binding(3) var<storage, read> foliage: array<u32>;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec3f,
  @location(4) @interpolate(flat) tile: u32,
}

fn turned(p: vec3f) -> vec3f {
  let c = cos(view.turn);
  let s = sin(view.turn);
  return vec3f(c * p.x + s * p.z, p.y, c * p.z - s * p.x);
}

@vertex
fn vertex(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec3f,
  @location(4) tile: u32,
) -> Varyings {
  let world = turned(position) + view.offset;
  return Varyings(view.viewProj * vec4f(world, 1.0), world, turned(normal), uv, color, tile);
}

const SUN = vec3f(10.0, 9.4, 8.3);
const DOME = vec3f(1.7, 2.4, 3.6);
const GROUND = vec3f(0.22, 0.22, 0.14);
const PI = 3.14159265;

@fragment
fn fragment(in: Varyings) -> @location(0) vec4f {
  let texel = textureSample(atlas, atlasSampler, in.uv, in.tile);
  let alpha = clamp((texel.a - 0.5) / max(fwidth(texel.a), 0.001) + 0.5, 0.0, 1.0);
  if (alpha <= 0.0) { discard; }

  let albedo = texel.rgb * in.color;
  let n = normalize(in.normal);
  let l = view.sun;
  let v = normalize(view.eye - in.world);
  let nl = max(dot(n, l), 0.0);
  let dome = DOME * (0.65 + 0.35 * n.y);
  let bounce = GROUND * (SUN * max(l.y, 0.0) + DOME) * (0.5 - 0.5 * n.y);
  var color = albedo / PI * (SUN * nl + dome + bounce);
  if (foliage[in.tile] == 1u) {
    let through = 0.35 * max(dot(-n, l), 0.0) + 0.35 * pow(max(dot(-v, l), 0.0), 4.0);
    color += albedo * vec3f(1.0, 1.15, 0.6) / PI * SUN * through;
  } else {
    let h = normalize(l + v);
    color += SUN * 0.02 * pow(max(dot(n, h), 0.0), 12.0) * nl;
  }
  color *= 0.6;
  let mapped = color * (2.51 * color + 0.03) / (color * (2.43 * color + 0.59) + 0.14);
  return vec4f(pow(clamp(mapped, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)), alpha);
}
