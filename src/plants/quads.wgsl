// Distant trees and shrubs, one quad each drawn from baked views. The lighting
// code, common.wgsl, tree.wgsl and the forest's light.wgsl are prepended.

@group(1) @binding(4) var tree_colors: texture_2d_array<f32>;
@group(1) @binding(5) var shrub_colors: texture_2d_array<f32>;
// Trees come as instance numbers from select.wgsl.
@group(1) @binding(8) var<storage, read> instances: array<u32>;

struct Stand {
  tint: f32,    // -0.5 to 0.5
  density: f32, // trees per square metre around
}

fn stand(look: vec4f) -> Stand {
  let packed = u32(look.y * 255.0 + 0.5);
  return Stand(f32(packed >> 4u) / 15.0 - 0.5, f32(packed & 15u) / 15.0 * forest_MAX_DENSITY);
}

// Views hold colour times opacity, the colour as its square root. Bark and
// flowers are redder than green and keep their colour.
fn view_albedo(sum: vec4f, mean: vec3f, tint: f32) -> vec3f {
  let root = sum.rgb / max(sum.a, 1e-3);
  let linear = select(mean, root * root, sum.a > 0.01);
  return select(tinted(linear, tint), linear, linear.r > linear.g);
}

struct TreeQuad {
  plant: Plant,
  species: u32,
  look: vec4f, // yaw, tint and stand density, rank, species
  tree: Stand,
  varyings: tree_Varyings, // without the light
}

// The quad of the tree at `instance`, none when it is thinned away.
fn tree_quad(corner: u32, instance: u32) -> TreeQuad {
  let w = instance * 5u;
  // Offset from the cell origin, scale.
  let place = bitcast<vec4f>(vec4u(instances[w], instances[w + 1u], instances[w + 2u], instances[w + 3u]));
  let look = unpack4x8unorm(instances[w + 4u]);
  let plant = plant_at(instance, place, look);
  let distance = plant.distance;
  let id = species_of(look);
  // The farthest trees leave one by one as the forest shader takes over.
  let keep = 1.0 - smoothstep(0.75 * cells.range, cells.range, distance);
  let grow = saturate((keep * 1.25 - look.z) * 4.0);
  var out = TreeQuad(plant, id, look, stand(look), tree_Varyings());
  if (grow <= 0.0) {
    out.varyings.position = vec4f(0.0, 0.0, -1.0, 1.0);
    return out;
  }
  let row1 = vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y);
  out.varyings = tree_vertex(corner, plant.base, sway_tilt(plant, flora.species[id]), plant.size * sqrt(grow), id, frame.sunDir,
    frame.viewProj, 2.0 / (length(row1) * frame.viewport.y));
  // Held still while the tree grows.
  out.varyings.info.y = fract(look.x * 13.7 + look.z * 7.3);
  // Depth of the near side of the crown, so that the ground it stands on does not cut it.
  out.varyings.position.z *= distance / max(distance - 0.6 * out.varyings.info.z, 0.5 * distance);
  return out;
}

// Wetness and share under fresh snow, in the bits of the light's views that are
// free; the fragment stage has no varying to spare.
fn pack_weather(weather: vec2f) -> u32 {
  return (u32(saturate(weather.x) * 63.0 + 0.5) | (u32(saturate(weather.y / 5.0) * 255.0 + 0.5) << 6u)) << 18u;
}

fn unpack_weather(packed: u32) -> vec2f {
  return vec2f(f32((packed >> 18u) & 63u) / 63.0, f32(packed >> 24u) / 255.0);
}

// Of the colour of a crown: snow lies where the sky is in sight.
fn crown_albedo(albedo: vec3f, weather: vec2f, sky: f32) -> vec3f {
  return sky_foliage(albedo, weather.x, 0.015, weather.y * smoothstep(0.35, 0.85, sky));
}

struct TreeLight {
  direct: vec3f,
  dome: vec3f,
  average: vec3f,
}

