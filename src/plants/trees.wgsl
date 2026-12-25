// Trees one by one: close-up meshes to about 90 m, then one quad each drawn
// from depth views. The lighting code, common.wgsl, tree.wgsl and the forest's
// light.wgsl are prepended.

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

// Meshes dissolve into quads between these distances.
override FADE_FROM: f32;
override FADE_TO: f32;

const BARK = vec3f(0.09, 0.055, 0.032);

struct Stand {
  species: u32,
  tint: f32,    // -0.5 to 0.5
  density: f32, // trees per square metre around
}

fn stand(look: vec4f) -> Stand {
  let packed = u32(look.y * 255.0 + 0.5);
  return Stand(u32(look.w * 255.0 + 0.5), f32(packed >> 4u) / 15.0 - 0.5, f32(packed & 15u) / 15.0 * forest_MAX_DENSITY);
}

// Lighter trees are yellower.
fn tinted(color: vec3f, tint: f32) -> vec3f {
  return color * (1.0 + 0.6 * tint) * mix(vec3f(1.0), vec3f(1.4, 1.15, 0.85), max(tint, 0.0));
}

// Splits the pixels of a tree between its mesh and its quad. Unrelated to the
// noise that dithers the quad's opacity.
fn fade_noise(pixel: vec2f) -> f32 {
  let p = vec2u(pixel);
  var h = (p.x * 0x8da6b343u) ^ (p.y * 0xd8163841u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32(h >> 8u) / 16777216.0;
}

@vertex
fn quad_vs(
  @builtin(vertex_index) corner: u32,
  @builtin(instance_index) instance: u32,
  @location(3) place: vec4f, // offset from the cell origin, scale
  @location(4) look: vec4f,  // yaw, tint and stand density, rank, species
) -> tree_Varyings {
  let plant = plant_at(instance, place, look);
  let cell = cells[instance / CAPACITY];
  let range = cell.origin.w;
  let distance = plant.distance;
  // The farthest trees leave one by one as the forest shader takes over.
  let keep = 1.0 - smoothstep(0.75 * range, range, distance);
  let grow = saturate((keep * 1.25 - look.z) * 4.0);
  let fade = smoothstep(FADE_FROM, FADE_TO, distance);
  var out: tree_Varyings;
  if (fade <= 0.0 || grow <= 0.0) {
    out.position = vec4f(0.0, 0.0, -1.0, 1.0);
    return out;
  }
  let tree = stand(look);
  let size = plant.size * sqrt(grow);
  let row1 = vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y);
  out = tree_vertex(corner, plant.base, mat3x3f(plant.a, plant.up, plant.b), size, tree.species, frame.sunDir,
    frame.viewProj, 2.0 / (length(row1) * frame.viewport.y));
  // Held still while the tree grows.
  out.info.y = fract(look.x * 13.7 + look.z * 7.3);
  // Depth of the near side of the crown, so that the ground it stands on does not cut it.
  out.position.z *= distance / max(distance - 0.6 * out.info.z, 0.5 * distance);

  // Two heights, so that a neighbour's shadow can end part of the way up.
  let at = plant.base + plant.up * (tree_data.species[tree.species].z * size * select(0.3, 0.85, corner > 1u));
  let light = sky_lightLifted(at, 1.2 * out.info.z);
  let v = -plant.base / distance;
  // Toward the far forest's averages with distance.
  let far = smoothstep(0.0, 0.8, distance / range);
  let parts = forest_parts(tree.density, 1.0 - f32(tree.species), vec3f(0.0), 0.0, 1.0, cell.normal.xyz, v, frame.sunDir, light);
  let average = tinted(parts.crown, tree.tint) * far;
  out.color = vec4f(light.sun * tree_phase(v, frame.sunDir) * (1.0 - far), fade);
  out.extra = vec4f((light.dome + sky_NIGHT) * (1.0 - far), tree.tint);
  out.layers.z = pack2x16float(average.rg);
  out.layers.w = pack2x16float(vec2f(average.b, tree.density));
  return out;
}

