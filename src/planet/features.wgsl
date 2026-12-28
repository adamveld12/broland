// Vector features in a tile's height grid: z = b * ze + (1 - b) * zo with b
// combined by max (Bruneton and Neyret 2008, section 5.2). Mirrors
// shapeHeight in src/vector/shape.ts, which also documents the layout of
// `shape`; positions are metres relative to the tile centre.

@group(0) @binding(6) var<storage, read> shape: array<f32>;

struct Shaped {
  height: f32,
  // x: bed under water or wet edge, y: stony bank, z: road coverage, w: share
  // of a texel covered by water too thin to shape the ground. All are shares
  // of a texel's true area, not of the padded footprint.
  material: vec4f,
  blend: f32, // b
  growth: f32, // share of the forest that the features leave
  paving: f32, // packed colour of the road covering most, src/roads/profile.ts
  water: f32, // share of a texel under inland water, where no snow lies
}

fn shape_vec(at: u32) -> vec3f {
  return vec3f(shape[at], shape[at + 1u], shape[at + 2u]);
}

// x: distance to the segment at `at`, y: position along it.
fn shape_segment(at: u32, p: vec3f) -> vec2f {
  let a = shape_vec(at);
  let d = shape_vec(at + 4u) - a;
  let along = saturate(dot(p - a, d) / max(dot(d, d), 1e-6));
  return vec2f(length(p - a - along * d), along);
}

// Signed distance to an area's outline, negative inside.
fn shape_area(at: u32, p: vec3f) -> f32 {
  let first = u32(shape[at + 8u]);
  let count = u32(shape[at + 9u]);
  let e1 = shape_vec(at);
  let e2 = shape_vec(at + 4u);
  var nearest = 1e9;
  var inside = false;
  for (var i = 0u; i < count; i++) {
    let s = shape_SEGMENTS + (first + i) * shape_STRIDE;
    nearest = min(nearest, shape_segment(s, p).x);
    let a = shape_vec(s) - p;
    let b = shape_vec(s + 4u) - p;
    let au = dot(a, e1);
    let av = dot(a, e2);
    let bu = dot(b, e1);
    let bv = dot(b, e2);
    if ((av > 0.0) != (bv > 0.0)) {
      if (au + (bu - au) * -av / (bv - av) > 0.0) { inside = !inside; }
    }
  }
  return select(nearest, -nearest, inside);
}

// Share of a texel at signed distance `d` from an edge that lies between `lo`
// and `hi` from it.
fn shape_cover(d: f32, lo: f32, hi: f32, texel: f32) -> f32 {
  return saturate((min(d + 0.5 * texel, hi) - max(d - 0.5 * texel, lo)) / texel);
}

// x: water with a thin wet edge, y: a bank `width` metres wide that fades out.
fn shape_shore(d: f32, width: f32, texel: f32) -> vec2f {
  let water = shape_cover(d, -1e9, 0.0, texel);
  let bank = shape_cover(d, 0.0, 0.5 * width, texel) + 0.5 * shape_cover(d, 0.5 * width, width, texel);
  return vec2f(max(water, 0.4 * shape_cover(d, 0.0, 1.0, texel)), bank);
}

fn shape_ramp(a: f32, b: f32, x: f32) -> f32 {
  let t = saturate((x - a) / (b - a));
  return 1.0 - t * t * (3.0 - 2.0 * t);
}

struct Plotted {
  color: vec4f, // linear albedo times coverage, and coverage
  field: f32,   // share under fields or cobbles, where no trees stand; not under yards
  paved: f32,   // share under cobbles
}

// Lawn, garden (its green), meadow, wheat, barley, rapeseed, ploughed, cobbles,
// yard (its earth), as PLOTS in src/towns/types.ts, and how strongly their crop
// rows show. Cobbles are of the road surface's colour, src/roads/profile.ts.
const shape_PLOT_COLORS = array<vec3f, 9>(vec3f(0.075, 0.125, 0.035), vec3f(0.06, 0.11, 0.03), vec3f(0.096, 0.135, 0.042),
  vec3f(0.19, 0.155, 0.065), vec3f(0.18, 0.145, 0.078), vec3f(0.22, 0.18, 0.048), vec3f(0.125, 0.088, 0.052),
  vec3f(0.15, 0.14, 0.125), vec3f(0.115, 0.092, 0.064));
