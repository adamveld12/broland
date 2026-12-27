// Per-frame passes: sky-view table, halfTexel-resolution aerial perspective, sky composite.
@group(1) @binding(0) var<uniform> sky_u: sky_Uniforms;
@group(1) @binding(1) var sky_sampler: sampler;
@group(1) @binding(2) var sky_transmittance: texture_2d<f32>;
@group(1) @binding(3) var sky_multi: texture_2d<f32>;
@group(2) @binding(0) var sky_view: texture_2d<f32>;
@group(2) @binding(1) var sky_scene: texture_2d<f32>;
@group(2) @binding(2) var sky_depth: texture_depth_2d;
@group(2) @binding(3) var sky_apLight: texture_2d<f32>;
@group(2) @binding(4) var sky_apTrans: texture_2d<f32>;
// Clouds at half resolution with the air in front applied: final = rgb + a * behind.
@group(2) @binding(5) var sky_cloudHazed: texture_2d<f32>;
// Per cloud texel, in km: r = farthest scene distance, which the march ran up
// to, g = mean distance of the cloud.
@group(2) @binding(6) var sky_cloudSpan: texture_2d<f32>;
@group(2) @binding(7) var sky_cloudDistance: texture_2d<f32>;
@group(2) @binding(8) var sky_cloudColor: texture_2d<f32>;
// See shafts.wgsl.
@group(2) @binding(14) var sky_shaftLight: texture_2d<f32>;

override sky_CLOUDS: bool = false;
// Stands for the distance of open sky, in km.
const sky_FAR = 60000.0;

// Altitudes, as shares of the air's height, between which the sky-view table
// gives way to per-pixel marching.
const sky_LUT_END = 0.4;
const sky_MARCH_FULL = 0.7;

struct sky_Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex
fn sky_fullscreen(@builtin(vertex_index) i: u32) -> sky_Vertex {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return sky_Vertex(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}

// Camera-relative position in metres of a screen point at a reversed depth.
fn sky_unproject(uv: vec2f, depth: f32) -> vec3f {
  let p = frame.invViewProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
  return p.xyz / p.w;
}

// Any two directions spanning the horizontal plane, the first towards the sun.
fn sky_horizontalSun() -> vec3f {
  var x = sky_u.sunDir - frame.camUp * dot(frame.camUp, sky_u.sunDir);
  if (dot(x, x) < 1e-8) {
    x = cross(frame.camUp, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(frame.camUp.x) > 0.9));
  }
  return normalize(x);
}

@fragment
fn sky_viewTable(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let h = max(frame.camAltitude * 0.001, 0.0005);
  let dip = sky_dip(h);
  let uv = pos.xy / sky_VIEW_SIZE;
  let azimuth = (pos.x - 0.5) / (sky_VIEW_SIZE.x - 1.0) * sky_PI;
  var elevation: f32;
  if (uv.y < 0.5) {
    let c = 1.0 - 2.0 * uv.y;
    elevation = c * c * (sky_PI * 0.5 + dip) - dip;
  } else {
    let c = 2.0 * uv.y - 1.0;
    elevation = -dip - c * c * (sky_PI * 0.5 - dip);
  }
  let mu = sin(elevation);
  let ce = cos(elevation);
  let muS = dot(frame.camUp, sky_u.sunDir);
  let nu = mu * muS + ce * cos(azimuth) * sqrt(max(0.0, 1.0 - muS * muS));
  var ray = sky_ray(h, mu, ce);
  if (!ray.hit) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  // The row decides about the ground; rounding in the sphere test must not.
  if (uv.y > 0.5) {
    let ground = min(sky_RG, ray.r - 0.0002);
    ray.s1 = max(ray.s0, -sqrt(max((ground - ray.perp) * (ground + ray.perp), 0.0)));
  } else {
    let rt = sky_RG + sky_u.height;
    ray.s1 = sqrt(max((rt - ray.perp) * (rt + ray.perp), 0.0));
  }
  return vec4f(sky_march(ray, nu, muS, ray.s0, ray.s1, 32, 1).L * sky_u.airLight, 1.0);
}

