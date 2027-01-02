// Cities too far off for the ground to show them, grey by day and lit by night:
// one quad a city, on the ground, or facing the camera once it is no wider than
// a few pixels. Colours come times their cover, and light adds to them. Put the
// lighting of src/sky, layoutWgsl and `hash` in front.

const afar_RADIUS = ${RADIUS};
// Between these distances the ground's own lamps, in src/terrain, hand over to these.
const afar_NEAR = vec2f(${NEAR});
// Sine of the sun's height between which the lamps go on.
const afar_DUSK = vec2f(-0.1, 0.0);

struct City {
  dir: vec3f,
  radius: f32,
  // Of its streets, unit; the other axis is square to it and up.
  along: vec3f,
  seed: u32,
  // Of the ground above the sea, metres.
  height: f32,
  // 1 once the ground nearby shows its lamps.
  near: f32,
  // Radius of a circle about as large as the city with its suburbs.
  size: f32,
  // Where the bits of the ground around it are in `land`, times 32, and cells a side; 0 if all of it can be built on.
  land: u32,
  reach: vec4u, // `City.reach`
}
@group(1) @binding(0) var<storage, read> cities: array<City>;
// Unit; `Frame` has the moon by night.
@group(1) @binding(1) var<uniform> sunward: vec3f;
@group(1) @binding(2) var<storage, read> land: array<u32>;

struct Varyings {
  @builtin(position) position: vec4f,
  // Metres from the middle, or shares of the half side of a small quad.
  @location(0) at: vec2f,
  // Radius in metres, 0 for a small quad; peak of layout.ts; brightness.
  @location(1) @interpolate(flat) size: vec3f,
  @location(2) @interpolate(flat) seed: u32,
  @location(3) @interpolate(flat) land: u32,
  // Share of the patch by day.
  @location(4) @interpolate(flat) day: f32,
  // Metres from the camera.
  @location(5) offset: vec3f,
  @location(6) @interpolate(flat) reach: vec4u,
  // Metres from the middle to the edges of the quad.
  @location(7) @interpolate(flat) half: f32,
}

const CORNERS = array(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));

// 0 to 1, by the region: some are lit densely and some lie nearly dark, over two or three thousand kilometres.
fn wealth(dir: vec3f) -> f32 {
  var sum = 0.0;
  var p = dir * 2.6 + 11.3;
  for (var octave = 0; octave < 3; octave++) {
    let c = vec3i(floor(p));
    let f = fract(p);
    let w = f * f * (3.0 - 2.0 * f);
    var corners: array<f32, 8>;
    for (var i = 0; i < 8; i++) { corners[i] = region_hash(c + vec3i(i & 1, (i >> 1u) & 1, i >> 2u)); }
    let x = mix(vec4f(corners[0], corners[2], corners[4], corners[6]), vec4f(corners[1], corners[3], corners[5], corners[7]), w.x);
    let y = mix(x.xz, x.yw, w.y);
    sum += mix(y.x, y.y, w.z) / f32(1 << u32(octave));
    p = p.yzx * 2.1 + 3.7;
  }
  return smoothstep(0.55, 1.2, sum);
}

fn region_hash(p: vec3i) -> f32 {
  var v = bitcast<vec3u>(p) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  return f32(v.x >> 8u) / 16777216.0;
}

