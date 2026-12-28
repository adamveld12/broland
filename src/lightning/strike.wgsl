// The light of a ground strike's bolt on the drawn scene, with the shadows of trees
// and hills. A pass of its own, while a strike is lit: in the shaders of all surfaces
// it made every frame slower. The colour of a surface is not known here, so what is
// there is brightened by the bolt's light over the light that is on it already.
// Nothing of it is among what those shaders read, for the same reason.
struct Shine {
  // The middle of the bolt and the flash in the cloud: metres from the camera, and brightness.
  bolt: vec4f,
  cloud: vec4f,
}

// Tree shadow cascades, as shadow_Params.
struct Strike {
  matrices: array<mat4x4f, 2>,
  bias: vec4f,
}

@group(1) @binding(0) var strike_depth: texture_depth_2d;
@group(1) @binding(1) var<uniform> shine: Shine;
@group(1) @binding(2) var<uniform> strike: Strike;
@group(1) @binding(3) var strike_trees: texture_depth_2d_array;
@group(1) @binding(4) var strike_land: texture_2d_array<f32>;

// Most that a surface in the dark is brightened.
const strike_MOST = 30.0;
// Share of the light in the cloud that still reaches the ground: the bolt gives the rest.
const strike_BELOW = 0.4;

@vertex
fn strike_fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, 1.0 - f32(i & 2u) * 2.0, 0.0, 1.0);
}

// Camera-relative position of a pixel's centre.
fn strike_position(at: vec2i) -> vec3f {
  let size = vec2i(textureDimensions(strike_depth));
  let uv = (vec2f(at) + 0.5) / vec2f(size);
  let depth = max(textureLoad(strike_depth, clamp(at, vec2i(0), size - 1), 0), 1e-9);
  let p = frame.invViewProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
  return p.xyz / p.w;
}

// Along one axis, towards the neighbour on the same surface.
fn strike_slope(at: vec2i, p: vec3f, axis: vec2i) -> vec3f {
  let ahead = strike_position(at + axis) - p;
  let back = p - strike_position(at - axis);
  return select(back, ahead, dot(ahead, ahead) < dot(back, back));
}

// Share of the bolt's light that passes the trees near the camera.
fn strike_pastTrees(offset: vec3f) -> f32 {
  let strength = 1.0 - smoothstep(330.0, 440.0, length(offset));
  if (strength <= 0.0) { return 1.0; }
  var lit = 0.0;
  var rest = 1.0;
  for (var i = 0u; i < 2u && rest > 0.0; i++) {
    let clip = (strike.matrices[i] * vec4f(offset, 1.0)).xyz;
    let share = rest * saturate((0.99 - max(abs(clip.x), abs(clip.y))) * 10.0);
    if (share > 0.0) {
      lit += share * shadow_cascade(strike_trees, sky_treeSampler, i, clip, strike.bias[i]);
      rest -= share;
    }
  }
  return 1.0 - strength * (1.0 - shadow_THROUGH) * (1.0 - lit - rest);
}

// Share that passes the land at `p`, metres from the planet's centre: all past the two finest windows.
fn strike_pastLand(p: vec3f) -> f32 {
  var sum = 0.0;
  var rest = sky_relief.strength;
  for (var k = 0; k < 2 && rest > 0.0; k++) {
    let w = sky_relief.windows[k];
    let z = dot(p, w.centre);
    if (w.spacing <= 0.0 || z <= 0.0) { continue; }
    let uv = vec2f(dot(p, w.axisU), dot(p, w.axisV)) * (body_RADIUS / (z * w.spacing * f32(textureDimensions(strike_land).x)));
    let share = rest * saturate((0.49 - max(abs(uv.x), abs(uv.y))) * 16.0);
    if (share <= 0.0) { continue; }
    sum += share * textureSampleLevel(strike_land, sky_sampler, uv + 0.5, k, 0.0).x;
    rest -= share;
  }
  return sum + (1.0 - sky_relief.strength + rest);
}

@fragment
fn strike_shine(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = vec2i(position.xy);
  if (textureLoad(strike_depth, at, 0) <= 0.0) { discard; }
  let p = strike_position(at);
  let across = cross(strike_slope(at, p, vec2i(1, 0)), strike_slope(at, p, vec2i(0, 1)));
  var n = select(-normalize(p), normalize(across), dot(across, across) > 0.0);
  if (dot(n, p) > 0.0) { n = -n; }

  let to = shine.bolt.xyz - p;
  let d2 = dot(to, to);
  let facing = max(dot(n, to) / sqrt(max(d2, 1.0)), 0.0);
  var bolt = 6.0 * shine.bolt.w / (1.0 + d2 / 1.6e7) * facing;
  if (bolt > 0.0) { bolt *= strike_pastTrees(p) * strike_pastLand(frame.camUp * frame.camRadius + p); }

  // As shade_lit adds it up.
  let light = sky_lightAt(p);
  let up = dot(n, light.up);
  let there = light.sun * max(dot(n, sky_u.sunDir), 0.0) + light.diffuse * (0.65 + 0.35 * up)
    + sky_GROUND * (light.sun * max(light.muS, 0.0) + light.diffuse) * (0.5 - 0.5 * up)
    + sky_u.night + sky_flashLight(p, n, 0.0, 0.6);
  // The flash in the cloud lit all this from everywhere: part of that goes.
  let above = shine.cloud.xyz - p;
  let a2 = dot(above, above);
  let far = sqrt(max(a2, 1.0));
  let cloud = 2.5 * shine.cloud.w / (1.0 + a2 / 1.6e7)
    * ((0.3 + 0.3 * max(dot(light.up, above) / far, 0.0)) * (0.65 + 0.35 * up) + 0.6 * max(dot(n, above) / far, 0.0));
  let change = sky_FLASH * (bolt - (1.0 - strike_BELOW) * cloud) / max(there, vec3f(1e-6));
  return vec4f(clamp(change, vec3f(strike_BELOW - 1.0), vec3f(strike_MOST)), 0.0);
}