fn sky_sampleView(dir: vec3f, mu: f32, sinv: f32, h: f32) -> vec3f {
  let dip = sky_dip(h);
  let rel = atan2(mu, sinv) + dip;
  let halfTexel = 0.5 / sky_VIEW_SIZE.y;
  var v: f32;
  if (rel >= 0.0) {
    v = min(0.5 - 0.5 * sqrt(clamp(rel / (sky_PI * 0.5 + dip), 0.0, 1.0)), 0.5 - halfTexel);
  } else {
    v = max(0.5 + 0.5 * sqrt(clamp(-rel / (sky_PI * 0.5 - dip), 0.0, 1.0)), 0.5 + halfTexel);
  }
  let x = sky_horizontalSun();
  let level = dir - frame.camUp * mu;
  let azimuth = atan2(length(cross(x, level)), dot(x, level));
  let u = (azimuth / sky_PI * (sky_VIEW_SIZE.x - 1.0) + 0.5) / sky_VIEW_SIZE.x;
  return textureSampleLevel(sky_view, sky_sampler, vec2f(u, v), 0.0).rgb;
}

// Air between the camera and a surface `dist` kilometres along dir.
fn sky_aerial(dir: vec3f, dist: f32, steps: i32) -> sky_Light {
  let h = max(frame.camAltitude * 0.001, 0.0005);
  let mu = dot(frame.camUp, dir);
  let ray = sky_ray(h, mu, length(cross(frame.camUp, dir)));
  var result = sky_Light(vec3f(0.0), vec3f(1.0));
  if (!ray.hit) { return result; }
  // Terrain below sea level and mesh sag may lie past the sea-level sphere.
  let rt = sky_RG + sky_u.height;
  let top = sqrt(max((rt - ray.perp) * (rt + ray.perp), 0.0));
  let end = min(dist + ray.r * mu, top);
  if (end <= ray.s0) { return result; }
  result = sky_march(ray, dot(dir, sky_u.sunDir), dot(frame.camUp, sky_u.sunDir), ray.s0, end, steps, select(1, 2, mu < 0.0));
  result.L *= sky_u.airLight * sky_skylit(dir * (dist * 1000.0));
  return result;
}

struct sky_Aerial {
  // a: surface distance in km, negative where there is no surface.
  @location(0) light: vec4f,
  @location(1) trans: vec4f,
}

@fragment
fn sky_aerialHalf(@builtin(position) pos: vec4f) -> sky_Aerial {
  let size = vec2f(textureDimensions(sky_scene));
  let dsize = vec2f(textureDimensions(sky_depth));
  // Centre of the full-resolution pixel this texel stands for.
  let uv = (floor(pos.xy) * 2.0 + 0.5) / size;
  let depth = textureLoad(sky_depth, vec2u(min(uv * dsize, dsize - 1.0)), 0);
  if (depth <= 0.0) { return sky_Aerial(vec4f(0.0, 0.0, 0.0, -1.0), vec4f(1.0)); }
  let p = sky_unproject(uv, depth);
  let dist = length(p) * 0.001;
  let light = sky_aerial(normalize(p), dist, 12);
  return sky_Aerial(vec4f(light.L, min(dist, sky_FAR)), vec4f(light.T, 1.0));
}

struct sky_Cloud {
  @location(0) hazed: vec4f,
  @location(1) span: vec2f,
}