// The share of a city's light that shows from `away` metres. The farther off,
// the more cities share a pixel: if all showed, land would be one sheet of
// light. So small ones go first, and last in the regions that are lit most.
fn shown(radius: f32, away: f32, dir: vec3f) -> f32 {
  let middling = min(380.0 * pow(away / 600000.0, 0.45), 1700.0);
  if (radius < 0.63 * middling) { return 0.0; }
  let least = middling * mix(1.8, 0.75, wealth(dir));
  return smoothstep(0.85 * least, 1.35 * least, radius) * min(1.0, 4e7 / away);
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Varyings {
  var out: Varyings;
  let city = cities[index];
  let on = 1.0 - smoothstep(afar_DUSK.x, afar_DUSK.y, dot(city.dir, sunward));
  let base = frame.camUp * frame.camRadius;
  let centre = city.dir * (afar_RADIUS + city.height + 20.0) - base;
  let away = length(centre);
  let far = 1.0 - city.near * (1.0 - smoothstep(afar_NEAR.x, afar_NEAR.y, away));
  if (far <= 0.0) { return out; }
  let corner = CORNERS[vertex];
  let peak = clamp(0.25 + 0.75 * (city.radius - 350.0) / 650.0, 0.25, 1.0);
  // As shade_lamps of src/sky/lighting.wgsl.
  var light = on * far * 0.3 * clamp(pow(away / 1500.0, 0.55), 1.0, 20.0);
  if (light > 0.0) { light *= shown(city.radius, away, city.dir); }
  // Metres that a pixel covers there: the second row of a projection scales by 1 / tan of half the view.
  let tall = length(vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y));
  let pixel = 2.0 * away / (tall * frame.viewport.y);
  let half = city_outer(city.radius, city.reach);
  out.half = half;
  out.reach = city.reach;
  if (half > 3.0 * pixel) {
    let across = cross(city.dir, city.along);
    out.offset = centre + (corner.x * city.along + corner.y * across) * half;
    out.day = far * (1.0 - on);
    out.at = corner * half;
    out.size = vec3f(city.radius, peak, light);
  } else {
    // Over no less than a spot of three pixels, and dimmer for that; more so the small ones, to tell them apart.
    let side = max(0.9 * city.size, 1.5 * pixel);
    let right = normalize(cross(centre, city.dir));
    let up = normalize(cross(right, centre));
    out.offset = centre + (corner.x * right + corner.y * up) * side;
    out.at = corner;
    var dry = 1.0;
    if (city.land > 0u) {
      let side = city.land & 31u;
      let words = side * side / 32u;
      var fit = 0u;
      for (var i = 0u; i < words; i++) { fit += countOneBits(land[(city.land >> 5u) + i]); }
      // The corners of the square lie beyond the city.
      dry = min(1.0, 1.27 * f32(fit) / f32(32u * words));
    }
    // Towards the limb as many lie behind each other as are spread out below.
    light *= mix(1.0, mix(0.15, 1.0, smoothstep(0.0, 0.5, -dot(city.dir, centre) / away)), smoothstep(1e6, 5e6, away));
    out.size = vec3f(0.0, peak, light * 0.07 * city.radius / side * clamp(city.radius / 900.0, 0.4, 2.0) * mix(0.4, 1.0, dry));
    out.day = far * (1.0 - on) * dry * min(1.0, pow(0.8 * city.size / side, 2.0));
    // Nothing that would show.
    if (light <= 0.0 && out.day < 0.01) { return Varyings(); }
  }
  out.position = frame.viewProj * vec4f(out.offset, 1.0);
  out.seed = city.seed;
  out.land = city.land;
  // As if a little nearer: the ground drawn far off is coarse, and may stand higher.
  out.position.z *= 1.0 + max(150.0, 0.01 * away) / away;
  return out;
}

fn landed(first: u32, side: i32, x: i32, y: i32) -> f32 {
  let n = u32(clamp(y, 0, side - 1) * side + clamp(x, 0, side - 1));
  return f32((land[first + (n >> 5u)] >> (n & 31u)) & 1u);
}

// The share of the ground at `at`, from -1 to 1 across the quad, that can be built on.
fn dryness(bits: u32, at: vec2f) -> f32 {
  if (bits == 0u) { return 1.0; }
  let first = bits >> 5u;
  let side = i32(bits & 31u);
  let s = (at * 0.5 + 0.5) * f32(side) - 0.5;
  let cell = floor(s);
  let f = s - cell;
  let i = vec2i(cell);
  return smoothstep(0.3, 0.7, mix(mix(landed(first, side, i.x, i.y), landed(first, side, i.x + 1, i.y), f.x),
    mix(landed(first, side, i.x, i.y + 1), landed(first, side, i.x + 1, i.y + 1), f.x), f.y));
}

