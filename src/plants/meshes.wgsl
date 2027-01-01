// Plants near the camera: textured, two-sided cards and stems, drawn from the
// lists cull.wgsl fills, and their shadows. Light is found per vertex. The
// lighting code, common.wgsl, tree.wgsl and the forest's light.wgsl are prepended.

@group(1) @binding(6) var atlas: texture_2d_array<f32>;
@group(1) @binding(7) var atlas_sampler: sampler;
@group(1) @binding(8) var<storage, read> instances: array<u32>;
@group(1) @binding(9) var<storage, read> list: array<u32>;
@group(1) @binding(10) var<storage, read> bases: array<u32>;
override TREES: bool;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  // Turns the texel into albedo.
  @location(1) color: vec3f,
  // Radiance per unit of albedo.
  @location(2) light: vec3f,
  @location(3) @interpolate(flat) tile: u32,
  // Pixels whose noise is in [x, y) are drawn.
  @location(4) @interpolate(flat) keep: vec2f,
  // Wetness, gloss and share under fresh snow.
  @location(5) weather: vec3f,
}

struct Vertex {
  @location(0) position: vec4f, // w: share of sky seen
  @location(1) uv: vec2f,
  @location(2) normal: vec4f,   // w: sway
  @location(3) color: vec4f,    // a: tile, and 128 for foliage
  // Species * 3 + level of detail, of this draw.
  @location(4) bin: u32,
}

@vertex
fn vs(vertex: Vertex, @builtin(instance_index) index: u32) -> Varyings {
  let instance = list[bases[vertex.bin] + index];
  let w = instance * 5u;
  let place = bitcast<vec4f>(vec4u(instances[w], instances[w + 1u], instances[w + 2u], instances[w + 3u]));
  let look = unpack4x8unorm(instances[w + 4u]);
  let plant = plant_at(instance, place, look);
  let id = species_of(look);
  let species = flora.species[id];
  let axes = mat3x3f(plant.a, plant.up, plant.b);
  let local = vertex.position.xyz * vec3f(plant.wide, plant.size, plant.wide);
  let packed = u32(look.y * 255.0 + 0.5);
  let tint = f32(packed >> 4u) / 15.0 - 0.5;
  let density = f32(packed & 15u) / 15.0 * forest_MAX_DENSITY;

  let weather = sky_weather(plant.base);
  var world = plant.base + sway_vertex(plant, species, place.xyz, look.x, axes * local, local,
    vertex.position.y / species.size.x, vertex.normal.w);
  // The snow lies around the stems, and the ground is drawn without its depth.
  if (!TREES) { world -= plant.up * snow_depth(weather.y); }

  let middle = level_change(plant.distance, species.size.z);
  var out: Varyings;
  out.keep = select(vec2f(middle, 2.0), vec2f(level_change(plant.distance, species.size.w), middle), vertex.bin % 3u == 1u);
  out.position = frame.viewProj * vec4f(world, 1.0);
  out.uv = vertex.uv;

  let bits = u32(vertex.color.a * 255.0 + 0.5);
  out.tile = bits & 127u;
  let painted = vertex.color.rgb * vertex.color.rgb * 2.0;
  // Bark keeps its colour.
  out.color = select(painted, tinted(painted, tint), bits > 127u);

  let up = plant.up;
  var n = normalize(axes * vertex.normal.xyz);
  // Snow settles on what faces up, and on trees where the sky is in sight, on
  // lower plants at their tips, where some of the leaf still shows.
  var top = smoothstep(-0.2, 0.8, dot(n, up));
  if (TREES) { top *= smoothstep(0.1, 0.7, vertex.position.w); }
  else { top = max(0.8 * top, 0.55 * smoothstep(0.4, 1.0, vertex.position.y / species.size.x)); }
  let grazing = 1.0 - abs(dot(n, normalize(world)));
  out.weather = vec3f(weather.x, 0.01 + 0.03 * grazing * grazing * grazing, saturate(weather.y / 5.0) * top);
  if (TREES) {
    // The same model as the views, so that the two levels match.
    let sky = vertex.position.w;
    var path = 2.0 * (1.0 - sky);
    if (species.shape.w >= 0.0) {
      let radius = species.shape.y * plant.size;
      let p = (vertex.position.xyz - vec3f(0.0, species.shape.x, 0.0)) / species.shape.y;
      path = tree_path(u32(species.shape.w), p, frame.sunDir * axes, radius);
    }
    // Other trees' shadows, looked up where the sun enters this crown.
    let light = sky_lightLifted(world, path + 0.5);
    let facing = 0.75 + 0.5 * max(dot(n, frame.sunDir), 0.0);
    let direct = light.sun * tree_phase(-normalize(world), frame.sunDir) * facing;
    let below = max(species.shape.z - vertex.position.y, 0.0) * plant.size;
    out.light = tree_shade(vec3f(1.0), direct, light.diffuse + sky_u.night, path, sky, below, density)
      + canopy_glow(light.muS, density / forest_MAX_DENSITY);
  } else {
    // Foliage passes light: bend normals skyward, and further towards a sun behind
    // them, so that undersides and shaded sides never turn black.
    let behind = max(-dot(n, frame.sunDir), 0.0);
    n = normalize(n + up * 0.5 + frame.sunDir * (0.1 + 0.7 * behind));
    // Under a canopy about 11 m tall.
    let depth = max(11.0 * plant.size - local.y, 0.0);
    // Darker towards the root, among the neighbours.
    let inner = mix(0.75, 1.0, saturate(vertex.position.y / (0.6 * species.size.x)));
    let open = mix(sky_standOpenness(density, depth), 1.0, 0.5);
    out.light = (shade_occluded(vec3f(1.0), 0.92, n, world, open, 0.0)
      + canopy_glow(dot(up, frame.sunDir), density / forest_MAX_DENSITY)) * inner;
  }
  return out;
}