// Run at the cloud layer's resolution: texel p covers depth texels 2p and 2p + 1.
@fragment
fn sky_cloudHaze(@builtin(position) pos: vec4f) -> sky_Cloud {
  let at = vec2u(pos.xy);
  let dsize = textureDimensions(sky_depth);
  let a = min(at * 2u, dsize - 1u);
  let b = min(at * 2u + 1u, dsize - 1u);
  let depth = min(
    min(textureLoad(sky_depth, a, 0), textureLoad(sky_depth, b, 0)),
    min(textureLoad(sky_depth, vec2u(a.x, b.y), 0), textureLoad(sky_depth, vec2u(b.x, a.y), 0)));
  let uv = (vec2f(at) * 2.0 + 1.0) / vec2f(dsize);
  var limit = sky_FAR;
  if (depth > 0.0) { limit = min(length(sky_unproject(uv, depth)) * 0.001, sky_FAR); }
  let cloud = textureLoad(sky_cloudColor, at, 0);
  let dist = textureLoad(sky_cloudDistance, at, 0).r * 0.001;
  let span = vec2f(limit, min(dist, sky_FAR));
  if (dist <= 0.0) { return sky_Cloud(cloud, span); }
  let air = sky_aerial(normalize(sky_unproject(uv, 1.0)), dist, 4);
  // Under a moon the air's own blue light is held back (airLight), so it must
  // not take the blue out of the clouds behind it either, which turns them brown.
  let held = saturate(2.5 * (1.0 - sky_u.airLight.r / max(sky_u.light.r, 1e-9))) * step(1e-9, sky_u.light.r);
  let through = mix(air.T, vec3f(dot(air.T, vec3f(0.2126, 0.7152, 0.0722))), held);
  return sky_Cloud(vec4f(through * cloud.rgb + (1.0 - cloud.a) * air.L, cloud.a), span);
}

// Edge-aware upsample for a pixel whose surface is `dist` km away. The texel
// covering the pixel marched at least that far, so one of the four always fits.
fn sky_cloudAt(pixel: vec2f, dist: f32) -> vec4f {
  let x = pixel * 0.5 - 0.5;
  let base = vec2i(floor(x));
  let f = x - floor(x);
  let size = textureDimensions(sky_cloudHazed);
  let last = vec2i(size) - 1;
  // Open sky all round: nothing to keep apart, so the sampler can filter.
  if (dist >= sky_FAR) {
    let limits = textureGather(0, sky_cloudSpan, sky_sampler, pixel * 0.5 / vec2f(size));
    if (all(limits >= vec4f(sky_FAR))) {
      return textureSampleLevel(sky_cloudHazed, sky_sampler, pixel * 0.5 / vec2f(size), 0.0);
    }
  }
  var sum = vec4f(0.0);
  var total = 0.0;
  for (var i = 0; i < 4; i++) {
    let o = vec2i(i & 1, i >> 1);
    let w2 = mix(1.0 - f, f, vec2f(o));
    let at = clamp(base + o, vec2i(0), last);
    let span = textureLoad(sky_cloudSpan, at, 0).rg;
    // Depths only matter up to the cloud: two surfaces well behind it see the
    // same. Small differences must leave the bilinear weights alone, or ground
    // seen at a shallow angle prints a two-pixel grid on the cloud over it.
    var reach = sky_FAR;
    if (span.g > 0.0) { reach = 2.0 * span.g; }
    let a = min(span.r, reach);
    let b = min(dist, reach);
    let rel = clamp(abs(a - b) / max(min(a, b), 0.01) - 0.2, 0.0, 100.0);
    let w = w2.x * w2.y / (0.01 + rel * rel);
    var cloud = textureLoad(sky_cloudHazed, at, 0);
    // Cloud beyond the surface belongs to a neighbour's longer march. Only at a
    // silhouette: over one continuous ground, cloud just above it can be a
    // little farther than the nearer pixels of a block, and from orbit half
    // floats cannot tell them apart.
    if (span.g > dist && span.r > dist * 1.05) { cloud = vec4f(0.0, 0.0, 0.0, 1.0); }
    sum += cloud * w;
    total += w;
  }
  return sum / max(total, 1e-8);
}

