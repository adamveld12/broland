// River and lake surfaces. Flowing water has waves from the sprites of Yu, Neyret,
// Bruneton and Holzschuch 2009, section 5.2 (algorithm 3), still water those that the
// wind raises, from the ocean's surface.wgsl: near by, they move the surface of a lake
// (lakes.ts) as the sea's move the sea's. Sky's lighting, sprites.wgsl, surface.wgsl and
// ice.wgsl are prepended; with `ocean_WAKE` set they show the wakes of hulls.

@group(1) @binding(0) var<uniform> params: Params;
@group(1) @binding(1) var<storage, read> sprites: array<Sprite>;
@group(1) @binding(2) var<storage, read> cells: array<u32>;
@group(1) @binding(3) var waves: texture_2d_array<f32>;
@group(1) @binding(4) var waveSampler: sampler;

// A lake drawn with waves: its plane, tangent to the water at its middle.
struct Lake {
  // The plane's middle from the camera, and its distance from the planet's centre.
  centre: vec3f,
  radius: f32,
  east: vec3f,
  // Height of the water above the sea.
  level: f32,
  north: vec3f,
  // One over the side of the square that the map covers.
  perMetre: f32,
  up: vec3f,
  tie: f32,
  // Corner of that square in the plane.
  origin: vec2f,
  // As Vertex.anchor: where `centre` at sea level lies on the ice's pattern, and its face.
  anchor: vec2f,
  face: f32,
  // Of the map.
  layer: f32,
}

struct Lakes {
  count: u32,
  items: array<Lake, 16>,
}

@group(1) @binding(5) var<uniform> lakes: Lakes;
// r: metres inside the shore, negative outside; g: depth of the rivers there (lakemap.wgsl).
@group(1) @binding(6) var lakeMaps: texture_2d_array<f32>;
@group(1) @binding(7) var lakeSampler: sampler;

// Metres past its outline to which a lake's water reaches, under the bank.
const LAKE_MARGIN = 0.5;

// The point of a lake's water at `at` in its plane, from the camera.
fn lake_point(lake: Lake, at: vec2f) -> vec3f {
  let square = dot(at, at);
  return lake.centre + (lake.east * at.x + lake.north * at.y) * (1.0 - square / (2.0 * lake.radius * lake.radius))
    - lake.up * (square / (2.0 * lake.radius));
}

fn lake_map(lake: Lake, at: vec2f) -> vec2f {
  return textureSampleLevel(lakeMaps, lakeSampler, (at - lake.origin) * lake.perMetre, i32(lake.layer), 0.0).xy;
}

// Depth of the lake's bed this far inside its shore: lakeDepth of flow.ts.
fn lake_bed(shore: f32) -> f32 {
  let t = saturate(shore / 40.0);
  return 6.0 * t * (2.0 - t);
}

// x: depth of the water, rivers' channels included, 0 outside; y: the depth by which
// its waves die out towards the shore, the lake's own.
fn lake_water(lake: Lake, at: vec2f) -> vec2f {
  let map = lake_map(lake, at);
  if (map.x <= -LAKE_MARGIN) { return vec2f(0.0); }
  return vec2f(max(lake_bed(map.x + LAKE_MARGIN), map.y), lake_bed(map.x));
}

// Whether a lake drawn with waves is over this point of a river or of another mesh.
fn under_lake(offset: vec3f) -> bool {
  for (var i = 0u; i < lakes.count; i++) {
    let lake = lakes.items[i];
    let from_it = offset - lake.centre;
    let height = dot(from_it, lake.up);
    let at = vec2f(dot(from_it, lake.east), dot(from_it, lake.north)) * (lake.radius / (lake.radius + height));
    // At the lake's level.
    if (abs(height + dot(at, at) / (2.0 * lake.radius)) > 1.0) { continue; }
    let uv = (at - lake.origin) * lake.perMetre;
    if (all(uv > vec2f(0.0)) && all(uv < vec2f(1.0)) && lake_map(lake, at).x > 0.0) { return true; }
  }
  return false;
}

// Light lost per metre of water: rivers carry silt, so they are murkier than the sea.
const EXTINCTION = 0.75;