const shape_PLOT_ROWS = array<f32, 9>(0.0, 0.0, 0.0, 0.18, 0.18, 0.05, 0.18, 0.0, 0.0);
const shape_COBBLES = 7u;
const shape_YARD = 8u;

// The yards and fields at a texel, box filtered over it, later ones over
// earlier. `slow` varies their brightness, `rough` that of the fields' edges and
// where grass grows in a yard.
fn shape_plots(p: vec3f, texel: f32, slow: f32, rough: f32) -> Plotted {
  var color = vec4f(0.0);
  var field = 0.0;
  var paved = 0.0;
  let count = u32(shape[2]);
  if (count == 0u) { return Plotted(color, field, paved); }
  let first = u32(shape[3]);
  // Only the plots listed for the texel's bin.
  let index = first + count * shape_STRIDE;
  let bin = floor(vec2f(dot(p, shape_vec(index)), dot(p, shape_vec(index + 3u))) + 0.5 * f32(shape_BINS));
  if (any(bin != clamp(bin, vec2f(0.0), vec2f(f32(shape_BINS - 1u))))) { return Plotted(color, field, paved); }
  let cell = index + 6u + u32(bin.y) * shape_BINS + u32(bin.x);
  let lists = index + 7u + shape_BINS * shape_BINS;
  let last = u32(shape[cell + 1u]);
  for (var i = u32(shape[cell]); i < last; i++) {
    let at = first + u32(shape[lists + i]) * shape_STRIDE;
    let d = p - shape_vec(at);
    let half = shape[at + 3u];
    let deep = shape[at + 7u];
    // Across the plot and along its depth, the way the rows run.
    let u = dot(d, shape_vec(at + 8u));
    let v = dot(d, shape_vec(at + 4u));
    let cover = shape_cover(u, -half, half, texel) * shape_cover(v, -deep, deep, texel);
    if (cover <= 0.0) { continue; }
    let code = u32(shape[at + 11u]);
    let kind = code & 15u;
    var own = shape_PLOT_COLORS[kind];
    if (kind == 1u) {
      // Beds of soil and of green, 1.2 m from row to row.
      let wave = abs(2.0 * fract(u / 1.2) - 1.0);
      let soil = mix(0.5, saturate((wave - 0.5) * 0.6 / texel + 0.5), saturate(1.2 / texel - 2.0));
      own = mix(own, vec3f(0.09, 0.062, 0.04), soil);
    } else if (kind == shape_COBBLES) {
      // Courses of stones.
      own *= 1.0 + 0.1 * sin(6.2831853 * v / 0.5) * saturate(0.5 / texel - 2.0);
    } else if (kind == shape_YARD) {
      // Trodden earth, with short grass of the lawn's green in patches.
      own = mix(own, shape_PLOT_COLORS[0], smoothstep(-0.2, 0.2, rough));
    } else {
      own *= 1.0 + shape_PLOT_ROWS[kind] * sin(6.2831853 * u / 0.8) * saturate(0.8 / texel - 2.0);
    }
    // Paving and yards are of one tone from plot to plot, or their strips would show.
    let fielded = kind >= 2u && kind != shape_YARD;
    let shade = select(0.91 + 0.18 * f32(hash(vec3i(i32(code >> 4u), 0, 0), 0x5107u) & 1023u) / 1023.0, 1.0, kind >= shape_COBBLES);
    own *= shade * (1.0 + slow);
    var tinted = own * cover;
    // A darker, rough green edge round fields.
    if (fielded && kind != shape_COBBLES) {
      let inner = shape_cover(u, 0.8 - half, half - 0.8, texel) * shape_cover(v, 0.8 - deep, deep - 0.8, texel);
      tinted = own * inner + vec3f(0.045, 0.075, 0.024) * (1.0 + 0.6 * rough) * (cover - inner);
    }
    color = vec4f(tinted, cover) + color * (1.0 - cover);
    field = select(0.0, cover, fielded) + field * (1.0 - cover);
    paved = select(0.0, cover, kind == shape_COBBLES) + paved * (1.0 - cover);
  }
  return Plotted(color, field, paved);
}