// The mean colour of the ground in a city times its cover, by the rules of
// ground.wgsl, which takes over nearer by.
fn painted(sprawl: f32, urban: f32) -> vec4f {
  let core = smoothstep(city_CORE - 0.05, city_CORE + 0.05, urban);
  let town = smoothstep(city_TOWN - 0.05, city_TOWN + 0.05, urban);
  let built = 1.0 - city_fields(sprawl);
  let out = -sprawl / city_FRINGE;
  let streets = 0.75 * saturate((0.95 - out) / 0.6) + 0.25 * saturate((0.98 - out) / 0.3);
  let house = city_taken(sprawl) * streets;
  let garden = 2.0 * city_GARDENS / city_BLOCK;
  var color = vec4f(0.0);
  color = mix(color, vec4f(0.2, 0.19, 0.175, 1.0), built * mix(mix(0.12 * house, 0.75, town) * (1.0 - garden), 1.0, core));
  color = mix(color, vec4f(0.19, 0.16, 0.14, 1.0), built * 0.45 * mix(mix(0.8 * house, 0.8, town), 1.0, core));
  color = mix(color, vec4f(0.24, 0.235, 0.22, 1.0), 0.29 * streets);
  return mix(color, vec4f(0.055, 0.055, 0.058, 1.0), 0.19 * streets);
}

fn sunlit(paint: vec4f, day: f32, offset: vec3f) -> vec4f {
  let cover = paint.a * day;
  if (cover <= 0.003) { return vec4f(0.0); }
  let up = normalize(frame.camUp * frame.camRadius + offset);
  // Paler with distance than it is, or its few pixels would be lost among bare ground.
  let pale = 0.85 * smoothstep(afar_NEAR.y, 2.0 * afar_NEAR.y, length(offset));
  return vec4f(shade_surface(mix(paint.rgb / paint.a, vec3f(0.42, 0.425, 0.44), pale), 0.95, up, offset) * cover, cover);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let width = 0.7 * length(fwidth(in.at));
  // Some cities have whiter lamps than others.
  let tint = f32(in.seed >> 24u) / 255.0;
  let amber = mix(vec3f(1.0, 0.46, 0.15), vec3f(1.0, 0.58, 0.27), tint);
  let white = mix(vec3f(1.0, 0.66, 0.34), vec3f(1.0, 0.74, 0.48), tint);
  if (in.size.x <= 0.0) {
    // Of volume 1 over a unit disc.
    let r2 = dot(in.at, in.at);
    let spot = 3.0 * pow(max(1.0 - r2, 0.0), 2.0);
    let half = 0.5 * in.size.y;
    return vec4f(mix(amber, white, 0.25 * in.size.y) * in.size.z * spot, 0.0) + sunlit(painted(0.5, half), min(1.0, in.day * spot), in.offset);
  }
  // The blocks go before they are smaller than a pixel, and larger patches after them.
  let q = in.at / city_BLOCK;
  let block = floor(q);
  let near = 1.0 - smoothstep(0.4 * city_BLOCK, 1.2 * city_BLOCK, width);
  let rough = mix(0.5, city_random(block, 1, in.seed), near);
  let sprawl = city_urban(mix(q, block + 0.5, near), in.size.x, in.seed, in.reach, rough);
  if (sprawl <= -city_FRINGE) { return vec4f(0.0); }
  let urban = select(sprawl, in.size.y * sprawl, sprawl > 0.0);
  // Fewer streets towards the edge and past it.
  let edge = (1.0 - city_fields(sprawl)) * mix(0.1, 1.0, smoothstep(-0.9 * city_FRINGE, 0.1, sprawl));
  let dry = dryness(in.land, in.at / in.half);
  let two = 1.0 - smoothstep(0.8 * city_BLOCK, 2.4 * city_BLOCK, width);
  let patches = mix(1.0, 2.0 * city_patches(q, 2.0, 920, in.seed), 0.8 * two) * mix(0.5, 1.5, city_patches(q, 5.0, 921, in.seed));
  let core = smoothstep(0.5, 0.95, urban);
  let level = city_lamps(in.at, urban, in.seed, width, vec2f(1.0)) * patches * (1.0 + 2.0 * core);
  let ground = sunlit(painted(sprawl, urban), in.day * dry, in.offset);
  return vec4f(mix(amber, white, saturate(core + 0.3 * urban)) * in.size.z * level * edge * dry, 0.0) + ground;
}
