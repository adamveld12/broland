// The plan of a city as the shaders see it: how far it spreads and where its
// lamps stand. The rules are those of layout.ts; keep them in step. Put the
// constants of layout.ts and `hash` with it.

fn city_random(at: vec2f, k: i32, seed: u32) -> f32 {
  return f32(hash(vec3i(vec2i(at), k), seed) & 1023u) / 1023.0;
}

// Smooth between random values every `n` blocks.
fn city_patches(at: vec2f, n: f32, k: i32, seed: u32) -> f32 {
  let cell = floor(at / n);
  let f = at / n - cell;
  let s = f * f * (3.0 - 2.0 * f);
  let low = mix(city_random(cell, k, seed), city_random(cell + vec2f(1.0, 0.0), k, seed), s.x);
  let high = mix(city_random(cell + vec2f(0.0, 1.0), k, seed), city_random(cell + 1.0, k, seed), s.x);
  return mix(low, high, s.y);
}

// `reachAt` of suburbs.ts, of `City.reach` in 16 bytes.
fn city_sector(reach: vec4u, k: u32) -> f32 {
  let n = k % city_SECTORS;
  return f32((reach[n >> 2u] >> (8u * (n & 3u))) & 255u) / city_STEPS;
}
fn city_reach(reach: vec4u, at: vec2f) -> f32 {
  let a = (atan2(at.y, at.x) / 6.28318531 + 1.0) * f32(city_SECTORS);
  let k = u32(a);
  return mix(city_sector(reach, k), city_sector(reach, k + 1u), a - f32(k));
}

// `outerOf` of suburbs.ts.
fn city_outer(radius: f32, reach: vec4u) -> f32 {
  var most = 0u;
  for (var i = 0u; i < 4u; i++) {
    let four = unpack4xU8(reach[i]);
    most = max(most, max(max(four.x, four.y), max(four.z, four.w)));
  }
  return city_BEYOND * radius * f32(most) / city_STEPS;
}

// `sprawlAt` of layout.ts: 1 in the middle, 0 where the suburbs begin,
// -city_FRINGE where they end. `at` in blocks from the middle, `rough` the
// block's own share of chance, 0.5 where blocks are too small to see.
fn city_urban(at: vec2f, radius: f32, seed: u32, reach: vec4u, rough: f32) -> f32 {
  let r = length(at) * city_BLOCK / radius;
  // It grows farthest along its two axes.
  let slant = 2.0 * abs(at.x * at.y) / max(dot(at, at), 1e-4);
  let lobes = 0.65 * city_patches(at, 6.0, 900, seed) + 0.35 * city_patches(at, 3.0, 901, seed);
  let inside = 1.0 + city_RAGGED * (1.0 - rough) - r * (1.0 + city_STAR * slant) - city_LOBES * lobes * min(1.0, 2.0 * r);
  if (inside > 0.0) { return inside; }
  let far = city_reach(reach, at);
  let out = -inside / max(0.25, far - 0.85);
  // Country reaches in between the suburbs, and some of them lie apart.
  let spots = 0.6 * city_patches(at, 12.0, 902, seed) + 0.4 * city_patches(at, 30.0, 903, seed) - 0.5;
  return -city_FRINGE * (max(0.2 * out, out + 1.1 * spots * min(1.0, 3.0 * out) * min(1.0, far - 1.0)) + 8.0 * max(0.0, r / far - 1.0));
}

// `urbanAt` of layout.ts; `peak` is peakOf there.
fn city_level(sprawl: f32, at: vec2f, peak: f32, seed: u32) -> f32 {
  if (sprawl > 0.0) { return peak * sprawl; }
  return select(sprawl, city_TOWN + 0.01, peak > 0.6 && sprawl > -0.7 * city_FRINGE && city_patches(at, 5.0, 904, seed) > city_HUBS);
}

// `streetAt` of layout.ts: whether the piece of a street exists by the greater
// `city_urban` of the blocks beside it. `k` is 940 for streets along y, 941 for x.
fn city_street(line: f32, piece: f32, k: i32, seed: u32, near: f32) -> f32 {
  let least = select(0.35 + 0.6 * city_random(vec2f(line, piece), k, seed), 0.68 + 0.3 * city_random(vec2f(line, 0.0), k + 2, seed), fract(line / 4.0) == 0.0);
  return step(-city_FRINGE * least, near);
}

// `taken` of layout.ts.
fn city_taken(sprawl: f32) -> f32 {
  return select(0.74 * smoothstep(-city_FRINGE, -0.4 * city_FRINGE, sprawl), 0.74 + 0.14 * smoothstep(0.0, 0.3, sprawl), sprawl > 0.0);
}

// The share of blocks that are fields, as `isField` of layout.ts.
fn city_fields(sprawl: f32) -> f32 {
  return select(0.0, 0.74 - 0.7 * smoothstep(-city_FRINGE, -0.45 * city_FRINGE, sprawl), sprawl < 0.06);
}

// How brightly lamps light the street that crosses at `across` metres and runs
// on at `along`; the pools run together, then the street with the blocks.
fn city_pools(across: f32, along: f32, width: f32) -> f32 {
  let x = 1.0 + across * across / (city_POOL * city_POOL);
  let u = (fract(along / city_LAMPS) - 0.5) * city_LAMPS;
  let y = x + u * u / (city_POOL * city_POOL);
  let line = 1.5708 * city_POOL / city_LAMPS * pow(x, -1.5);
  let mean = 3.1416 * city_POOL * city_POOL / (city_LAMPS * city_BLOCK);
  return mix(mix(1.0 / (y * y), line, smoothstep(3.0, 12.0, width)), mean, smoothstep(12.0, 45.0, width));
}

// Lamp light on the ground at p metres, 1 under a lamp of a main street;
// `there` is how much there is of the nearest streets along y and x.
fn city_lamps(p: vec2f, urban: f32, seed: u32, width: f32, there: vec2f) -> f32 {
  let q = p / city_BLOCK;
  let line = round(q);
  let d = (q - line) * city_BLOCK;
  // Every fourth street is a main one. Side streets are dimmer, unevenly so.
  let busy = smoothstep(0.5 * city_TOWN, city_CORE, urban);
  let blocks = smoothstep(30.0, 70.0, width);
  let own = mix(vec2f(city_random(vec2f(line.x, floor(q.y)), 910, seed), city_random(vec2f(floor(q.x), line.y), 911, seed)), vec2f(0.5), blocks);
  let side = mix(0.16, 0.5, busy) * (0.4 + 1.2 * own);
  let main = mix(select(vec2f(0.0), vec2f(1.0), fract(line / 4.0) == vec2f(0.0)), vec2f(0.25), blocks);
  let bright = there * mix(side, vec2f(mix(0.6, 1.0, busy)), main);
  let core = smoothstep(city_CORE - 0.08, city_CORE + 0.1, urban);
  return min(1.0, bright.x * city_pools(d.x, p.y, width) + bright.y * city_pools(d.y, p.x, width) + 0.05 * core);
}
