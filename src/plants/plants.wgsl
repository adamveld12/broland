// The lighting code (shade_surface) is prepended by the Plants class.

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

struct Cell {
  origin: vec4f, // camera-relative
  up: vec4f,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<storage, read> cells: array<Cell>;

// One pipeline per layer and level of detail.
override CAPACITY: u32;
override IN_AT: f32;
override IN_WIDTH: f32;
override OUT_AT: f32;
override OUT_WIDTH: f32;
override THIN_NEAR: f32;
override THIN_MIN: f32;
override IMPOSTOR: bool;
override PIVOT: f32;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
  // Dither thresholds: a pixel survives between out and in.
  @location(3) @interpolate(flat) fade: vec2f,
}

@vertex
fn vs(
  @builtin(instance_index) instance: u32,
  @location(0) position: vec3f,
  @location(1) normal: vec4f,
  @location(2) color: vec4f,
  @location(3) place: vec4f, // offset from the cell origin, scale
  @location(4) look: vec4f, // yaw, tint, rank, dryness
) -> Varyings {
  let cell = cells[instance / CAPACITY];
  let base = cell.origin.xyz + place.xyz;
  let distance = length(base);
  let keep = clamp(THIN_NEAR / distance, THIN_MIN, 1.0);
  let grow = saturate((keep * 1.25 - look.z) / (keep * 0.25));
  // Neighbouring levels compute the same value at a shared boundary, so their pixels complement.
  let fadeIn = saturate((distance - IN_AT + IN_WIDTH) / (2.0 * IN_WIDTH));
  let fadeOut = saturate((distance - OUT_AT + OUT_WIDTH) / (2.0 * OUT_WIDTH));

  var out: Varyings;
  if (fadeIn <= 0.0 || fadeOut >= 1.0 || grow <= 0.0) {
    out.position = vec4f(0.0, 0.0, -1.0, 1.0);
    return out;
  }

  let up = cell.up.xyz;
  let east = normalize(cross(select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(up.z) < 0.9), up));
  let north = cross(up, east);
  let yaw = look.x * 6.28318531;
  let a = east * cos(yaw) + north * sin(yaw);
  let b = cross(a, up);

  // Thinned survivors spread out to keep the ground covered.
  let size = place.w * grow;
  let wide = size * min(inverseSqrt(keep), 2.3);
  let tall = size * min(pow(keep, -0.2), 1.3);
  let local = vec3f(position.x * wide, position.y * tall, position.z * wide);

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
  let phase = frame.time * 1.7 + yaw + dot(place.xyz, vec3f(0.23, 0.19, 0.21));
  world += east * (wind * size * min(local.y, 1.0) * 0.09 * (sin(phase) + 0.4 * sin(phase * 2.7)));

  let tint = look.y - 0.5;
  var albedo = color.rgb * color.rgb * (1.0 + 0.5 * tint);
  albedo = mix(albedo, albedo * vec3f(2.1, 1.35, 0.9), look.w * 0.8 + max(tint, 0.0) * 0.3);

  out.position = frame.viewProj * vec4f(world, 1.0);
  out.offset = world;
  out.normal = n;
  out.color = albedo;
  out.fade = vec2f(fadeOut, fadeIn);
  return out;
}

fn light(in: Varyings) -> vec4f {
  return vec4f(shade_surface(in.color, 0.92, normalize(in.normal), in.offset), 1.0);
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
