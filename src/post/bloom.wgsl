@fragment
fn post_bloomDown(in: post_Vertex) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(post_source));
  var c = post_tap(in.uv) * 4.0;
  c += post_tap(in.uv + vec2f(-t.x, -t.y)) + post_tap(in.uv + vec2f(t.x, -t.y));
  c += post_tap(in.uv + vec2f(-t.x, t.y)) + post_tap(in.uv + vec2f(t.x, t.y));
  // Capped so the sun disc gives a halo rather than washing out the frame.
  return vec4f(min(c / 8.0, vec3f(120.0 / max(post_u.exposure, 1.0))), 1.0);
}

fn post_tent(uv: vec2f) -> vec3f {
  let t = 1.0 / vec2f(textureDimensions(post_source));
  var c = post_tap(uv) * 4.0;
  c += (post_tap(uv + vec2f(t.x, 0.0)) + post_tap(uv - vec2f(t.x, 0.0))
    + post_tap(uv + vec2f(0.0, t.y)) + post_tap(uv - vec2f(0.0, t.y))) * 2.0;
  c += post_tap(uv + t) + post_tap(uv - t) + post_tap(uv + vec2f(t.x, -t.y)) + post_tap(uv + vec2f(-t.x, t.y));
  return c / 16.0;
}

// Blended additively onto the next larger level.
@fragment
fn post_bloomUp(in: post_Vertex) -> @location(0) vec4f {
  return vec4f(post_tent(in.uv), 1.0);
}

// Blended onto the image by its alpha: a mix, so that the light stays the same in all.
@fragment
fn post_bloomMix(in: post_Vertex) -> @location(0) vec4f {
  return vec4f(post_tap(in.uv) / post_u.bloomLevels, post_u.bloom);
}
