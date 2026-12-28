// Laid stones, for cobbled roads and for the ground of cobbled squares.
// Prepended to roads.wgsl and to src/terrain/terrain.wgsl. `p` is metres on the
// ground, `f` the pixel's footprint.

// Across the road and along it.
const SETT = vec2f(0.18, 0.12);

fn hash(p: vec2f) -> f32 {
  var h = (bitcast<u32>(i32(p.x)) * 0x8da6b343u) ^ (bitcast<u32>(i32(p.y)) * 0xd8163841u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32(h >> 8u) / 16777216.0;
}

// Value noise in [-1, 1] on cells of `cell` metres, gone before they shrink to two pixels.
fn grain(p: vec2f, cell: vec2f, f: f32) -> f32 {
  let weight = 1.0 - smoothstep(0.25, 0.7, f / min(cell.x, cell.y));
  if (weight <= 0.0) { return 0.0; }
  let q = p / cell;
  let low = floor(q);
  let t = q - low;
  let u = t * t * (3.0 - 2.0 * t);
  let value = mix(mix(hash(low), hash(low + vec2f(1.0, 0.0)), u.x), mix(hash(low + vec2f(0.0, 1.0)), hash(low + vec2f(1.0, 1.0)), u.x), u.y);
  return (2.0 * value - 1.0) * weight;
}

struct Texel {
  tint: vec3f, // mean about 1
  tilt: vec2f, // of the normal, across and along
}

// Rounded setts in staggered rows, each of its own tone and domed, with dark,
// mossy joints; an even tone before a pixel spans 1.5 cm.
fn setts(p: vec2f, f: f32) -> Texel {
  let sharp = 1.0 - smoothstep(0.006, 0.015, f);
  let stain = 1.0 + 0.16 * grain(p, vec2f(1.3, 1.9), f) + 0.08 * grain(p, vec2f(0.45), f);
  let moss = smoothstep(0.0, 0.6, grain(p, vec2f(0.7), f));
  let joint = mix(vec3f(0.45), vec3f(0.4, 0.75, 0.2), moss);
  // The share of the ground the stones take, and their tone for a mean of 1.
  var share = 0.8;
  var tone = 1.12;
  var tilt = vec2f(0.0);
  if (sharp > 0.0) {
    let row = floor(p.y / SETT.y);
    let q = vec2f(p.x / SETT.x + 0.5 * (row - 2.0 * floor(0.5 * row)) + 0.25 * hash(vec2f(row, 7.0)), p.y / SETT.y);
    let stone = floor(q);
    let local = (q - stone - 0.5) * SETT;
    let half = 0.5 * SETT - 0.006;
    let corner = abs(local) - half + 0.03;
    let d = length(max(corner, vec2f(0.0))) + min(max(corner.x, corner.y), 0.0) - 0.03;
    let covered = saturate(0.5 - d / f);
    share = mix(share, covered, sharp);
    tone *= 1.0 + 0.45 * (hash(stone) - 0.5) * sharp;
    let out = clamp(local / half, vec2f(-1.0), vec2f(1.0));
    tilt = 0.5 * out * out * out * covered * sharp;
  }
  return Texel(mix(joint, vec3f(tone), share) * stain, tilt);
}