struct Vertex {
  // Origin of this mesh: whole metres and the rest; w breaks depth ties between meshes.
  @location(0) whole: vec3i,
  @location(5) fraction: vec4f,
  @location(1) centre: vec3f,
  @location(2) across: vec3f,
  // side (share of the half width), reach under the bank, half width, depth
  @location(3) shape: vec4f,
  // flow speed, white water
  @location(4) flow: vec2f,
  // Where the mesh's origin lies on the ice's pattern, metres, and its cube face.
  @location(6) anchor: vec3f,
}

struct Varyings {
  // Invariant: the colour pass tests for the very depth that the first pass wrote.
  @builtin(position) @invariant position: vec4f,
  @location(0) offset: vec3f,
  // depth, share of the drawn width that is water, speed, foam
  @location(1) water: vec4f,
  @location(2) height: f32,
  // On the ice's pattern, metres along the axes of a cube face.
  @location(3) still: vec2f,
  @location(4) @interpolate(flat) face: u32,
  // The day's mean temperature at the surface, C, and fresh snow lying, cm.
  @location(5) climate: vec2f,
  // The surface without its waves, camera to point.
  @location(6) sea: vec3f,
  // On a lake with waves, the place in its plane and its number; -1 elsewhere.
  @location(7) lake: vec3f,
}

// FACE_U and FACE_V of src/contracts.ts.
const FACE_U = array<vec3f, 6>(vec3f(0, 1, 0), vec3f(0, 0, 1), vec3f(0, 0, 1), vec3f(1, 0, 0), vec3f(1, 0, 0), vec3f(0, 1, 0));
const FACE_V = array<vec3f, 6>(vec3f(0, 0, 1), vec3f(0, 1, 0), vec3f(1, 0, 0), vec3f(0, 0, 1), vec3f(0, 1, 0), vec3f(1, 0, 0));

@vertex
fn vs(in: Vertex) -> Varyings {
  // Whole metres apart first, which is exact.
  var p = vec3f(in.whole - params.eye) + (in.fraction.xyz - params.eyeFraction) + in.centre;
  let dist = length(p);
  let focal = length(vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y));
  let pixel = 2.0 * dist / (focal * frame.viewport.y);
  let half = in.shape.z;
  // Coarse terrain widens its channel by about its vertex spacing; follow it, but stay under the bank.
  let under = sign(in.shape.y) * min(abs(in.shape.y), 2.0 + 0.014 * dist);
  // Never thinner than 1.4 pixels; the alpha gives back the extra width.
  let widen = select(1.0, max(1.0, 0.7 * pixel / half), dot(in.across, in.across) > 0.0);
  p += in.across * ((in.shape.x * half + under) * widen);

  var out: Varyings;
  // Where meshes overlap, the deeper one wins the depth test, so each pixel has
  // the union of their channels and only one surface.
  // Far terrain too coarse to be carved may bury the water, and shows it in its
  // own colour: pulled forward, it would show through hills.
  out.position = frame.viewProj * vec4f(p * (1.0 - 1e-4 * in.shape.w + in.fraction.w), 1.0);
  out.offset = p;
  out.sea = p;
  out.lake = vec3f(0.0, 0.0, -1.0);
  out.water = vec4f(in.shape.w, 1.0 / widen, in.flow);
  let base = frame.camUp * frame.camRadius;
  // Relative to the mesh and then to the planet, so that meshes agree where they
  // meet and the pattern does not move with the camera.
  let local = in.centre + in.across * (in.shape.x * half);
  out.face = u32(in.anchor.z);
  out.still = in.anchor.xy + vec2f(dot(local, FACE_U[out.face]), dot(local, FACE_V[out.face]));
  out.height = frame.camAltitude + dot(p, 2.0 * base + p) / (length(base + p) + frame.camRadius);
  let d = normalize(base + p);
  out.climate = vec2f(precip_temperature(d, out.height), precip_ground(d, out.height).y);
  return out;
}

