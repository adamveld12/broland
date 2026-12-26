// Ambient occlusion from the depth alone. Comes after frame.wgsl.
@group(1) @binding(0) var ssao_depth: texture_depth_2d;
@group(1) @binding(1) var ssao_half: texture_2d<f32>; // occlusion, distance

override ssao_NEAR: f32;

const ssao_SAMPLES = 12;
// Metres of the reach: a share of the distance, within these.
const ssao_REACH = 0.03;
const ssao_REACH_LEAST = 0.4;
const ssao_REACH_MOST = 6.0;
// Metres between which the effect goes: further, a pixel holds more than it could shade.
const ssao_FADE = vec2f(300.0, 800.0);
const ssao_STRENGTH = 2.2;

@vertex
fn ssao_fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, 1.0 - f32(i & 2u) * 2.0, 0.0, 1.0);
}

// Metres straight ahead; the sky is very far.
fn ssao_distance(at: vec2i) -> f32 {
  let size = vec2i(textureDimensions(ssao_depth));
  return min(ssao_NEAR / max(textureLoad(ssao_depth, clamp(at, vec2i(0), size - 1), 0), 1e-9), 6.0e4);
}

// Camera-relative position of a pixel's centre.
fn ssao_position(at: vec2i) -> vec3f {
  let uv = (vec2f(at) + 0.5) / vec2f(textureDimensions(ssao_depth));
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let ray = frame.invViewProj[0].xyz * ndc.x + frame.invViewProj[1].xyz * ndc.y + frame.invViewProj[3].xyz;
  return ray * ssao_distance(at);
}

// Along one axis, towards the neighbour on the same surface.
fn ssao_slope(at: vec2i, p: vec3f, axis: vec2i) -> vec3f {
  let ahead = ssao_position(at + axis) - p;
  let back = p - ssao_position(at - axis);
  return select(back, ahead, dot(ahead, ahead) < dot(back, back));
}

@fragment
fn ssao_occlusion(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = vec2i(position.xy) * 2;
  let distance = ssao_distance(at);
  if (distance >= ssao_FADE.y) { return vec4f(1.0, distance, 0.0, 0.0); }
  let p = ssao_position(at);
  let across = cross(ssao_slope(at, p, vec2i(1, 0)), ssao_slope(at, p, vec2i(0, 1)));
  var normal = select(-normalize(p), normalize(across), dot(across, across) > 0.0);
  if (dot(normal, p) > 0.0) { normal = -normal; }

  let height = f32(textureDimensions(ssao_depth).y);
  let reach = clamp(distance * ssao_REACH, ssao_REACH_LEAST, ssao_REACH_MOST);
  let radius = clamp(reach / distance * 0.5 * height / length(frame.invViewProj[1].xyz), 3.0, 0.1 * height);
  // A 4 x 4 pattern of turns, which the filter that follows averages out.
  let cell = vec2u(position.xy) % 4u;
  let turn = f32((cell.x * 5u + cell.y * 7u) % 16u) / 16.0;
  var sum = 0.0;
  for (var i = 0; i < ssao_SAMPLES; i++) {
    let share = (f32(i) + 0.5) / f32(ssao_SAMPLES);
    let angle = (f32(i) * 7.0 / f32(ssao_SAMPLES) + turn) * 6.2831853;
    let offset = vec2i(round(vec2f(cos(angle), sin(angle)) * max(share * radius, 1.5)));
    let v = ssao_position(at + offset) - p;
    let square = max(dot(v, v), 1e-6);
    // Above the surface, and near enough to be what shades it.
    sum += max(dot(v, normal) / sqrt(square) - 0.1, 0.0) * max(1.0 - square / (reach * reach), 0.0);
  }
  let fade = 1.0 - smoothstep(ssao_FADE.x, ssao_FADE.y, distance);
  return vec4f(1.0 - clamp(sum / f32(ssao_SAMPLES) * ssao_STRENGTH * 2.0, 0.0, 0.85) * fade, distance, 0.0, 0.0);
}

// Multiplied onto the image: the half-size result, averaged over those at a like distance.
@fragment
fn ssao_apply(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let distance = ssao_distance(vec2i(position.xy));
  let size = vec2i(textureDimensions(ssao_half));
  let first = vec2i(floor(position.xy * 0.5 - 0.5)) - 1;
  var sum = 0.0;
  var weights = 0.0;
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) {
      let texel = textureLoad(ssao_half, clamp(first + vec2i(x, y), vec2i(0), size - 1), 0).rg;
      let weight = max(1.0 - abs(texel.g - distance) / (0.05 * distance), 0.001);
      sum += texel.r * weight;
      weights += weight;
    }
  }
  let open = sum / weights;
  return vec4f(open, open, open, 1.0);
}
