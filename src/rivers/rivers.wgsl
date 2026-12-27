// River and lake surfaces, with waves from the sprites of Yu, Neyret, Bruneton
// and Holzschuch 2009, section 5.2 (algorithm 3). Sky's lighting, sprites.wgsl and
// the ocean's surface.wgsl are prepended; with its `ocean_WAKE` set they show the
// wakes of hulls.

@group(1) @binding(0) var<uniform> params: Params;
@group(1) @binding(1) var<storage, read> sprites: array<Sprite>;
@group(1) @binding(2) var<storage, read> cells: array<u32>;
@group(1) @binding(3) var waves: texture_2d_array<f32>;
@group(1) @binding(4) var waveSampler: sampler;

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
  // Where the mesh's origin lies on the still-water pattern, metres, and its cube face.
  @location(6) anchor: vec3f,
}

struct Varyings {
  // Invariant: the colour pass tests for the very depth that the first pass wrote.
  @builtin(position) @invariant position: vec4f,
  @location(0) offset: vec3f,
  // depth, share of the drawn width that is water, speed, foam
  @location(1) water: vec4f,
  @location(2) height: f32,
  // On the still-water pattern, metres along the axes of a cube face.
  @location(3) still: vec2f,
  @location(4) @interpolate(flat) face: u32,
  // The day's mean temperature at the surface, C, and fresh snow lying, cm.
  @location(5) climate: vec2f,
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

// One pattern for all still water, fixed to the ground: sprites cannot keep
// their outlines from showing where nothing moves them. Two scales, one turned,
// so that neither tile's repeats line up.
fn still_waves(at: vec2f, ddx: vec2f, ddy: vec2f, keep: vec2f) -> vec2f {
  // 37 degrees, with a rational cosine so that all three samples share a period
  // (see PERIOD in index.ts).
  let turn = mat2x2f(0.8, 0.6, -0.6, 0.8);
  let back = transpose(turn);
  let second = params.tiles.y;
  let wide = second * 2.0;
  let near = textureSampleGrad(waves, waveSampler, at / second, 1, ddx / second, ddy / second).xy;
  let far = back * textureSampleGrad(waves, waveSampler, turn * at / wide, 1, turn * ddx / wide, turn * ddy / wide).xy;
  let first = params.tiles.x;
  let drifted = at - vec2f(params.drift, 0.0);
  let ripples = textureSampleGrad(waves, waveSampler, turn * drifted / first, 0, turn * ddx / first, turn * ddy / first).xy;
  return (near + far) * (0.707 * keep.y) + back * ripples * keep.x;
}

// The sea takes over where the river reaches its level. Water above the eye is
// seen from below, past a bank too low or too coarse to hide it, unless it
// slopes down towards the eye. `ddx` and `ddy` are the derivatives of the offset.
fn coverage_of(in: Varyings, ddx: vec3f, ddy: vec3f) -> f32 {
  let up = frame.camUp * frame.camRadius + in.offset;
  if (dot(in.offset, up) > 0.0) {
    let facet = cross(ddx, ddy);
    if (dot(facet, in.offset) * dot(facet, up) >= 0.0) { return 0.0; }
  }
  return smoothstep(0.02, 0.5, in.height) * smoothstep(0.0, 0.12, in.water.x)
    * in.water.y * smoothstep(0.2, 0.5, in.water.y);
}

@fragment
fn depth_fs(in: Varyings) {
  if (coverage_of(in, dpdx(in.offset), dpdy(in.offset)) <= 0.002) { discard; }
  // The colour pass tests for this depth, so it draws nothing here either.
  if (ocean_WAKE && ocean_inHull(in.offset)) { discard; }
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let ddx = dpdx(in.offset);
  let ddy = dpdy(in.offset);
  let depth = max(in.water.x, 0.0);
  let coverage = coverage_of(in, ddx, ddy);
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
  if (frost > 0.0) {
    var excess = ice_excess(frost, depth, up);
    // Ragged at the edge of open water.
    let ragged = 0.7 * ice_noise(in.still, 220.0, in.face) + 0.3 * ice_noise(in.still, 1100.0, in.face) - 0.5;
    excess += 0.9 * ragged * (1.0 - smoothstep(0.5, 1.5, footprint));
    frozen = ice_cover(excess);
    if (frozen > 0.0) {
      ice = ice_surface(excess, depth, in.climate.y, up, in.still, in.face, footprint, in.offset) * coverage;
      if (frozen >= 1.0) { return ice; }
    }
  }

  // A wind from the west, along the ground.
  let wind = normalize(vec3f(-up.y, up.x, 1e-6));
  let cross_wind = cross(up, wind);

  // A layer is left to the roughness before its tile is small enough on screen
  // to show that it repeats.
  let keep = 1.0 - smoothstep(params.tiles / 96.0, params.tiles / 24.0, vec2f(footprint));
  var slope = vec2f(0.0);
  if (keep.x + keep.y > 0.0) {
    // Advected sprites where the water flows, the shared pattern where it
    // hardly moves or no sprite reaches. One strength for all water: a change
    // at a join would show as a seam.
    var moving = Waves(vec2f(0.0), 0.0);
    let flowing = smoothstep(0.1, 0.6, in.water.z);
    if (flowing > 0.0) { moving = sprite_waves(in.position.xy, in.offset, wind, cross_wind, ddx, ddy, keep); }
    let share = flowing * moving.amount;
    if (share < 1.0) {
      let u = FACE_U[in.face];
      let v = FACE_V[in.face];
      let still = still_waves(in.still, vec2f(dot(ddx, u), dot(ddx, v)), vec2f(dot(ddy, u), dot(ddy, v)), keep);
      let tilt = u * still.x + v * still.y;
      slope = vec2f(dot(tilt, wind), dot(tilt, cross_wind)) * (1.0 - share);
    }
    slope += moving.slope * flowing;
    // Two unrelated patterns lose contrast when mixed.
    slope /= sqrt(share * share + (1.0 - share) * (1.0 - share));
  }
  // Broken up by the steeper waves.
  var foam = in.water.w * smoothstep(0.06, 0.22, length(slope) + 0.08 * in.water.w);

  // The wakes of hulls and splashes, as on the sea. Inland water is not calmed by the sea's waves.
  if (ocean_WAKE) {
    let at = ocean_wakeAt(in.offset, in.height);
    let shore = at.z * ocean_wakeShore(depth);
    let wake = ocean_wakeTexel(at, ddx, ddy);
    let gradient = ocean_wake.east.xyz * wake.g + ocean_wake.north.xyz * wake.b;
    slope += vec2f(dot(gradient, wind), dot(gradient, cross_wind)) * shore * ocean_WAKE_CONTRAST;
    foam = max(foam, ocean_churned(in.offset, wake.a * shore, sqrt(length(cross(ddx, ddy)))));
  }
  var normal = normalize(up - wind * slope.x - cross_wind * slope.y);

  // What the normal does not show, whether faded or shorter than a few pixels,
  // is in the roughness. Each layer has four octaves, from 1/32 to 1/2 of its
  // tile, of equal slope variance.
  let lost = clamp(log2(max(4.0 * footprint, 1e-6) * 32.0 / params.tiles) / 4.0, vec2f(0.0), vec2f(1.0));
  let drawn = keep * keep * (1.0 - lost);
  let variance = dot(params.variance, 1.0 - drawn);

  // The surface is flat: a facet that would mirror the eye's ray downwards, or
  // face away, is in reality hidden behind other waves. Bend the normal so that
  // the mirrored ray stays above the horizon, clear of the sky map's dark rim.
  // Far water, whose waves are all roughness, keeps its flat normal.
  let toEye = -normalize(in.offset);
  let mirrored = reflect(-toEye, normal);
  let rise = dot(mirrored, up);
  let least = 1e-3 + 0.14 * max(keep.x, keep.y);
  let lifted = min(0.5 * (rise + least + sqrt((rise - least) * (rise - least) + 0.25 * least * least)), 0.99);
  let level = mirrored - up * rise;
  normal = normalize(toEye + level * sqrt((1.0 - lifted * lifted) / max(dot(level, level), 1e-6)) + up * lifted);

  // Inland water carries silt and is no deeper than a few metres, but its own
  // colour should be that of deep water, not of a sunlit shallow: tint as if
  // the deeper parts were much deeper. The bed below still uses the true depth.
  let tint = depth * (1.0 + 0.45 * depth);
  // A little rougher along the wind than across it, as the sea is.
  let color = shade_water(normal, up, wind, max(vec2f(0.55, 0.45) * variance, vec2f(2e-5)), foam, tint, in.offset);

  // The bed under shallow water shows through the blend.
  let cosine = clamp(dot(normal, toEye), 0.0, 1.0);
  let fresnel = 0.02 + 0.98 * pow(1.0 - cosine, 5.0);
  let refracted = sqrt(1.0 - (1.0 - cosine * cosine) / (1.33 * 1.33));
  let through = exp(-EXTINCTION * depth * (0.5 + 0.5 / refracted)) * (1.0 - fresnel) * (1.0 - foam);
  let alpha = (1.0 - through) * coverage;
  return mix(vec4f(color * alpha, alpha), ice, frozen);
}
