// The light of a ground strike's bolt on the drawn scene, with the shadows of trees
// and hills. A pass of its own, while a strike is lit: in the shaders of all surfaces
// it made every frame slower. The colour of a surface is not known here, so what is
// there is brightened by the bolt's light over the light that is on it already.
@group(1) @binding(0) var strike_depth: texture_depth_2d;

// Most that a surface in the dark is brightened.
const strike_MOST = 30.0;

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

@fragment
fn strike_shine(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = vec2i(position.xy);
  if (textureLoad(strike_depth, at, 0) <= 0.0) { discard; }
  let p = strike_position(at);
  let across = cross(strike_slope(at, p, vec2i(1, 0)), strike_slope(at, p, vec2i(0, 1)));
  var n = select(-normalize(p), normalize(across), dot(across, across) > 0.0);
  if (dot(n, p) > 0.0) { n = -n; }

  let to = sky_u.strike.xyz - p;
  let d2 = dot(to, to);
  let facing = dot(n, to) / sqrt(max(d2, 1.0));
  if (facing <= 0.0) { discard; }
  let open = shadow_strike(sky_treeMap, sky_treeSampler, sky_trees, p)
    * relief_strike(sky_reliefMap, sky_sampler, sky_relief, frame.camUp * frame.camRadius + p);
  let bolt = sky_FLASH * (6.0 * sky_u.strike.w / (1.0 + d2 / 1.6e7) * facing * open);

  // As shade_lit adds it up.
  let light = sky_lightAt(p);
  let up = dot(n, light.up);
  let there = light.sun * max(dot(n, sky_u.sunDir), 0.0) + light.diffuse * (0.65 + 0.35 * up)
    + sky_GROUND * (light.sun * max(light.muS, 0.0) + light.diffuse) * (0.5 - 0.5 * up)
    + sky_u.night + sky_flashLight(p, n, 0.0, 0.6);
  return vec4f(min(bolt / max(there, vec3f(1e-6)), vec3f(strike_MOST)), 0.0);
}
