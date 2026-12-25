// Forest too far to draw tree by tree, after section 6 of Bruneton and Neyret
// 2012: a pixel is split into sunlit ground, shaded ground and tree crowns,
// each with its own light. Fitted formulas stand in for the paper's tables.

const forest_MAX_DENSITY = ${MAX_DENSITY};
const forest_BLEND_START = ${BLEND_START};
const forest_BLEND_END = ${BLEND_END};

// Matching the leaf colours of the drawn trees.
const forest_CONIFER = vec3f(0.022, 0.065, 0.028);
const forest_BROADLEAF = vec3f(0.055, 0.115, 0.022);
const forest_FLOOR = vec3f(0.022, 0.034, 0.014);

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

// A direction after the vertical scaling that turns crowns into spheres.
fn forest_squash(w: vec3f, up: vec3f, k: f32) -> vec3f {
  return normalize(w - up * (dot(w, up) * (1.0 - k)));
}

// Outgoing radiance of forest at camera + offset. `cover` is the tile's trees
// (share of the densest) and conifer share, `ground` the bare albedo,
// `footprint` the metres one pixel spans.
fn forest_shade(cover: vec2f, ground: vec3f, normal: vec3f, offset: vec3f, footprint: f32) -> vec3f {
  let light = sky_lightAt(offset);
  let up = light.up;
  let n = normalize(normal);
  let l = frame.sunDir;
  let v = -normalize(offset);

  // Single trees, then clumps: each octave fades to its mean before its cells
  // shrink to a pixel or so.
  var clumps = vec3f(0.0);
  for (var i = 0; i < 3; i++) {
    let weight = 1.0 - smoothstep(0.6, 1.5, footprint / f32(forest_CELLS[i]));
    if (weight > 0.0) {
      // Steepened, so that crowns and gaps read as such and not as blur.
      clumps[i] = weight * clamp(1.8 * forest_noise(offset, forest_CELLS[i]), -1.0, 1.0);
    }
  }
  let conifer = saturate(cover.y + 2.5 * clumps.y * min(cover.y, 1.0 - cover.y));
  let trees = cover.x * forest_MAX_DENSITY * max(1.0 + dot(clumps, vec3f(0.8, 0.6, 0.3)), 0.0);

  // Crown height over width, and crown area seen from above.
  let aspect = mix(0.9, 1.9, conifer);
  let area = mix(40.0, 26.0, conifer);
  let squashedN = normalize(n - up * (dot(n, up) * (1.0 - aspect)));
  let squashedV = forest_squash(v, up, 1.0 / aspect);
  let squashedL = forest_squash(l, up, 1.0 / aspect);
  // Optical depth of the crowns, in the squashed space.
  let lambda = trees * dot(squashedN, up) / max(dot(n, up), 0.3);
  // Evenly spaced trees, with their undergrowth, hide more than scattered ones.
  let depth = 1.8 * lambda * area;
  let cv = max(dot(squashedV, squashedN), 0.12);
  let cl = max(dot(squashedL, squashedN), 0.08);
  let tauV = depth / cv;
  let tauL = depth / cl;
  // How far a tree's view and sun projections coincide: 1 opposite the sun.
  let overlap = exp(-0.9 * length(squashedV / cv - squashedL / cl));
  let seen = exp(-tauV);
  let lit = exp(-(tauV + tauL - overlap * min(tauV, tauL)));

  // Ground: darker under trees, and it sees less sky among them.
  let albedo = mix(ground, forest_FLOOR, 0.8 * cover.x);
  let sunGround = light.sun * max(dot(n, l), 0.0);
  let skyGround = light.dome * (0.65 + 0.35 * dot(n, up)) + sky_NIGHT;
  let open = max(exp(-lambda * area), 0.25);
  let below = albedo / 3.14159265 * (lit * sunGround + seen * open * skyGround);

  // Crowns: half of a lone crown is lit when seen side on to the sun, and its
  // neighbours shade more of it the lower the sun.
  let phase = dot(v, l);
  let selfLit = 0.5 + 0.5 * phase;
  let sunlit = selfLit * mix(exp(-0.3 * min(tauL, 4.0)), 1.0, overlap);
  // The hotspot of leaves, and light through the thin edges of backlit crowns.
  let hotspot = 1.0 + 0.6 * exp(-10.0 * (1.0 - phase));
  let back = max(-phase, 0.0);
  let silver = 0.2 * back * back * back * back;
  let daylight = smoothstep(-0.05, 0.25, light.muS);
  let leaf = mix(forest_BROADLEAF, forest_CONIFER, conifer) * max(1.0 + dot(clumps, vec3f(0.7, 0.55, 0.35)), 0.2);
  let sky = mix(0.9, 0.55, saturate(depth));
  let crown = leaf / 3.14159265
    * (light.sun * (daylight * (0.12 + 0.75 * sunlit * hotspot + silver)) + sky * (light.dome + sky_NIGHT));

  return below + (1.0 - seen) * crown;
}