// A vertex of a node of a lake's quadtree: `node` is its corner in the lake's plane, its
// side and the lake. lake_QUADS and lake_RANGE are those of lakes.ts.
@vertex
fn vs_lake(@builtin(vertex_index) vertex: u32, @location(0) node: vec4f) -> Varyings {
  let lake = lakes.items[u32(node.w)];
  let side = lake_QUADS + 1u;
  let cell = vec2f(f32(vertex % side), f32(vertex / side));
  let step = node.z / f32(lake_QUADS);
  var at = node.xy + cell * step;
  // Odd vertices move onto the coarser grid before the next level takes over: no cracks.
  let range = lake_RANGE * node.z;
  let morph = saturate((length(lake_point(lake, at)) - 0.8 * range) / (0.2 * range));
  at -= fract(cell * 0.5) * 2.0 * step * morph;

  let flat_point = lake_point(lake, at);
  let base = frame.camUp * frame.camRadius;
  let up = normalize(base + flat_point);
  let water = lake_water(lake, at);
  let climate = vec2f(precip_temperature(up, lake.level), precip_ground(up, lake.level).y);
  let frost = ice_frost(climate.x, 0.0, 0.0);
  // Ice is flat.
  var share = 1.0;
  if (frost > 0.0) { share = ice_still(ice_excess(frost, water.x, up)); }
  var wave = vec3f(0.0);
  if (share > 0.0) {
    if (water.y > 0.0) { wave = ocean_lake(flat_point, up, water.y); }
    if (ocean_WAKE) {
      wave += up * (ocean_wakeRise(flat_point, lake.level, ocean_lakeSpacing(length(flat_point))) * ocean_wakeShore(water.x));
    }
  }
  let p = flat_point + wave * share;

  var out: Varyings;
  out.position = frame.viewProj * vec4f(p * (1.0 - 1e-4 * water.x + lake.tie), 1.0);
  out.offset = p;
  out.sea = flat_point;
  out.lake = vec3f(at, node.w);
  out.water = vec4f(water.x, 1.0, 0.0, 0.0);
  out.height = lake.level;
  out.face = u32(lake.face);
  // From the point at sea level under the middle, as a mesh's vertices are.
  let local = lake.up * lake.level + lake.east * at.x + lake.north * at.y;
  out.still = lake.anchor + vec2f(dot(local, FACE_U[out.face]), dot(local, FACE_V[out.face]));
  out.climate = climate;
  return out;
}

struct Waves {
  slope: vec2f,
  // Share of the full waves that sprites provide here.
  amount: f32,
}

// Blends the slopes of the sprites over this pixel. The sum is divided by the
// root of the summed squared weights, so that overlaps do not flatten the waves.
fn sprite_waves(fragment: vec2f, offset: vec3f, a: vec3f, b: vec3f, ddx: vec3f, ddy: vec3f, keep: vec2f) -> Waves {
  let at = vec2u(fragment / params.cell);
  let base = (at.y * params.columns + at.x) * params.perCell;
  var slope = vec2f(0.0);
  var sum = 0.0;
  var squares = 0.0;
  let duv = vec4f(dot(ddx, a), dot(ddx, b), dot(ddy, a), dot(ddy, b));
  for (var i = 0u; i < params.perCell; i++) {
    let id = cells[base + i];
    if (id == 0u) { break; }
    let sprite = sprites[~id];
    // Equation 4, falling to 0 at the rim.
    let w = (1.0 - length(fragment - sprite.screen) / params.radius) * sprite.weight;
    if (w <= 0.0) { continue; }
    let local = offset - sprite.position;
    let metres = vec2f(dot(local, a), dot(local, b));
    let centre = vec2f(sprite.u, sprite.v);
    let first = textureSampleGrad(waves, waveSampler, centre + metres / params.tiles.x, 0,
      duv.xy / params.tiles.x, duv.zw / params.tiles.x).xy;
    let second = textureSampleGrad(waves, waveSampler, centre.yx + metres / params.tiles.y, 1,
      duv.xy / params.tiles.y, duv.zw / params.tiles.y).xy;
    slope += w * (first * keep.x + second * keep.y);
    sum += w;
    squares += w * w;
  }
  if (sum <= 0.0) { return Waves(vec2f(0.0), 0.0); }
  let amount = min(sum / 0.25, 1.0);
  return Waves(slope * (amount / sqrt(squares)), amount);
}

