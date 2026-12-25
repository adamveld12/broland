// The light of a forest seen from far away, after section 6 of Bruneton and
// Neyret 2012: a patch is split into sunlit ground, shaded ground and tree
// crowns. Fitted formulas stand in for the paper's tables. Trees drawn one by
// one fade to these averages, so that they meet the far forest without a seam.

const forest_MAX_DENSITY = ${MAX_DENSITY};

const forest_FLOOR = vec3f(0.022, 0.034, 0.014);

struct forest_Parts {
  ground: vec3f, // radiance of the ground visible between the trees
  crown: vec3f,  // radiance of the visible crowns
  seen: f32,     // share of the pixel that is ground
}

// A direction after the vertical scaling that turns crowns into spheres.
fn forest_squash(w: vec3f, up: vec3f, k: f32) -> vec3f {
  return normalize(w - up * (dot(w, up) * (1.0 - k)));
}

// Sunlit slopes are lighter than level ground and slopes turned away darker.
fn forest_slope(n: vec3f, up: vec3f, l: vec3f) -> f32 {
  return clamp(1.0 + 1.1 * (dot(n, l) - dot(up, l)), 0.45, 1.7);
}

// `trees` per square metre, `tint` their crowns' albedo, `ground` the bare albedo,
// `cover` the stand's share of the densest forest, `shade` a variation of the
// leaf colour, `v` towards the eye.
fn forest_parts(trees: f32, tint: vec3f, ground: vec3f, cover: f32, shade: f32, n: vec3f, v: vec3f,
    l: vec3f, light: sky_Light) -> forest_Parts {
  let up = light.up;
  // Dark crowns are taken for conifers, which are taller and narrower.
  let conifer = 1.0 - smoothstep(0.045, 0.09, tint.g);
  // Crown height over width, and crown area seen from above.
  let aspect = mix(0.9, 1.9, conifer);
  let area = mix(40.0, 26.0, conifer);
  let squashedN = normalize(n - up * (dot(n, up) * (1.0 - aspect)));
  let squashedV = forest_squash(v, up, 1.0 / aspect);
  let squashedL = forest_squash(l, up, 1.0 / aspect);
  // Optical depth of the crowns, in the squashed space.
  let lambda = trees * dot(squashedN, up) / max(dot(n, up), 0.3);
  // Evenly spaced trees, with their undergrowth, hide more than scattered ones.
  let depth = (0.8 + min(trees / forest_MAX_DENSITY, 1.0)) * lambda * area;
  let cv = max(dot(squashedV, squashedN), 0.12);
  let cl = max(dot(squashedL, squashedN), 0.08);
  let tauV = depth / cv;
  let tauL = depth / cl;
  // How far a tree's view and sun projections coincide: 1 opposite the sun.
  let overlap = exp(-0.9 * length(squashedV / cv - squashedL / cl));
  let seen = exp(-tauV);
  let lit = exp(-(tauV + tauL - overlap * min(tauV, tauL)));

  // Ground: darker under trees, and it sees less sky among them.
  // The forest floor follows the stand, not `trees`: a gap between crowns is not a meadow.
  let albedo = mix(ground, forest_FLOOR, 0.8 * cover);
  let sunGround = light.sun * max(dot(n, l), 0.0);
  let skyGround = light.dome * (0.65 + 0.35 * dot(n, up)) + sky_NIGHT;
  let open = max(exp(-lambda * area), 0.25);
  let below = albedo / 3.14159265 * (lit / max(seen, 1e-4) * sunGround + open * skyGround);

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
  // Brighter than the mean tint, to match the drawn trees' sunlit leaves; broad
  // crowns catch more of the sun than pointed ones.
  let leaf = mix(1.85, 1.35, conifer) * tint * shade;
  let sky = mix(0.8, 0.5, saturate(depth));
  let crown = leaf / 3.14159265
    * (light.sun * (forest_slope(n, up, l) * daylight * (0.16 + 0.95 * sunlit * hotspot + silver))
      + sky * (light.dome + sky_NIGHT));
  return forest_Parts(below, crown, seen);
}