// The light on a crown at the share `height` of its tree, fading toward the far
// forest's averages with distance.
fn tree_light(quad: TreeQuad, instance: u32, height: f32, weather: vec2f) -> TreeLight {
  let plant = quad.plant;
  let species = flora.species[quad.species];
  let radius = quad.varyings.info.z;
  let size = radius / species.shape.y;
  let at = plant.base + plant.up * (species.shape.z * size * height);
  let light = sky_lightLifted(at, 1.2 * radius);
  let v = -plant.base / plant.distance;
  let far = smoothstep(0.0, 0.8, plant.distance / cells.range);
  // The tables hold the trees' shadows: the lift leaves the shadow map behind.
  let parts = forest_parts(quad.tree.density, species.tint.rgb, vec3f(0.0), 0.0, tinted(vec3f(1.0), quad.tree.tint),
    cells.list[instance / CAPACITY].normal.xyz, v, frame.sunDir, sky_lightLifted(at, 1e4), weather);
  let glow = 3.14159265 * canopy_glow(light.muS, quad.tree.density / forest_MAX_DENSITY);
  return TreeLight(light.sun * tree_phase(v, frame.sunDir) * (1.0 - far),
    (light.diffuse + sky_u.night + glow) * (1.0 - far), parts.crown * far);
}

@vertex
fn tree_vs(@builtin(vertex_index) corner: u32, @location(0) instance: u32) -> tree_Varyings {
  let quad = tree_quad(corner, instance);
  var out = quad.varyings;
  if (out.info.z == 0.0) { return out; }
  // Two heights, so that a neighbour's shadow can end part of the way up.
  let weather = sky_weather(quad.plant.base);
  let light = tree_light(quad, instance, select(0.3, 0.85, corner > 1u), weather);
  out.layers.y |= pack_weather(weather);
  out.color = vec4f(light.direct, level_change(quad.plant.distance, flora.species[quad.species].size.w));
  out.extra = vec4f(light.dome, quad.tree.tint);
  out.layers.z = pack2x16float(light.average.rg);
  out.layers.w = pack2x16float(vec2f(light.average.b, quad.tree.density));
  return out;
}

@fragment
fn tree_fs(in: tree_Varyings) -> Sampled {
  let hit = tree_fragment(in);
  let mask = coverage_mask(in.position.xy, in.info.y, crown_share(hit.alpha)) & fade_mask(in.position.xy, in.color.w);
  if (mask == 0u) { discard; }

  let views = tree_views_of(in.layers.x);
  let slot = in.layers.x >> 18u;
  // The depth views' level, in the coarser colour views.
  let lod = max(in.info.x - log2(view_DEPTH / view_COLOR), 0.0);
  let w = vec3f(in.viewAt.w, in.viewStep.w, 1.0 - in.viewAt.w - in.viewStep.w);
  let t = hit.along;
  let sum = textureSampleLevel(tree_colors, view_sampler, view_uv(in.uvA.xy + t * in.stepA.xy, views.x, view_COLOR, lod), slot, lod) * w.x
    + textureSampleLevel(tree_colors, view_sampler, view_uv(in.uvA.zw + t * in.stepA.zw, views.y, view_COLOR, lod), slot, lod) * w.y
    + textureSampleLevel(tree_colors, view_sampler, view_uv(in.uvB.xy + t * in.stepB.xy, views.z, view_COLOR, lod), slot, lod) * w.z;
  let species = flora.species[u32(in.info.w)];
  let albedo = crown_albedo(view_albedo(sum, species.tint.rgb, in.extra.w), unpack_weather(in.layers.y), hit.sky);

  let low = unpack2x16float(in.layers.z);
  let high = unpack2x16float(in.layers.w);
  let color = tree_shade(albedo, in.color.rgb, in.extra.rgb, hit.path, hit.sky, hit.below, high.y);
  return Sampled(vec4f(color + vec3f(low, high.x), 1.0), mask);
}