// x: depth of the water here, y: the depth by which its waves die out. A lake with
// waves reads them from its map, which is finer than its far nodes.
fn depths_of(in: Varyings) -> vec2f {
  if (in.lake.z < 0.0) { return in.water.xx; }
  return lake_water(lakes.items[u32(in.lake.z + 0.5)], in.lake.xy);
}

// The sea takes over where the river reaches its level. Water above the eye is
// seen from below, past a bank too low or too coarse to hide it, unless it
// slopes down towards the eye. `ddx` and `ddy` are the derivatives of the
// surface without its waves.
fn coverage_of(in: Varyings, depth: f32, ddx: vec3f, ddy: vec3f) -> f32 {
  let up = frame.camUp * frame.camRadius + in.sea;
  if (dot(in.sea, up) > 0.0) {
    let facet = cross(ddx, ddy);
    if (dot(facet, in.sea) * dot(facet, up) >= 0.0) { return 0.0; }
  }
  if (in.lake.z < 0.0 && under_lake(in.sea)) { return 0.0; }
  return smoothstep(0.02, 0.5, in.height) * smoothstep(0.0, 0.12, depth)
    * in.water.y * smoothstep(0.2, 0.5, in.water.y);
}

@fragment
fn depth_fs(in: Varyings) {
  if (coverage_of(in, depths_of(in).x, dpdx(in.sea), dpdy(in.sea)) <= 0.002) { discard; }
  // The colour pass tests for this depth, so it draws nothing here either.
  if (ocean_WAKE && ocean_inHull(in.offset)) { discard; }
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let ddx = dpdx(in.sea);
  let ddy = dpdy(in.sea);
  let depths = max(depths_of(in), vec2f(0.0));
  let depth = depths.x;
  let coverage = coverage_of(in, depth, ddx, ddy);
  if (coverage <= 0.002) { discard; }

  let base = frame.camUp * frame.camRadius;
  let up = normalize(base + in.offset);
  let major = max(length(ddx), length(ddy));
  let footprint = max(min(length(ddx), length(ddy)), major / 4.0);

  // Ice, decided first: where it covers the water there is nothing else to draw,
  // and where it is warm nothing of it is computed.
  var ice = vec4f(0.0);
  var frozen = 0.0;
  let frost = ice_frost(in.climate.x, in.water.z, in.water.w);
  // Share of the wind's waves that the ice leaves, as the surface has them.
  var open = 1.0;
  if (frost > 0.0) {
    var excess = ice_excess(frost, depth, up);
    open = ice_still(excess);
    // Ragged at the edge of open water.
    let ragged = 0.7 * ice_noise(in.still, 220.0, in.face) + 0.3 * ice_noise(in.still, 1100.0, in.face) - 0.5;
    excess += 2.0 * ice_RAGGED * ragged * (1.0 - smoothstep(0.5, 1.5, footprint));
    frozen = ice_cover(excess);
    if (frozen > 0.0) {
      ice = ice_surface(excess, depth, in.climate.y, up, in.still, in.face, footprint, in.offset) * coverage;
      if (frozen >= 1.0) { return ice; }
    }
  }

  // A wind from the west, along the ground, by which the sprites lie.
  let wind = normalize(vec3f(-up.y, up.x, 1e-6));
  let cross_wind = cross(up, wind);

  // A layer of sprites is left to the roughness before its tile is small enough on
  // screen to show that it repeats.
  let keep = 1.0 - smoothstep(params.tiles / 96.0, params.tiles / 24.0, vec2f(footprint));
  // Advected sprites where the water flows, the waves of the wind where it
  // hardly moves or no sprite reaches.
  var moving = Waves(vec2f(0.0), 0.0);
  let flowing = smoothstep(0.1, 0.6, in.water.z);
  if (flowing > 0.0 && keep.x + keep.y > 0.0) { moving = sprite_waves(in.position.xy, in.offset, wind, cross_wind, ddx, ddy, keep); }
  let share = flowing * moving.amount;
  var still = ocean_Surface(up, wind, vec2f(0.0), 0.0);
  if (share < 1.0) { still = ocean_water(in.sea, up, ddx, ddy, depth, true); }
  let tilt = (up - still.normal / dot(still.normal, up)) * open;
  var slope = vec2f(dot(tilt, wind), dot(tilt, cross_wind)) * (1.0 - share) + moving.slope * flowing;
  // Two unrelated patterns lose contrast when mixed.
  slope /= sqrt(share * share + (1.0 - share) * (1.0 - share));
  // Broken up by the steeper waves.
  var foam = max(in.water.w * smoothstep(0.06, 0.22, length(slope) + 0.08 * in.water.w), still.foam * (1.0 - share));

  // The wakes of hulls and splashes, as on the sea. Inland water is not calmed by the sea's waves.
  if (ocean_WAKE) {
    let at = ocean_wakeAt(in.sea, in.height);
    let shore = at.z * ocean_wakeShore(depth);
    let wake = ocean_wakeTexel(at, ddx, ddy);
    let gradient = ocean_wake.east.xyz * wake.g + ocean_wake.north.xyz * wake.b;
    slope += vec2f(dot(gradient, wind), dot(gradient, cross_wind)) * shore * ocean_WAKE_CONTRAST;
    foam = max(foam, ocean_churned(in.offset, wake.a * shore, sqrt(length(cross(ddx, ddy)))));
  }
  var normal = normalize(up - wind * slope.x - cross_wind * slope.y);

  // What the normal does not show, whether faded or shorter than a few pixels,
  // is in the roughness. Each layer of sprites has four octaves, from 1/32 to 1/2
  // of its tile, of equal slope variance.
  let lost = clamp(log2(max(4.0 * footprint, 1e-6) * 32.0 / params.tiles) / 4.0, vec2f(0.0), vec2f(1.0));
  let drawn = keep * keep * (1.0 - lost);
  // A little rougher along the wind than across it, as the sea is.
  let carried = vec2f(0.55, 0.45) * dot(params.variance, 1.0 - drawn);
  let variance = mix(still.variance, carried, share);
  // Slopes spread alike both ways along an axis.
  let axis = normalize(mix(still.wind * select(-1.0, 1.0, dot(still.wind, wind) >= 0.0), wind, share));

  // A river is flat: a facet that would mirror the eye's ray downwards, or
  // face away, is in reality hidden behind other waves. Bend the normal so that
  // the mirrored ray stays above the horizon, clear of the sky map's dark rim.
  // Far water, whose waves are all roughness, keeps its flat normal. Sprites only:
  // the wind's waves are lit as the sea's are.
  let toEye = -normalize(in.offset);
  let mirrored = reflect(-toEye, normal);
  let rise = dot(mirrored, up);
  let least = 1e-3 + 0.14 * max(keep.x, keep.y);
  let lifted = min(0.5 * (rise + least + sqrt((rise - least) * (rise - least) + 0.25 * least * least)), 0.99);
  let level = mirrored - up * rise;
  let bent = normalize(toEye + level * sqrt((1.0 - lifted * lifted) / max(dot(level, level), 1e-6)) + up * lifted);
  normal = normalize(mix(normal, bent, share));

  // Inland water carries silt and is no deeper than a few metres, but its own
  // colour should be that of deep water, not of a sunlit shallow: tint as if
  // the deeper parts were much deeper. The bed below still uses the true depth.
  let tint = depth * (1.0 + 0.45 * depth);
  let color = shade_water(normal, up, axis, max(variance, vec2f(2e-5)), foam, tint, in.offset);

  // The bed under shallow water shows through the blend.
  let cosine = clamp(dot(normal, toEye), 0.0, 1.0);
  let fresnel = 0.02 + 0.98 * pow(1.0 - cosine, 5.0);
  let refracted = sqrt(1.0 - (1.0 - cosine * cosine) / (1.33 * 1.33));
  let through = exp(-EXTINCTION * depth * (0.5 + 0.5 / refracted)) * (1.0 - fresnel) * (1.0 - foam);
  let alpha = (1.0 - through) * coverage;
  return mix(vec4f(color * alpha, alpha), ice, frozen);
}