@fragment
fn quad_fs(in: tree_Varyings) -> @location(0) vec4f {
  let hit = tree_fragment(in);
  if (!tree_covers(in, hit.alpha) || fade_noise(in.position.xy) >= in.color.w) { discard; }
  let albedo = select(tinted(tree_albedo(u32(in.info.w)), in.extra.w), BARK, hit.bark);
  let low = unpack2x16float(in.layers.z);
  let high = unpack2x16float(in.layers.w);
  let color = tree_shade(albedo, in.color.rgb, in.extra.rgb, hit.path, hit.sky, hit.below, high.y);
  return vec4f(color + vec3f(low, high.x), 1.0);
}

struct MeshVaryings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  // Position in radii about the tree's centre.
  @location(1) local: vec3f,
  // rgb: albedo as its square root; a: share of sky seen.
  @location(2) color: vec4f,
  // Towards the sun in the tree's axes.
  @location(3) @interpolate(flat) sun: vec3f,
  // Radius in metres, height of the top in radii above the centre, tint, density.
  @location(4) @interpolate(flat) shape: vec4f,
  @location(5) @interpolate(flat) species: u32,
  @location(6) @interpolate(flat) fade: f32,
}

@vertex
fn mesh_vs(
  @location(0) position: vec3f,
  @location(1) color: vec4f,
  @location(3) place: vec4f,
  @location(4) look: vec4f,
  @location(5) cell: u32,
) -> MeshVaryings {
  let plant = plant_at(cell * CAPACITY, place, look);
  let tree = stand(look);
  let shape = tree_data.species[tree.species];
  let axes = mat3x3f(plant.a, plant.up, plant.b);
  let height = position.y * plant.size;
  // Outer and upper parts sway most.
  let sway = saturate(height / 12.0) * min(length(position.xz), 1.0) * (1.0 - smoothstep(40.0, 80.0, plant.distance));
  let phase = frame.time * 1.7 + look.x * 6.28318531;
  var out: MeshVaryings;
  out.offset = plant.base + axes * (position * plant.size) + plant.east * (sway * 0.09 * (sin(phase) + 0.4 * sin(phase * 2.7)));
  out.position = frame.viewProj * vec4f(out.offset, 1.0);
  out.local = (position - vec3f(0.0, shape.x, 0.0)) / shape.y;
  out.color = color;
  out.sun = frame.sunDir * axes;
  out.shape = vec4f(shape.y * plant.size, (shape.z - shape.x) / shape.y, tree.tint, tree.density);
  out.species = tree.species;
  out.fade = smoothstep(FADE_FROM, FADE_TO, plant.distance);
  return out;
}

@fragment
fn mesh_fs(in: MeshVaryings) -> @location(0) vec4f {
  if (fade_noise(in.position.xy) < in.fade) { discard; }
  return mesh_light(in);
}

// For meshes short of the fade: without a discard the GPU shades only visible pixels.
@fragment
fn mesh_solid_fs(in: MeshVaryings) -> @location(0) vec4f {
  return mesh_light(in);
}

fn mesh_light(in: MeshVaryings) -> vec4f {
  let radius = in.shape.x;
  let path = tree_path(in.species, in.local, in.sun, radius, 0.0);
  // Other trees' shadows, looked up where the sun enters this crown.
  let light = sky_lightLifted(in.offset, path + 0.5);
  let linear = in.color.rgb * in.color.rgb;
  // Bark is redder than it is green, and keeps its colour.
  let albedo = select(tinted(linear, in.shape.z), linear, linear.r > linear.g);
  let direct = light.sun * tree_phase(-normalize(in.offset), frame.sunDir);
  let below = max(in.shape.y - in.local.y, 0.0) * radius;
  return vec4f(tree_shade(albedo, direct, light.dome + sky_NIGHT, path, in.color.a, below, in.shape.w), 1.0);
}