// Depth only, ahead of the ground: where all four samples of tree_fs are sure to
// be taken.
@vertex
fn tree_cover_vs(@builtin(vertex_index) corner: u32, @location(0) instance: u32) -> tree_Varyings {
  let quad = tree_quad(corner, instance);
  var out = quad.varyings;
  out.color.w = level_change(quad.plant.distance, flora.species[quad.species].size.w);
  return out;
}

@fragment
fn tree_cover_fs(in: tree_Varyings) {
  let weights = vec3f(in.viewAt.w, in.viewStep.w, 1.0 - in.viewAt.w - in.viewStep.w);
  var march = tree_march(in, weights, 0.0);
  let small = in.info.x - log2(view_DEPTH / 128.0);
  if (small < 1.5) { march = tree_march(in, weights, march.x); }
  if (crown_share(tree_opacity(march.y, small)) < 1.0 || fade_mask(in.position.xy, in.color.w) != 15u) { discard; }
}

// A tree a few pixels tall: one view towards the eye and one towards the sun,
// read once each, and the light worked out once per tree.
fn small_choice(quad: TreeQuad) -> f32 {
  return fract(quad.look.x * 7.31 + quad.look.z * 3.7);
}

// Which of the three nearest views a small tree takes.
fn small_view(full: tree_Varyings, choose: f32) -> u32 {
  return u32(step(full.viewAt.w, choose)) + u32(step(full.viewAt.w + full.viewStep.w, choose));
}

struct SmallVaryings {
  @builtin(position) position: vec4f,
  // On the centre plane: the view and the light.
  @location(0) uv: vec4f,
  // Depth of the plane point in the view and the light; metres below the top.
  @location(1) at: vec3f,
  // xy: change of the light's uv per radius along the view ray; z, w: of the depths.
  @location(2) @interpolate(flat) along: vec4f,
  @location(3) @interpolate(flat) direct: vec3f,
  @location(4) @interpolate(flat) dome: vec4f,    // w: tint
  @location(5) @interpolate(flat) average: vec4f, // w: trees per square metre around
  @location(6) @interpolate(flat) info: vec4f,    // as in tree_Varyings
  @location(7) @interpolate(flat) look: vec4u,    // view, light's view, slot, weather
}

@vertex
fn small_vs(@builtin(vertex_index) corner: u32, @location(0) instance: u32) -> SmallVaryings {
  let quad = tree_quad(corner, instance);
  var full = quad.varyings;
  var out: SmallVaryings;
  out.position = full.position;
  if (full.info.z == 0.0) { return out; }
  // Each tree takes one of the three nearest views, by their weights, so that
  // neighbours do not change view together.
  let choose = small_choice(quad);
  let seen = small_view(full, choose);
  let lit = u32(step(full.lightAt.w, choose)) + u32(step(full.lightAt.w + full.lightStep.w, choose));
  var uv = array<vec2f, 6>(full.uvA.xy, full.uvA.zw, full.uvB.xy, full.uvB.zw, full.uvC.xy, full.uvC.zw);
  var change = array<vec2f, 3>(full.stepB.zw, full.stepC.xy, full.stepC.zw);
  let shape = flora.species[quad.species].shape;
  out.uv = vec4f(uv[seen], uv[3u + lit]);
  out.at = vec3f(full.viewAt[seen], full.lightAt[lit], (shape.z - shape.x) * full.info.z / shape.y - full.offset.w * full.info.z);
  out.along = vec4f(change[lit], full.viewStep[seen], full.lightStep[lit]);
  out.info = full.info;
  out.look = vec4u(tree_views_of(full.layers.x)[seen], tree_views_of(full.layers.y)[lit], full.layers.x >> 18u, 0u);
  // Flat values come from a triangle's first corner: 0 or 1.
  if (corner < 2u) {
    let weather = sky_weather(quad.plant.base);
    out.look.w = pack_weather(weather);
    let light = tree_light(quad, instance, 0.6, weather);
    out.direct = light.direct;
    out.dome = vec4f(light.dome, quad.tree.tint);
    out.average = vec4f(light.average, quad.tree.density);
  }
  return out;
}