@fragment
fn fs(in: Varyings) -> Sampled {
  let texel = textureSample(atlas, atlas_sampler, in.uv, in.tile);
  // Leaves behind each other must not take the same samples; their depths differ.
  let mask = coverage_mask(in.position.xy, fract(in.position.z * 7919.0), cutout_share(texel.a, 0.5))
    & fade_mask(in.position.xy, in.keep.y) & ~fade_mask(in.position.xy, in.keep.x);
  if (mask == 0u) { discard; }
  return Sampled(vec4f(sky_foliage(texel.rgb * in.color, in.weather.x, in.weather.y, in.weather.z) * in.light, 1.0), mask);
}

// Depth only, ahead of the ground: where all four samples of fs are sure to be
// taken. The same place as vs gives, without the light.
struct Covering {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) tile: u32,
  @location(2) @interpolate(flat) keep: vec2f,
}

@vertex
fn cover_vs(vertex: Vertex, @builtin(instance_index) index: u32) -> Covering {
  let instance = list[bases[vertex.bin] + index];
  let w = instance * 5u;
  let place = bitcast<vec4f>(vec4u(instances[w], instances[w + 1u], instances[w + 2u], instances[w + 3u]));
  let look = unpack4x8unorm(instances[w + 4u]);
  let plant = plant_at(instance, place, look);
  let species = flora.species[species_of(look)];
  let local = vertex.position.xyz * vec3f(plant.wide, plant.size, plant.wide);
  let world = plant.base + sway_vertex(plant, species, place.xyz, look.x, mat3x3f(plant.a, plant.up, plant.b) * local, local,
    vertex.position.y / species.size.x, vertex.normal.w);
  let middle = level_change(plant.distance, species.size.z);
  let keep = select(vec2f(middle, 2.0), vec2f(level_change(plant.distance, species.size.w), middle), vertex.bin % 3u == 1u);
  return Covering(frame.viewProj * vec4f(world, 1.0), vertex.uv, u32(vertex.color.a * 255.0 + 0.5) & 127u, keep);
}

@fragment
fn cover_fs(in: Covering) {
  let share = cutout_share(textureSample(atlas, atlas_sampler, in.uv, in.tile).a, 0.5);
  if (share < 1.0 || fade_mask(in.position.xy, in.keep.y) != 15u || fade_mask(in.position.xy, in.keep.x) != 0u) { discard; }
}

// Shadows of near trees into one cascade.

@group(0) @binding(0) var<uniform> shadowViewProj: mat4x4f;

struct Cast {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) tile: u32,
}

@vertex
fn cast_vs(vertex: Vertex, @builtin(instance_index) index: u32) -> Cast {
  let instance = list[bases[vertex.bin] + index];
  let w = instance * 5u;
  let place = bitcast<vec4f>(vec4u(instances[w], instances[w + 1u], instances[w + 2u], instances[w + 3u]));
  let look = unpack4x8unorm(instances[w + 4u]);
  let plant = plant_at(instance, place, look);
  let species = flora.species[species_of(look)];
  let local = vertex.position.xyz * plant.size;
  let world = plant.base + sway_vertex(plant, species, place.xyz, look.x, mat3x3f(plant.a, plant.up, plant.b) * local, local,
    vertex.position.y / species.size.x, vertex.normal.w);
  return Cast(shadowViewProj * vec4f(world, 1.0), vertex.uv, u32(vertex.color.a * 255.0 + 0.5) & 127u);
}

@fragment
fn cast_fs(in: Cast) {
  if (textureSample(atlas, atlas_sampler, in.uv, in.tile).a < 0.5) { discard; }
}