// `spacing` is that of the mesh the features shape, `texel` that of the samples
// their tints are for.
fn shape_height(p: vec3f, raw: f32, level_set: u32, spacing: f32, texel: f32) -> Shaped {
  let pad = shape_DIAGONAL * spacing;
  var b = 0.0;
  var weight = 0.0;
  var level = 0.0;
  var bed = 1e9;
  var island = -1e9;
  var beach = 0.0;
  var material = vec4f(0.0);
  var paving = 0.0;
  var water = 0.0;
  // Trees thin out around 13 m from water, as src/plants places them, and keep
  // a verge of 4 m along roads; a texel loses the share of it so cleared.
  var cleared = 0.0;
  // A town's clearing, apart, as an island under it keeps it.
  var thinned = 0.0;
  let soft = max(texel, 15.0);
  let verge = max(texel, 2.0);
  // The roads' own blend: x their weight, y its weighted height, z the largest
  // b, w the same for a footprint that ends just beyond the road.
  var roads = vec4f(0.0);
  // Each river's bed is its nearest segment's, or lower reaches would cut a
  // slope too deep; only different rivers' beds are compared.
  var river = 0xffffffffu;
  var nearest = 1e9;
  var river_bed = 1e9;
  let segments = u32(shape[0]);
  for (var i = 0u; i < segments; i++) {
    let at = shape_SEGMENTS + i * shape_STRIDE;
    let flags = u32(shape[at + 11u]);
    if (((flags >> 1u) & 1u) != level_set) { continue; }
    let road = (flags & 1u) == 1u;
    let half = shape[at + 8u];
    let outer = shape[at + 9u] + pad;
    let near = shape_segment(at, p);
    let d = near.x;
    // A deck leaves the ground and the water alone; only low ones keep trees off.
    let deck = (flags >> 2u) & 3u;
    if (road && deck != 0u) {
      if (deck == 1u) { cleared = max(cleared, shape_cover(d - half, -2.0 * half - 4.0, 4.0, verge)); }
      continue;
    }
    let reach = select(13.0, 4.0, road);
    cleared = max(cleared, shape_cover(d - half, -2.0 * half - reach, reach, select(soft, verge, road)));
    // A line wider than a texel fills it.
    let thin = max(saturate(1.0 - d / texel) * saturate(2.0 * half / texel), shape_cover(d - half, -2.0 * half, 0.0, texel) * step(texel, 2.0 * half));
    if (!road) { water = max(water, thin); }
    // Roads level the ground to coarser tiles than water carves it, or their
    // cuttings would jump between levels of detail.
    if (half * select(1.0, 4.0, road) < spacing) {
      // Only the colour of the covered share.
      if (!road) { material.w = max(material.w, thin); }
      else if (thin > material.z) { material.z = thin; paving = shape[at + 10u]; }
      continue;
    }
    if (d >= outer) { continue; }
    let surface = mix(shape[at + 3u], shape[at + 7u], near.y);
    let inner = half + pad;
    var ze = surface;
    var bi: f32;
    if (road) {
      bi = shape_ramp(inner, outer, d);
      // A segment that ends short of the point gives way to the one beside it,
      // or a road on a slope would be saw-toothed.
      let e = shape_vec(at + 4u) - shape_vec(at);
      let length2 = max(dot(e, e), 1e-6);
      let past = dot(p - shape_vec(at), e) / length2 - near.y;
      // Beside a deck the ground ends in a short slope under the abutment.
      let ends = (flags >> 4u) & 3u;
      var kept = 1.0;
      var seat = surface;
      if (((ends & 1u) != 0u && past < 0.0 && near.y == 0.0) || ((ends & 2u) != 0u && past > 0.0 && near.y == 1.0)) {
        let beyond = abs(past) * sqrt(length2);
        kept = saturate(1.0 - (beyond - shape_ABUTMENT_SEAT) / shape_ABUTMENT_SLOPE);
        if (beyond < shape_ABUTMENT_SEAT) { seat = mix(shape[at + 3u], shape[at + 7u], near.y + past); }
      }
      bi *= kept;
      let w = bi / (1.01 - bi) / (1.0 + 16.0 * past * past * length2);
      roads = vec4f(roads.x + w, roads.y + w * seat, max(roads.z, bi), max(roads.w, shape_ramp(inner, inner + 2.0, d) * kept));
      // No colour round the end of a road; joints bend too little to leave a gap.
      let covered = select(saturate((half - d) / texel + 0.5), thin, half < texel);
      if (covered > material.z && past * past * length2 < 2.0) { material.z = covered; paving = shape[at + 10u]; }
      continue;
    } else {
      let depth = shape[at + 10u];
      let crest = inner + min(0.3 * (shape[at + 9u] - half), 6.0);
      if (d < inner) {
        // Rounded cross-section.
        let q = d / inner;
        ze = surface - depth * (1.0 - q * q);
      } else {
        ze = surface + min(0.5, (d - inner) * 2.0 * depth / inner);
      }
      if ((flags >> 6u) != river) {
        bed = min(bed, river_bed);
        river = flags >> 6u;
        nearest = 1e9;
        river_bed = 1e9;
      }
      if (d < nearest) {
        nearest = d;
        river_bed = select(1e9, ze, d < inner);
      }
      // No banks where the river has reached the sea.
      bi = shape_ramp(crest, outer, d) * smoothstep(0.0, 1.5, surface);
      let shore = shape_shore(d - half, min(6.0, 1.5 + 0.2 * half), texel);
      material = vec4f(max(material.xy, shore), material.zw);
    }
    let w = bi / (1.01 - bi);
    weight += w;
    level += w * ze;
    b = max(b, bi);
  }
  bed = min(bed, river_bed);
  let areas = u32(shape[1]);
  for (var i = 0u; i < areas; i++) {
    let at = 4u + i * shape_STRIDE;
    if (u32(shape[at + 11u]) != level_set) { continue; }
    let surface = shape[at + 3u];
    let bank = shape[at + 7u];
    let sd = shape_area(at, p);
    let height = shape[at + 10u];
    // A town's clearing shapes nothing; its height is -1 - the share of trees kept.
    if (height < 0.0) {
      thinned = max(thinned, (2.0 + height) * shape_cover(sd, -1e9, 0.0, soft));
      continue;
    }
    if (height == 0.0) { cleared = max(cleared, shape_cover(sd, -1e9, 13.0, soft)); }
    if (height > 0.0) {
      if (sd < bank) {
        let q = min(1.0, -sd / (shape_ISLAND_RUN * height));
        let rise = surface + select(-shape_ISLAND_FALL * sd, height * q * (2.0 - q), sd < 0.0);
        if (rise > island) {
          island = rise;
          // Stones along the shore and under water; the land's own ground inland.
          beach = shape_ramp(3.0, 6.0 + texel, -sd);
        }
      }
      continue;
    }
    let s = sd - pad;
    if (s >= bank) { continue; }
    material = vec4f(max(material.xy, shape_shore(sd, 4.0, texel)), material.zw);
    water = max(water, shape_cover(sd, -1e9, 0.0, texel));
    var ze: f32;
    if (s < 0.0) {
      let t = min(1.0, -s / shape_LAKE_SHELF);
      ze = surface - shape_LAKE_DEPTH * t * (2.0 - t);
      bed = min(bed, ze);
    } else {
      ze = surface + min(0.5, 0.3 * s);
    }
    let bi = shape_ramp(min(0.3 * bank, 8.0), bank, s);
    let w = bi / (1.01 - bi);
    weight += w;
    level += w * ze;
    b = max(b, bi);
  }
  var h = raw;
  if (weight > 0.0) { h += (level / weight - h) * b; }
  h = min(h, bed);
  // Roads lie over all else, so that one fords water rather than following
  // its bed; over water their sides stay short, or they would dam it.
  if (roads.x > 0.0) {
    let k = select(roads.z, roads.w, bed < 1e8);
    h += (roads.y / roads.x - h) * k;
    b = max(b, k);
  }
  if (island > h) {
    h = island;
    material.x = 0.0;
    material.y = beach;
    b = 1.0;
    cleared = 0.0;
    water = 0.0;
  }
  // Water hides whatever bank overlaps it.
  material.y *= 1.0 - material.x;
  // A road over water keeps its snow.
  return Shaped(h, material, b, 1.0 - max(cleared, thinned), paving, water * (1.0 - material.z));
}