@fragment
fn small_fs(in: SmallVaryings) -> Sampled {
  let lod = in.info.x;
  let slot = in.look.z;
  let seen = tree_fetch(in.uv.xy, in.look.x, slot, lod);
  let mask = coverage_mask(in.position.xy, in.info.y, crown_share(seen.a));
  if (mask == 0u) { discard; }
  // Where the view ray meets the tree, as in tree_march.
  let t = clamp((2.0 * seen.r - seen.a * (1.0 + in.at.x)) / (in.along.z * seen.a), -1.0, 1.0);
  let lit = tree_fetch(in.uv.zw + t * in.along.xy, in.look.y, slot, lod);
  // Where the one view towards the sun misses, half a crown is in the way; a
  // path of nothing would light that pixel as brightly as the top of the tree.
  let path = max(lit.a * (in.at.y + t * in.along.w + 1.0) - 2.0 * lit.r + 1.0 - lit.a, 0.0) * in.info.z;
  let colorLod = max(lod - log2(view_DEPTH / view_COLOR), 0.0);
  let sum = textureSampleLevel(tree_colors, view_sampler, view_uv(in.uv.xy, in.look.x, view_COLOR, colorLod), slot, colorLod);
  // Barely covered texels have no colour to speak of; the species' mean stands in.
  let albedo = crown_albedo(view_albedo(sum * step(0.2, sum.a), flora.species[u32(in.info.w)].tint.rgb, in.dome.w),
    unpack_weather(in.look.w), seen.b / seen.a);
  let color = tree_shade(albedo, in.direct, in.dome.rgb, path, seen.b / seen.a, max(in.at.z, 0.0), in.average.w);
  return Sampled(vec4f(color + in.average.rgb, 1.0), mask);
}

struct SmallCover {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) look: vec2u, // view, slot
  @location(2) @interpolate(flat) lod: f32,
}

@vertex
fn small_cover_vs(@builtin(vertex_index) corner: u32, @location(0) instance: u32) -> SmallCover {
  let quad = tree_quad(corner, instance);
  let full = quad.varyings;
  var out: SmallCover;
  out.position = full.position;
  if (full.info.z == 0.0) { return out; }
  let seen = small_view(full, small_choice(quad));
  var uv = array<vec2f, 3>(full.uvA.xy, full.uvA.zw, full.uvB.xy);
  out.uv = uv[seen];
  out.look = vec2u(tree_views_of(full.layers.x)[seen], full.layers.x >> 18u);
  out.lod = full.info.x;
  return out;
}

@fragment
fn small_cover_fs(in: SmallCover) {
  if (crown_share(tree_fetch(in.uv, in.look.x, in.look.y, in.lod).a) < 1.0) { discard; }
}

struct ShrubVaryings {
  @builtin(position) position: vec4f,
  @location(0) uvA: vec4f,
  // xy: the third view; z: height on the quad, -1 to 1.
  @location(1) uvB: vec3f,
  @location(2) weights: vec3f,
  @location(3) @interpolate(flat) views: vec4u, // w: layer
  @location(4) light: vec3f,
  // Species, tint, mip level and share drawn.
  @location(5) @interpolate(flat) look: vec4f,
  // Wetness and cm of fresh snow.
  @location(6) @interpolate(flat) weather: vec2f,
}

