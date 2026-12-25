// Ground with forest on it: the far shader, after the trees' own averages near.
// light.wgsl is prepended.

// Cells of the three octaves of texture, in whole metres.
const forest_CELLS = vec3i(9, 27, 90);

fn forest_hash(cell: vec3i) -> f32 {
  let n = bitcast<vec3u>(cell) * vec3u(0x8da6b343u, 0xd8163841u, 0xcb1ab31fu);
  var h = (n.x ^ n.y ^ n.z) * 0x2c1b3c6du;
  h ^= h >> 15u;
  h *= 0x297a2d39u;
  return f32(h >> 8u) / 16777216.0;
}

// Value noise in [-1, 1] fixed to the ground. The lattice is tilted off the
// axes by thirds of integers, so that whole cells stay exact.
fn forest_noise(offset: vec3f, size: i32) -> f32 {
  let v = detail.cell;
  let whole = vec3i(dot(vec3i(2, 1, 2), v), dot(vec3i(-2, 2, 1), v), dot(vec3i(-1, -2, 2), v));
  let span = 3 * size;
  var base = whole / span;
  base -= select(vec3i(0), vec3i(1), whole - base * span < vec3i(0));
  let rotation = mat3x3f(2.0, -2.0, -1.0, 1.0, 2.0, -2.0, 2.0, 1.0, 2.0) * (1.0 / 3.0);
  let q = vec3f(whole - base * span) / f32(span) + rotation * ((offset + detail.fraction) / f32(size));
  let low = floor(q);
  let c = base + vec3i(low);
  let t = q - low;
  let u = t * t * (3.0 - 2.0 * t);
  let x00 = mix(forest_hash(c), forest_hash(c + vec3i(1, 0, 0)), u.x);
  let x10 = mix(forest_hash(c + vec3i(0, 1, 0)), forest_hash(c + vec3i(1, 1, 0)), u.x);
  let x01 = mix(forest_hash(c + vec3i(0, 0, 1)), forest_hash(c + vec3i(1, 0, 1)), u.x);
  let x11 = mix(forest_hash(c + vec3i(0, 1, 1)), forest_hash(c + vec3i(1, 1, 1)), u.x);
  return 2.0 * mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z) - 1.0;
}

// `near` is the plain ground's radiance, `cover` the tile's trees (share of the
// densest) and conifer share, `albedo` the bare ground's, `footprint` the metres
// one pixel spans, `range` how far trees are drawn one by one.
fn forest_shade(near: vec3f, cover: vec2f, albedo: vec3f, normal: vec3f, offset: vec3f,
    footprint: f32, range: f32) -> vec3f {
  let distance = length(offset);
  let wooded = saturate(8.0 * cover.x);
  // The ground between the trees turns into its average, then the crowns appear
  // on it as the trees themselves thin out.
  let toAverage = smoothstep(0.0, 0.8, distance / range) * wooded;
  if (toAverage <= 0.02) { return near; }
  let canopy = smoothstep(0.73, 1.0, distance / range) * wooded;

  // Single trees, then clumps: each octave fades to its mean before its cells
  // shrink to a pixel or so.
  var clumps = vec3f(0.0);
  if (canopy > 0.0) {
    for (var i = 0; i < 3; i++) {
      let weight = 1.0 - smoothstep(0.6, 1.5, footprint / f32(forest_CELLS[i]));
      if (weight > 0.0) {
        // Steepened, so that crowns and gaps read as such and not as blur.
        clumps[i] = weight * clamp(1.8 * forest_noise(offset, forest_CELLS[i]), -1.0, 1.0);
      }
    }
  }
  let conifer = saturate(cover.y + 2.5 * clumps.y * min(cover.y, 1.0 - cover.y));
  let trees = cover.x * forest_MAX_DENSITY * max(1.0 + dot(clumps, vec3f(0.8, 0.6, 0.3)), 0.0);
  // Looked up above the canopy, whose own shade the formulas already hold.
  let light = sky_lightAt(offset + frame.sunDir * 25.0);
  let parts = forest_parts(trees, conifer, albedo, cover.x, max(1.0 + dot(clumps, vec3f(0.7, 0.55, 0.35)), 0.2),
    normalize(normal), -offset / distance, frame.sunDir, light);
  return mix(mix(near, parts.ground, toAverage), parts.crown, (1.0 - parts.seen) * canopy);
}