fn sky_aerialAt(pixel: vec2u, uv: vec2f, depth: f32) -> sky_Light {
  let p = sky_unproject(uv, depth);
  let dist = length(p) * 0.001;
  let stored = min(dist, 60000.0);
  let base = vec2i(pixel / 2u);
  let f = vec2f(pixel % 2u) * 0.5;
  let last = vec2i(textureDimensions(sky_apLight)) - 1;
  var L = vec3f(0.0);
  var T = vec3f(0.0);
  var total = 0.0;
  for (var i = 0; i < 4; i++) {
    let o = vec2i(i & 1, i >> 1);
    let w2 = mix(1.0 - f, f, vec2f(o));
    let at = min(base + o, last);
    let light = textureLoad(sky_apLight, at, 0);
    let diff = abs(light.a - stored);
    if (light.a < 0.0 || diff > 0.15 * stored + 0.05) { continue; }
    let w = w2.x * w2.y / (diff / max(stored, 0.05) + 0.02);
    L += light.rgb * w;
    T += textureLoad(sky_apTrans, at, 0).rgb * w;
    total += w;
  }
  if (total > 1e-5) { return sky_Light(L / total, T / total); }
  // Silhouettes with no matching halfTexel-resolution neighbour.
  return sky_aerial(normalize(p), dist, 12);
}

// The light that shadows in the air take off a pixel whose surface is `dist` km away.
fn sky_shaftsAt(pixel: vec2f, dist: f32) -> vec3f {
  if (sky_u.shafts == 0.0) { return vec3f(0.0); }
  let x = pixel * 0.5 - 0.5;
  let base = vec2i(floor(x));
  let f = x - floor(x);
  let last = vec2i(textureDimensions(sky_shaftLight)) - 1;
  var sum = vec3f(0.0);
  var total = 0.0;
  for (var i = 0; i < 4; i++) {
    let o = vec2i(i & 1, i >> 1);
    let w2 = mix(1.0 - f, f, vec2f(o));
    let tap = textureLoad(sky_shaftLight, clamp(base + o, vec2i(0), last), 0);
    let rel = abs(tap.a - dist) / max(dist, 0.01);
    let w = (w2.x * w2.y + 0.001) / (0.01 + rel * rel);
    sum += tap.rgb * w;
    total += w;
  }
  return sum / total;
}

fn sky_hash(p: vec3u) -> vec3f {
  var v = p * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}

// One candidate star per cell of a grid on each cube face.
fn sky_stars(d: vec3f, pixel: f32) -> vec3f {
  let a = abs(d);
  var major = d.z;
  var st = d.xy;
  var face = 4u;
  if (a.x >= a.y && a.x >= a.z) { major = d.x; st = d.yz; face = 0u; }
  else if (a.y >= a.z) { major = d.y; st = d.zx; face = 2u; }
  if (major < 0.0) { face += 1u; }
  let uv = st / abs(major);
  const cells = 160.0;
  let grid = (uv * 0.5 + 0.5) * cells;
  let cell = floor(grid);
  let r = sky_hash(vec3u(vec2u(cell), face));
  if (r.z > 0.35) { return vec3f(0.0); }
  let r2 = sky_hash(vec3u(vec2u(cell), face + 6u));
  let centre = (cell + 0.2 + 0.6 * r.xy) / cells * 2.0 - 1.0;
  // Approximate angle from the face-plane offset.
  let off = uv - centre;
  let along = dot(off, uv) / (1.0 + dot(uv, uv));
  let angle = sqrt(max(dot(off, off) - along * dot(off, uv), 0.0) / (1.0 + dot(uv, uv)));
  let sigma = max(pixel * 0.7, 1e-5);
  // Partly undoes exposure so stars read in space without flaring at night.
  let brightness = (0.02 + 0.8 * pow(r2.x, 8.0)) * pow(max(sky_u.exposure, 0.3), -0.7);
  let tint = mix(vec3f(1.0, 0.82, 0.65), vec3f(0.72, 0.82, 1.0), r2.y);
  return tint * brightness * exp(-angle * angle / (sigma * sigma));
}

// Light of a body too far to have a size, which shows as the stars do: see balls.wgsl.
var<private> sky_planet: vec3f;

