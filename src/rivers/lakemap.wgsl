// A lake's map, drawn once: how far inside its shore each point lies, and how deep
// the rivers are that run into it. Coordinates are metres in the lake's plane (lakes.ts).

struct Bake {
  // Of the first texel's corner, and metres a texel.
  origin: vec2f,
  texel: f32,
  // Segments of the lake's outline, of its islands' outlines and of rivers.
  shore: u32,
  islands: u32,
  rivers: u32,
}

@group(0) @binding(0) var<uniform> bake: Bake;
// The outlines as (a, b); then per river segment (a, b), (half width, depth, 0, 0).
@group(0) @binding(1) var<storage, read> segments: array<vec4f>;

// As far as a lake's bed deepens.
const REACH = 40.0;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * -4.0 + 1.0, 0.0, 1.0);
}

fn distance_to(p: vec2f, s: vec4f) -> f32 {
  let along = s.zw - s.xy;
  let t = clamp(dot(p - s.xy, along) / max(dot(along, along), 1e-6), 0.0, 1.0);
  return distance(p, s.xy + t * along);
}

// Whether the ray from p towards +x crosses the segment.
fn crosses(p: vec2f, s: vec4f) -> bool {
  return (s.y > p.y) != (s.w > p.y) && p.x < s.x + (s.z - s.x) * (p.y - s.y) / (s.w - s.y);
}

@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec2f {
  let p = bake.origin + position.xy * bake.texel;
  var nearest = REACH;
  var lake = false;
  var island = false;
  for (var i = 0u; i < bake.shore + bake.islands; i++) {
    let s = segments[i];
    nearest = min(nearest, distance_to(p, s));
    if (crosses(p, s)) {
      if (i < bake.shore) { lake = !lake; } else { island = !island; }
    }
  }
  var depth = 0.0;
  let first = bake.shore + bake.islands;
  for (var i = 0u; i < bake.rivers; i++) {
    let river = segments[first + 2u * i + 1u];
    let across = distance_to(p, segments[first + 2u * i]) / river.x;
    depth = max(depth, river.y * (1.0 - across * across));
  }
  return vec2f(select(-nearest, nearest, lake && !island), depth);
}
