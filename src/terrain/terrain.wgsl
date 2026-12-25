// `Frame`, `frame` and shade_surface() are prepended by the Terrain class.

struct Tile {
  // xyz: corner at sea level relative to the camera, w: norm of the cube point. Order 00 10 01 11.
  corner: array<vec4f, 4>,
  normal: array<vec4f, 4>,
  // morph start, morph end, skirt depth, camera ground height
  params: vec4f,
  // slot, parent slot, quadrant x, quadrant y
  ids: vec4u,
}

@group(1) @binding(0) var<storage, read> tiles: array<Tile>;
@group(1) @binding(1) var heightTex: texture_2d_array<f32>;
@group(1) @binding(2) var albedoTex: texture_2d_array<f32>;
@group(1) @binding(3) var normalTex: texture_2d_array<f32>;
@group(1) @binding(4) var linearClamp: sampler;

const R = ${RADIUS};
const QUADS = ${QUADS};
const TEXELS = ${TEXELS}.0;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) vertical: vec3f,
  @location(2) grid: vec2f,
  // raw height (negative under water), morph factor
  @location(3) heightMorph: vec2f,
  @location(4) @interpolate(flat) ids: vec4u,
}

fn load_height(v: vec2i, slot: u32) -> vec2f {
  return textureLoad(heightTex, v + 2, slot, 0).rg;
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> Varyings {
  let t = tiles[instance];
  // The outermost ring of the grid repeats the edge vertices, lowered, as a skirt.
  let ring = vec2i(i32(vertex % (QUADS + 3u)), i32(vertex / (QUADS + 3u))) - 1;
  let g = clamp(ring, vec2i(0), vec2i(i32(QUADS)));
  let skirt = select(0.0, t.params.z, any(ring != g));
  let f = vec2f(g) / f32(QUADS);

  // Proland's spherical deformation.
  var a = vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y)
    * vec4f(t.corner[0].w, t.corner[1].w, t.corner[2].w, t.corner[3].w);
  a /= a.x + a.y + a.z + a.w;
  var base = vec3f(0.0);
  var m = vec3f(0.0);
  for (var i = 0; i < 4; i++) {
    base += a[i] * t.corner[i].xyz;
    m += a[i] * t.normal[i].xyz;
  }
  // 1 - |m| from corner differences: subtracting |m| from 1 in f32 would be wrong by 0.4 m.
  var e = 0.0;
  for (var i = 0; i < 3; i++) {
    for (var j = i + 1; j < 4; j++) {
      let d = (t.corner[i].xyz - t.corner[j].xyz) / R;
      e += a[i] * a[j] * dot(d, d);
    }
  }
  let k = sqrt(1.0 - e);
  let sag = R * e / (1.0 + k);

  // The same distance the CPU uses to split, so morph is 1 wherever the parent takes over.
  let dist = length(base + m * ((t.params.w + sag) / k));
  let morph = clamp((dist - t.params.x) / (t.params.y - t.params.x), 0.0, 1.0);

  // The parent mesh: its vertices are the even ones, its quads split along (1,0)-(0,1).
  let odd = g & vec2i(1);
  let step = vec2i(odd.x, -odd.y);
  let slot = t.ids.x;
  let own = load_height(g, slot);
  let parent = 0.5 * (max(load_height(g - step, slot).g, 0.0) + max(load_height(g + step, slot).g, 0.0));
  // The parent's chord lies this far under the sphere between its vertices.
  let edge = t.corner[1].xyz - t.corner[0].xyz;
  let chordSag = f32(odd.x + odd.y) * dot(edge, edge) * 4.0 / (f32(QUADS * QUADS) * 8.0 * R);
  let h = mix(max(own.r, 0.0), parent, morph) - morph * chordSag - skirt;

  let position = base + m * ((h + sag) / k);
  var out: Varyings;
  out.position = frame.viewProj * vec4f(position, 1.0);
  out.offset = position;
  out.vertical = m / k;
  out.grid = vec2f(g);
  out.heightMorph = vec2f(mix(own.r, own.g, morph), morph);
  out.ids = t.ids;
  return out;
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let uv = (in.grid + 2.5) / TEXELS;
  let parentUv = (vec2f(in.ids.zw) * f32(QUADS / 2u) + in.grid * 0.5 + 2.5) / TEXELS;
  let morph = in.heightMorph.y;
  var albedo = mix(
    textureSampleLevel(albedoTex, linearClamp, uv, in.ids.x, 0.0),
    textureSampleLevel(albedoTex, linearClamp, parentUv, in.ids.y, 0.0),
    morph,
  );
  var normal = normalize(mix(
    textureSampleLevel(normalTex, linearClamp, uv, in.ids.x, 0.0).xyz,
    textureSampleLevel(normalTex, linearClamp, parentUv, in.ids.y, 0.0).xyz,
    morph,
  ));
  if (in.heightMorph.x < 0.0) {
    let depth = -in.heightMorph.x;
    albedo = vec4f(mix(vec3f(0.06, 0.22, 0.22), vec3f(0.004, 0.018, 0.05), 1.0 - exp(-depth / 60.0)), 0.08);
    normal = normalize(in.vertical);
  }
  return vec4f(shade_surface(albedo.rgb, albedo.a, normal, in.offset), 1.0);
}