// Lays the fog over what the camera sees `dist` metres along `dir`, over `share` of the pixel.
fn sky_fogged(color: vec3f, share: f32, dir: vec3f, dist: f32) -> vec3f {
  let fog = sky_u.fog;
  let mu = dot(frame.camUp, dir);
  let from_ = (frame.camAltitude - fog.y) / fog.z;
  // The climb along the ray, with the planet's curve.
  let climb = (dist * mu + dist * dist / (2000.0 * sky_RG)) / fog.z;
  let to = max(from_ + climb, -1.0);
  let start = exp(-max(from_, -1.0));
  // Mean density along a straight climb.
  let rise = to - max(from_, -1.0);
  var density = start;
  if (abs(rise) > 0.001) { density = (start - exp(-to)) / rise; }
  let through = exp(-min(fog.x * density * dist, 60.0));
  let muS = dot(frame.camUp, sky_u.sunDir);
  let h = max(frame.camAltitude * 0.001, 0.0005);
  // Lit by the sky above it and that behind it, and by the sun.
  let level = normalize(dir - frame.camUp * mu + frame.camUp * 1e-4);
  let side = normalize(level + 0.2 * frame.camUp);
  let sideUp = dot(side, frame.camUp);
  let sky = 0.5 * (sky_sampleView(frame.camUp, 1.0, 0.0, h) + sky_sampleView(side, sideUp, sqrt(1.0 - sideUp * sideUp), h));
  let sun = fog.w * 0.6 * max(muS, 0.0) * sky_SUN_E * sky_u.light * sky_eclipse(vec3f(0.0)) * sky_sunTransmittance(0.1, muS) / sky_PI;
  return mix((sky + sun + sky_u.night / sky_PI) * share, color, through);
}

@fragment
fn sky_composite(in: sky_Vertex) -> @location(0) vec4f {
  let dir = normalize(sky_unproject(in.uv, 1.0));
  // Taken before any branch: derivatives need uniform control flow.
  let pixel = length(fwidth(dir)) * 0.7071;
  return vec4f(sky_compose(in, dir, pixel, vec4f(0.0)), 1.0);
}

// The finished pixel. `ball` is another body behind it all, see balls.wgsl.
fn sky_compose(in: sky_Vertex, dir: vec3f, pixel: f32, ball: vec4f) -> vec3f {
  let dsize = vec2f(textureDimensions(sky_depth));
  let depth = textureLoad(sky_depth, vec2u(min(in.uv * dsize, dsize - 1.0)), 0);
  // The scene's alpha is the share of the pixel that geometry covers, its colour
  // already weighted by it; the sky fills the rest, at edges against it.
  var cover = 0.0;
  var solid = vec3f(0.0);
  if (depth > 0.0) {
    let scene = textureSampleLevel(sky_scene, sky_sampler, in.uv, 0.0);
    cover = scene.a;
    solid = sky_solid(in, depth, scene.rgb, cover);
    if (cover >= 1.0) { return solid; }
  }
  var open = sky_open(in, dir, pixel, ball);
  if (sky_u.fog.x > 0.0) { open = sky_fogged(open, 1.0, dir, 50000.0); }
  return solid + open * (1.0 - cover);
}

fn sky_solid(in: sky_Vertex, depth: f32, color: vec3f, cover: f32) -> vec3f {
  let p = sky_unproject(in.uv, depth);
  let air = sky_aerialAt(vec2u(in.position.xy), in.uv, depth);
  var solid = color * air.T;
  var haze = air.L;
  let dist = min(length(p) * 0.001, sky_FAR);
  if (sky_CLOUDS) {
    let cloud = sky_cloudAt(in.position.xy, dist);
    solid *= cloud.a;
    haze = haze * cloud.a + cloud.rgb;
  }
  // A far ridge may find no shafts but those of the sky behind it, which take
  // off more than the air in front of it gives.
  solid += max(haze - sky_shaftsAt(in.position.xy, dist), vec3f(0.0)) * cover;
  if (sky_u.fog.x > 0.0) { solid = sky_fogged(solid, cover, normalize(p), min(length(p), 50000.0)); }
  return solid;
}

