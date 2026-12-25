// Distant trees and shrubs, one quad each drawn from baked views. The lighting
// code, common.wgsl, tree.wgsl and the forest's light.wgsl are prepended.

struct Frame {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  camUp: vec3f,
  camRadius: f32,
  sunDir: vec3f,
  sunAngularRadius: f32,
  viewport: vec2f,
  time: f32,
  camAltitude: f32,
}

@group(0) @binding(0) var<uniform> frame: Frame;

@group(1) @binding(4) var tree_colors: texture_2d_array<f32>;
@group(1) @binding(5) var shrub_colors: texture_2d_array<f32>;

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

@vertex
fn tree_vs(
  @builtin(vertex_index) corner: u32,
  @builtin(instance_index) instance: u32,
  @location(3) place: vec4f, // offset from the cell origin, scale
  @location(4) look: vec4f,  // yaw, tint and stand density, rank, species
) -> tree_Varyings {
  let plant = plant_at(instance, place, look);
  let cell = cells.list[instance / CAPACITY];
  let range = cells.range;
  let distance = plant.distance;
  let id = species_of(look);
  let species = flora.species[id];
  // The farthest trees leave one by one as the forest shader takes over.
  let keep = 1.0 - smoothstep(0.75 * range, range, distance);
  let grow = saturate((keep * 1.25 - look.z) * 4.0);
  let fade = level_change(distance, species.size.w);
  var out: tree_Varyings;
  if (fade <= 0.0 || grow <= 0.0 || species.shape.w < 0.0) {
    out.position = vec4f(0.0, 0.0, -1.0, 1.0);
    return out;
  }
  let tree = stand(look);
  let size = plant.size * sqrt(grow);
  let row1 = vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y);
  out = tree_vertex(corner, plant.base, mat3x3f(plant.a, plant.up, plant.b), size, id, frame.sunDir,
    frame.viewProj, 2.0 / (length(row1) * frame.viewport.y));
  // Held still while the tree grows.
  out.info.y = fract(look.x * 13.7 + look.z * 7.3);
  // Depth of the near side of the crown, so that the ground it stands on does not cut it.
  out.position.z *= distance / max(distance - 0.6 * out.info.z, 0.5 * distance);

  // Two heights, so that a neighbour's shadow can end part of the way up.
  let at = plant.base + plant.up * (species.shape.z * size * select(0.3, 0.85, corner > 1u));
  let light = sky_lightLifted(at, 1.2 * out.info.z);
  let v = -plant.base / distance;
  // Toward the far forest's averages with distance.
  let far = smoothstep(0.0, 0.8, distance / range);
  let parts = forest_parts(tree.density, species.tint.rgb, vec3f(0.0), 0.0, 1.0, cell.normal.xyz, v, frame.sunDir, light);
  let average = tinted(parts.crown, tree.tint) * far;
  let glow = 3.14159265 * canopy_glow(light.muS, tree.density / forest_MAX_DENSITY);
  out.color = vec4f(light.sun * tree_phase(v, frame.sunDir) * (1.0 - far), fade);
  out.extra = vec4f((light.dome + sky_NIGHT + glow) * (1.0 - far), tree.tint);
  out.layers.z = pack2x16float(average.rg);
  out.layers.w = pack2x16float(vec2f(average.b, tree.density));
  return out;
}

@fragment
fn tree_fs(in: tree_Varyings) -> @location(0) vec4f {
  let hit = tree_fragment(in);
  if (!tree_covers(in, hit.alpha) || fade_noise(in.position.xy) >= in.color.w) { discard; }

  let views = tree_views_of(in.layers.x);
  let slot = in.layers.x >> 18u;
  let lod = max(in.info.x - 1.0, 0.0);
  let w = vec3f(in.viewAt.w, in.viewStep.w, 1.0 - in.viewAt.w - in.viewStep.w);
  let t = hit.along;
  let sum = textureSampleLevel(tree_colors, view_sampler, view_uv(in.uvA.xy + t * in.stepA.xy, views.x, 64.0, lod), slot, lod) * w.x
    + textureSampleLevel(tree_colors, view_sampler, view_uv(in.uvA.zw + t * in.stepA.zw, views.y, 64.0, lod), slot, lod) * w.y
    + textureSampleLevel(tree_colors, view_sampler, view_uv(in.uvB.xy + t * in.stepB.xy, views.z, 64.0, lod), slot, lod) * w.z;
  let species = flora.species[u32(in.info.w)];
  let albedo = view_albedo(sum, species.tint.rgb, in.extra.w);

  let low = unpack2x16float(in.layers.z);
  let high = unpack2x16float(in.layers.w);
  let color = tree_shade(albedo, in.color.rgb, in.extra.rgb, hit.path, hit.sky, hit.below, high.y);
  return vec4f(color + vec3f(low, high.x), 1.0);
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
  let axes = mat3x3f(plant.a, plant.up, plant.b);
  let radius = species.shape.y;
  let center = plant.base + plant.up * (species.shape.x * plant.tall);
  let toEye = normalize(-center * axes);
  let seen = tree_blend(toEye);
  let right = select(vec3f(1.0, 0.0, 0.0), normalize(vec3f(toEye.z, 0.0, -toEye.x)), length(toEye.xz) > 1e-4);
  let plane = right * select(-1.0, 1.0, (corner & 1u) != 0u) + cross(toEye, right) * select(-1.0, 1.0, corner > 1u);
  let world = center + axes * (plane * radius * vec3f(plant.wide, plant.tall, plant.wide));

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
  let depth = max(11.0 * plant.size - species.shape.x * plant.tall, 0.0);
  let open = mix(sky_standOpenness(tree.density, depth), 1.0, 0.5);
  out.light = shade_occluded(vec3f(1.0), 0.92, n, center, open, 0.0)
    + canopy_glow(dot(up, frame.sunDir), tree.density / forest_MAX_DENSITY);
  let row1 = vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y);
  let texel = 2.0 * radius * plant.wide / 64.0;
  let pixel = 2.0 * plant.distance / (length(row1) * frame.viewport.y);
  out.look = vec4f(f32(id), tree.tint, max(log2(pixel / texel), 0.0), fade);
  return out;
}

@fragment
fn shrub_fs(in: ShrubVaryings) -> @location(0) vec4f {
  let lod = in.look.z;
  let layer = in.views.w;
  let sum = textureSampleLevel(shrub_colors, view_sampler, view_uv(in.uvA.xy, in.views.x, 64.0, lod), layer, lod) * in.weights.x
    + textureSampleLevel(shrub_colors, view_sampler, view_uv(in.uvA.zw, in.views.y, 64.0, lod), layer, lod) * in.weights.y
    + textureSampleLevel(shrub_colors, view_sampler, view_uv(in.uvB.xy, in.views.z, 64.0, lod), layer, lod) * in.weights.z;
  // Low enough that thin stems still hold the crown up.
  if (sum.a < 0.25 || fade_noise(in.position.xy) >= in.look.w) { discard; }
  // Darker below, as the meshes are inside and underneath, so that it stands as a volume.
  let shade = 0.85 + 0.35 * in.uvB.z;
  return vec4f(view_albedo(sum, flora.species[u32(in.look.x)].tint.rgb, in.look.y) * in.light * shade, 1.0);
}
