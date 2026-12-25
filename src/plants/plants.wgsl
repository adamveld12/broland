// The lighting code (shade_occluded) and common.wgsl are prepended by the Plants class.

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

// One pipeline per layer and level of detail.
override IN_AT: f32;
override IN_WIDTH: f32;
override OUT_AT: f32;
override OUT_WIDTH: f32;
override IMPOSTOR: bool;
override PIVOT: f32;
// Metres the shadow lookup moves towards the sun, per unit of width.
override LIFT: f32;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
  // Dither thresholds: a pixel survives between out and in.
  @location(3) @interpolate(flat) fade: vec2f,
  // Share of the sky in sight, and the shadow lookup's lift.
  @location(4) shade: vec2f,
}

@vertex
fn vs(
  @builtin(instance_index) instance: u32,
  @location(0) position: vec3f,
  @location(1) normal: vec4f,
  @location(2) color: vec4f,
  @location(3) place: vec4f, // offset from the cell origin, scale
  @location(4) look: vec4f, // yaw, tint and stand density, rank, dryness
) -> Varyings {
  let plant = plant_at(instance, place, look);
  let base = plant.base;
  let distance = plant.distance;
  // Neighbouring levels compute the same value at a shared boundary, so their pixels complement.
  let fadeIn = saturate((distance - IN_AT + IN_WIDTH) / (2.0 * IN_WIDTH));
  let fadeOut = saturate((distance - OUT_AT + OUT_WIDTH) / (2.0 * OUT_WIDTH));

  var out: Varyings;
  if (fadeIn <= 0.0 || fadeOut >= 1.0 || plant.grow <= 0.0) {
    out.position = vec4f(0.0, 0.0, -1.0, 1.0);
    return out;
  }

  let up = plant.up;
  let a = plant.a;
  let b = plant.b;
  let size = plant.size;
  let tall = plant.tall;
  let local = vec3f(position.x * plant.wide, position.y * tall, position.z * plant.wide);

  var world: vec3f;
  var n: vec3f;
  if (IMPOSTOR) {
    let view = base / distance;
    let right = normalize(cross(view, up));
    let rise = cross(right, view);
    // Turn about a point inside the crown, so it keeps its area seen from above.
    let height = tall * PIVOT;
    world = base + up * height + right * local.x + rise * (local.y - height);
    n = normalize(right * normal.x + up * normal.y - view * normal.z);
  } else {
    world = base + a * local.x + up * local.y + b * local.z;
    n = normalize(a * normal.x + up * normal.y + b * normal.z);
  }
  // Foliage passes light: bend normals skyward, and further towards a sun behind them,
  // so that undersides and shaded sides never turn black.
  let behind = max(-dot(n, frame.sunDir), 0.0);
  n = normalize(n + up * 0.5 + frame.sunDir * (0.1 + 0.7 * behind));
  let wind = color.a * (1.0 - smoothstep(40.0, 90.0, distance));
  let phase = frame.time * 1.7 + look.x * 6.28318531 + dot(place.xyz, vec3f(0.23, 0.19, 0.21));
  world += plant.east * (wind * size * min(local.y, 1.0) * 0.09 * (sin(phase) + 0.4 * sin(phase * 2.7)));

  let packed = u32(look.y * 255.0 + 0.5);
  let tint = f32(packed >> 4u) / 15.0 - 0.5;
  // MAX_TREE_DENSITY, over a canopy about 11 m tall at scale 1.
  let density = f32(packed & 15u) / 15.0 * 0.02;
  let depth = max(11.0 * size - local.y, 0.0);
  var albedo = color.rgb * color.rgb * (1.0 + 0.5 * tint);
  albedo = mix(albedo, albedo * vec3f(2.1, 1.35, 0.9), look.w * 0.8 + max(tint, 0.0) * 0.3);

  out.position = frame.viewProj * vec4f(world, 1.0);
  out.offset = world;
  out.normal = n;
  out.color = albedo;
  out.fade = vec2f(fadeOut, fadeIn);
  out.shade = vec2f(sky_standOpenness(density, depth), LIFT * plant.wide);
  return out;
}

fn light(in: Varyings) -> vec4f {
  return vec4f(shade_occluded(in.color, 0.92, normalize(in.normal), in.offset, in.shade.x, in.shade.y), 1.0);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let dither = fract(52.9829189 * fract(dot(floor(in.position.xy), vec2f(0.06711056, 0.00583715))));
  if (dither < in.fade.x || dither >= in.fade.y) { discard; }
  return light(in);
}

// For cells that no level change crosses: without a discard the GPU shades only visible pixels.
@fragment
fn fs_solid(in: Varyings) -> @location(0) vec4f {
  return light(in);
}