// What shows of the sun once it is all but covered: a pearly corona, uneven and
// with a few long streamers, a thin pink rim, and for the moment before and after
// the total phase one bead of the sun itself. `cover` is the share hidden at the
// camera, `angle` the ray's from the sun's middle. a: 1 on the dark disc.
fn sky_corona(dir: vec3f, angle: f32, pixel: f32, cover: f32) -> vec4f {
  let r = angle / sky_u.sunAlpha;
  if (r > 7.0) { return vec4f(0.0); }
  let away = length(sky_u.occluder.xyz);
  let dark = sky_u.occluder.xyz / away;
  // Pixels outside the dark disc's edge.
  let out_ = (atan2(length(cross(dir, dark)), dot(dir, dark)) - asin(min(sky_u.occluder.w / away, 1.0))) / max(pixel, 1e-6);
  let outside = saturate(out_ + 0.5);
  let u = normalize(cross(sky_u.sunView, sky_u.toInertial * vec3f(0.0, 0.0, 1.0)));
  let v = cross(sky_u.sunView, u);
  let turn = atan2(dot(dir, v), dot(dir, u));
  // Broad unevenness only: fine even rays look like a drawn star.
  let rays = 0.5 + 0.5 * sin(turn * 3.0 + 2.0 * sin(turn * 2.0) + 1.0);
  // Each its own width, strength and length.
  let streamers = pow(max(cos(turn - 0.3), 0.0), 9.0) * smoothstep(6.5, 2.0, r)
    + 0.75 * pow(max(cos(turn - 3.7), 0.0), 16.0) * smoothstep(5.5, 2.0, r)
    + 0.5 * pow(max(cos(turn - 2.0), 0.0), 24.0) * smoothstep(4.5, 1.5, r);
  let near = max(r, 1.0);
  let glow = 1.1 * pow(near, -5.0) + pow(near, -2.4) * (0.14 + 0.12 * rays) * smoothstep(5.0, 2.0, r)
    + 0.9 * streamers * pow(near, -1.3);
  let rim = exp(-2.0 * (out_ - 0.6) * (out_ - 0.6));
  var light = (vec3f(0.55, 0.57, 0.62) * glow * (1.0 - 0.5 * rim) + vec3f(0.6, 0.03, 0.12) * rim * (0.3 + rays))
    * (outside * smoothstep(0.975, 0.998, cover));
  // The bead: the last of the limb, on the side away from the dark disc.
  let bead = smoothstep(0.96, 0.99, cover) * smoothstep(0.0, 0.003, 1.0 - cover);
  if (bead > 0.0) {
    let lean = sky_u.sunView - dark;
    let side = lean - sky_u.sunView * dot(lean, sky_u.sunView);
    let at = normalize(sky_u.sunView + side * (sky_u.sunAlpha / max(length(side), 1e-9)));
    let off = length(dir - at) / max(pixel, 1e-6);
    light += vec3f(1.0, 0.96, 0.9) * (bead * (9.0 * exp(-off * off) + 0.1 * exp(-off / 3.0)));
  }
  return vec4f(light, (1.0 - outside) * smoothstep(0.96, 0.99, cover));
}

