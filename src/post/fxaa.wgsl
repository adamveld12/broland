// After Timothy Lottes, FXAA 3.11 (quality). Works on encoded colour, whose steps are even to the eye.

// Least contrast that is an edge: of the brightest neighbour, and in all.
const post_EDGE = 0.125;
const post_EDGE_DARK = 0.04;
// Most that a lone pixel is blended with its surroundings.
const post_SUBPIXEL = 0.5;
const post_STEPS = 10;

fn post_luma(uv: vec2f) -> f32 {
  return dot(post_tap(uv), vec3f(0.299, 0.587, 0.114));
}

@fragment
fn post_fxaa(in: post_Vertex) -> @location(0) vec4f {
  let uv = in.uv;
  let t = 1.0 / vec2f(textureDimensions(post_source));
  let centre = post_tap(uv);
  let m = dot(centre, vec3f(0.299, 0.587, 0.114));
  let n = post_luma(uv - vec2f(0.0, t.y));
  let s = post_luma(uv + vec2f(0.0, t.y));
  let w = post_luma(uv - vec2f(t.x, 0.0));
  let e = post_luma(uv + vec2f(t.x, 0.0));
  let high = max(m, max(max(n, s), max(w, e)));
  let range = high - min(m, min(min(n, s), min(w, e)));
  if (range < max(post_EDGE_DARK, high * post_EDGE)) { return vec4f(centre, 1.0); }

  let nw = post_luma(uv - t);
  let se = post_luma(uv + t);
  let ne = post_luma(uv + vec2f(t.x, -t.y));
  let sw = post_luma(uv + vec2f(-t.x, t.y));
  let horizontal = abs(nw + sw - 2.0 * w) + 2.0 * abs(n + s - 2.0 * m) + abs(ne + se - 2.0 * e)
    >= abs(nw + ne - 2.0 * n) + 2.0 * abs(w + e - 2.0 * m) + abs(sw + se - 2.0 * s);

  // The edge runs along `along`, between this pixel and the neighbour across it that differs more.
  let before = select(w, n, horizontal);
  let after = select(e, s, horizontal);
  let isBefore = abs(before - m) >= abs(after - m);
  let across = select(vec2f(t.x, 0.0), vec2f(0.0, t.y), horizontal) * select(1.0, -1.0, isBefore);
  let along = select(vec2f(0.0, t.y), vec2f(t.x, 0.0), horizontal);
  let edge = 0.5 * (m + select(after, before, isBefore));
  let enough = 0.25 * max(abs(before - m), abs(after - m));

  // To both ends of the edge, in texels, in growing strides.
  let start = uv + 0.5 * across;
  var back = 1.0;
  var ahead = 1.0;
  var backEnd = post_luma(start - along) - edge;
  var aheadEnd = post_luma(start + along) - edge;
  for (var i = 1; i < post_STEPS; i++) {
    let backDone = abs(backEnd) >= enough;
    let aheadDone = abs(aheadEnd) >= enough;
    if (backDone && aheadDone) { break; }
    let stride = select(select(1.5, 2.0, i > 3), 4.0, i > 6);
    if (!backDone) {
      back += stride;
      backEnd = post_luma(start - along * back) - edge;
    }
    if (!aheadDone) {
      ahead += stride;
      aheadEnd = post_luma(start + along * ahead) - edge;
    }
  }
  // Only on the side of the edge that the nearer end turns away from.
  let end = select(aheadEnd, backEnd, back < ahead);
  let turns = (end < 0.0) != (m < edge);
  let slope = select(0.0, 0.5 - min(back, ahead) / (back + ahead), turns);

  let mean = (2.0 * (n + s + w + e) + nw + ne + sw + se) / 12.0;
  let lone = smoothstep(0.0, 1.0, abs(mean - m) / range);
  return vec4f(post_tap(uv + across * max(slope, lone * lone * post_SUBPIXEL)), 1.0);
}
