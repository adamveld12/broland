// Into the four samples of the pass for thin things, and out again. Going in,
// every sample of a pixel takes what the single-sample pass drew there. Coming
// out, the pass resolves colour itself, so the alpha of a pixel becomes the share
// of its samples that hold anything, the rest of it being sky; depth is resolved
// here.

@group(0) @binding(0) var samples: texture_depth_multisampled_2d;
@group(0) @binding(1) var base_color: texture_2d<f32>;
@group(0) @binding(2) var base_depth: texture_depth_2d;

struct Carried {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@fragment
fn carry_fs(@builtin(position) position: vec4f) -> Carried {
  let at = vec2u(position.xy);
  return Carried(textureLoad(base_color, at, 0), textureLoad(base_depth, at, 0));
}

@vertex
fn resolve_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, 1.0 - f32(i & 2u) * 2.0, 0.0, 1.0);
}

// Of the samples that hold something, sky being 0, the nearest of four only if it
// is all there is or they are a pair, else the second. A pixel half covered by sky
// keeps a depth, so that its colour is used, and a pixel a tree shares with far
// land takes the haze of whichever fills more of it. The nearest would leave a
// dark rim of clear air around trees, the farthest a pale one.
@fragment
fn resolve_fs(@builtin(position) position: vec4f) -> @builtin(frag_depth) f32 {
  let at = vec2u(position.xy);
  let a = textureLoad(samples, at, 0);
  let b = textureLoad(samples, at, 1);
  let c = textureLoad(samples, at, 2);
  let d = textureLoad(samples, at, 3);
  let high = vec2f(max(a, b), max(c, d));
  let low = vec2f(min(a, b), min(c, d));
  let first = max(high.x, high.y);
  let second = max(min(high.x, high.y), max(low.x, low.y));
  let third = min(min(high.x, high.y), max(low.x, low.y));
  return select(first, second, third > 0.0);
}

// Experiment: the depth of the trees drawn ahead of the ground (`cover`), into
// the ground's pass, so that the ground is not shaded where they will lie. Only
// where every pixel within REACH is covered too, and a little farther than the
// trees, so that no edge of theirs is left without ground behind it.
@group(0) @binding(3) var cover: texture_depth_2d;
override REACH: i32;

@fragment
fn cover_fs(@builtin(position) position: vec4f) -> Carried {
  let at = vec2i(position.xy);
  var depth = textureLoad(cover, at, 0);
  for (var y = -REACH; y <= REACH && depth > 0.0; y++) {
    for (var x = -REACH; x <= REACH; x++) {
      depth = min(depth, textureLoad(cover, at + vec2i(x, y), 0));
    }
  }
  if (depth == 0.0) { discard; }
  // The colour is masked off; WebKit wants one for the pass's target.
  return Carried(vec4f(0.0), depth * 0.999);
}