@vertex
fn shrub_vs(
  @builtin(vertex_index) corner: u32,
  @builtin(instance_index) instance: u32,
  @location(3) place: vec4f,
  @location(4) look: vec4f,
) -> ShrubVaryings {
  let plant = plant_at(instance, place, look);
  let id = species_of(look);
  let species = flora.species[id];
  let fade = level_change(plant.distance, species.size.w);
  var out: ShrubVaryings;
  if (fade <= 0.0 || plant.grow <= 0.0 || species.shape.w < 0.0) {
    out.position = vec4f(0.0, 0.0, -1.0, 1.0);
    return out;
  }
  let axes = sway_tilt(plant, species);
  let radius = species.shape.y;
  let weather = sky_weather(plant.base);
  let center = plant.base + axes[1] * (species.shape.x * plant.size) - plant.up * snow_depth(weather.y);
  let toEye = normalize(-center * axes);
  let seen = tree_blend(toEye);
  let right = select(vec3f(1.0, 0.0, 0.0), normalize(vec3f(toEye.z, 0.0, -toEye.x)), length(toEye.xz) > 1e-4);
  let plane = right * select(-1.0, 1.0, (corner & 1u) != 0u) + cross(toEye, right) * select(-1.0, 1.0, corner > 1u);
  let world = center + axes * (plane * radius * vec3f(plant.wide, plant.size, plant.wide));

  out.position = frame.viewProj * vec4f(world, 1.0);
  // The near side of the shrub's depth, so that the ground does not cut it.
  out.position.z *= plant.distance / max(plant.distance - radius * plant.wide, 0.5 * plant.distance);
  out.uvA = vec4f(tree_project(seen.views.x, plane).xy, tree_project(seen.views.y, plane).xy) * 0.5 + 0.5;
  out.uvB = vec3f(tree_project(seen.views.z, plane).xy * 0.5 + 0.5, plane.y);
  out.weights = seen.weights;
  out.views = vec4u(seen.views, u32(species.shape.w));
  let tree = stand(look);
  let up = plant.up;
  let v = -normalize(center);
  var n = normalize(v + up);
  let behind = max(-dot(n, frame.sunDir), 0.0);
  n = normalize(n + up * 0.5 + frame.sunDir * (0.1 + 0.7 * behind));
  let depth = max(11.0 * plant.size - species.shape.x * plant.size, 0.0);
  let open = mix(sky_standOpenness(tree.density, depth), 1.0, 0.5);
  out.light = shade_occluded(vec3f(1.0), 0.92, n, center, open, 0.0)
    + canopy_glow(dot(up, frame.sunDir), tree.density / forest_MAX_DENSITY);
  let row1 = vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y);
  let texel = 2.0 * radius * plant.wide / view_SHRUB;
  let pixel = 2.0 * plant.distance / (length(row1) * frame.viewport.y);
  out.look = vec4f(f32(id), tree.tint, max(log2(pixel / texel), 0.0), fade);
  out.weather = weather;
  return out;
}

@fragment
fn shrub_fs(in: ShrubVaryings) -> Sampled {
  let lod = in.look.z;
  let layer = in.views.w;
  let sum = textureSampleLevel(shrub_colors, view_sampler, view_uv(in.uvA.xy, in.views.x, view_SHRUB, lod), layer, lod) * in.weights.x
    + textureSampleLevel(shrub_colors, view_sampler, view_uv(in.uvA.zw, in.views.y, view_SHRUB, lod), layer, lod) * in.weights.y
    + textureSampleLevel(shrub_colors, view_sampler, view_uv(in.uvB.xy, in.views.z, view_SHRUB, lod), layer, lod) * in.weights.z;
  // Low enough that thin stems still hold the crown up.
  let mask = coverage_mask(in.position.xy, fract(f32(in.views.x) * 0.37), cutout_share(sum.a, 0.25))
    & fade_mask(in.position.xy, in.look.w);
  if (mask == 0u) { discard; }
  // Darker below, as the meshes are inside and underneath, so that it stands as a volume.
  let shade = 0.85 + 0.35 * in.uvB.z;
  // Snow from the top down.
  let albedo = sky_foliage(view_albedo(sum, flora.species[u32(in.look.x)].tint.rgb, in.look.y), in.weather.x, 0.015,
    0.8 * saturate(in.weather.y / 5.0) * smoothstep(-0.3, 0.7, in.uvB.z));
  return Sampled(vec4f(albedo * in.light * shade, 1.0), mask);
}