// The sky, and the planet's far side of it where no terrain is drawn.
fn sky_open(in: sky_Vertex, dir: vec3f, pixel: f32, ball: vec4f) -> vec3f {
  let h = max(frame.camAltitude * 0.001, 0.0005);
  let mu = dot(frame.camUp, dir);
  let sinv = length(cross(frame.camUp, dir));
  let ray = sky_ray(h, mu, sinv);
  var L = vec3f(0.0);
  var T = vec3f(1.0);
  var ground = ray.ground;
  // Sea-level hit by angle: exact near the ground, where radii round off.
  let full = sky_MARCH_FULL * sky_u.height;
  if (h < full) { ground = atan2(mu, sinv) < -sky_dip(h); }
  if (ray.hit) {
    let march = smoothstep(sky_LUT_END * sky_u.height, full, h);
    if (march < 1.0) {
      L = sky_sampleView(dir, mu, sinv, h) * (1.0 - march);
      T = textureSampleLevel(sky_transmittance, sky_sampler, sky_transmittanceUv(h, mu), 0.0).rgb;
    }
    if (march > 0.0) {
      let light = sky_march(ray, dot(dir, sky_u.sunDir), dot(frame.camUp, sky_u.sunDir), ray.s0, ray.s1,
        24, select(3, 2, ray.ground));
      L += light.L * sky_u.airLight * march;
      T = mix(T, light.T, march);
    }
    // An eclipse dims the air where the ray meets the ground, else where it
    // passes some 8 km up, or closest from above: far off it may be outside the shadow.
    var s = ray.s1;
    if (!ray.ground) {
      let shell = sky_RG + 8.0;
      s = select(0.0, sqrt(max((shell - ray.perp) * (shell + ray.perp), 0.0)), h < 8.0);
    }
    L *= sky_skylit(dir * (max(s - ray.r * ray.mu, 0.0) * 1000.0));
  }

  var color = L;
  // The sun also hides whatever lies behind it, the planet included.
  let cosSun = dot(dir, sky_u.sunView);
  let angle = atan2(length(cross(dir, sky_u.sunView)), cosSun);
  var disc = clamp((sky_u.sunAlpha - angle) / max(pixel, 1e-6) + 0.5, 0.0, 1.0);
  if (disc > 0.0 && sky_u.occluder.w > 0.0) {
    let away = length(sky_u.occluder.xyz);
    let dark = sky_u.occluder.xyz / away;
    let from_ = atan2(length(cross(dir, dark)), dot(dir, dark));
    // Taken off, not multiplied, so that the two edges of a total eclipse leave no ring.
    disc = max(disc - clamp((asin(min(sky_u.occluder.w / away, 1.0)) - from_) / max(pixel, 1e-6) + 0.5, 0.0, 1.0), 0.0);
  }
  let entry = (ray.s0 - ray.r * mu) * 0.001;
  let behind = ray.hit && entry > sky_u.sunDist * 0.001;
  if (behind && disc > 0.0) { color *= 1.0 - disc; T = mix(T, vec3f(1.0), disc); ground = false; }
  var hidden = 0.0;
  if (sky_u.occluder.w > 0.0) { hidden = eclipse_share(sky_u.sunView, sky_u.sunAlpha, sky_u.occluder.xyz, sky_u.occluder.w); }
  if (hidden > 0.96 && !ground) {
    let corona = sky_corona(dir, angle, pixel, hidden);
    // The dark disc is darker than the glow around it, as an eye sees it.
    color = color * (1.0 - 0.7 * corona.a) + T * corona.rgb * (1.0 - ball.a);
    // Twilight all round, from the air beyond the shadow that the sun still reaches.
    let low = max(atan2(mu, sinv) + sky_dip(h), 0.0);
    color += vec3f(0.085, 0.03, 0.008) * (exp(-low / 0.07) * smoothstep(0.985, 1.0, hidden) * (1.0 - smoothstep(10.0, 40.0, h)));
  }
  var cloud = vec4f(0.0, 0.0, 0.0, 1.0);
  if (sky_CLOUDS) {
    cloud = sky_cloudAt(in.position.xy, sky_FAR);
    // A sun nearer than the planet is in front of its clouds too.
    if (behind) { cloud = mix(cloud, vec4f(0.0, 0.0, 0.0, 1.0), disc); }
  }
  if (!ground) {
    if (disc > 0.0) {
      let k = min(sin(min(angle, sky_u.sunAlpha)) / max(sin(sky_u.sunAlpha), 1e-6), 1.0);
      let limb = 1.0 - sqrt(max(0.0, 1.0 - k * k));
      // The disc is so bright that it is dimmed twice: thick cloud hides it, thin cloud glows.
      let through = select(cloud.a, 1.0, behind);
      color += T * (sky_SUN_E / 10.0) * (1500.0 * disc * through * (1.0 - ball.a)) * (vec3f(1.0) - vec3f(0.5, 0.62, 0.74) * limb);
    }
    let skyLum = dot(L, vec3f(0.2126, 0.7152, 0.0722));
    color += (sky_stars(sky_u.toInertial * dir, pixel) + sky_planet) * T * exp(-skyLum * 40.0) * (1.0 - disc) * (1.0 - ball.a);
    color += T * ball.rgb;
  }
  return max(color * cloud.a + cloud.rgb - sky_shaftsAt(in.position.xy, sky_FAR), vec3f(0.0));
}
