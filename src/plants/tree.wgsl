// Trees drawn from baked depth views, after section 5 of Bruneton and Neyret 2012,
// "Real-time Realistic Rendering and Lighting of Forests". One proxy per tree,
// facing the camera: one or two look-ups along the view ray and one along the sun ray,
// each blending the three nearest views. common.wgsl is prepended.

@group(1) @binding(2) var tree_views: texture_2d_array<f32>;
@group(1) @binding(3) var view_sampler: sampler;

// Foliage extinction per metre, and the hotspot's depth and narrowness.
const tree_EXTINCTION = 1.3;
const tree_HOTSPOT = vec2f(0.35, 3.0);
struct tree_Varyings {
  @builtin(position) position: vec4f,
  // Texture coordinates on the centre plane: view 0 and 1; view 2 and light 0; light 1 and 2.
  @location(0) uvA: vec4f,
  @location(1) uvB: vec4f,
  @location(2) uvC: vec4f,
  // Their change per unit along the view ray, in the same order.
  @location(3) stepA: vec4f,
  @location(4) stepB: vec4f,
  @location(5) stepC: vec4f,
  // Depth of the plane point in each view, and its change along the ray; w: two blend weights.
  @location(6) viewAt: vec4f,
  @location(7) viewStep: vec4f,
  @location(8) lightAt: vec4f,
  @location(9) lightStep: vec4f,
  // xyz: camera to the point on the centre plane; w: its height in the tree, in radii.
  @location(10) offset: vec4f,
  // xyz: view ray, one radius long, in metres; w: its rise in the tree.
  @location(11) ray: vec4f,
  // x: mip level, y: dither shift, z: radius in metres, w: species.
  @location(12) @interpolate(flat) info: vec4f,
  // x, y: the three views and lights with the slot; z, w: free for the caller.
  @location(13) @interpolate(flat) layers: vec4u,
  // Free for the caller.
  @location(14) color: vec4f,
  @location(15) extra: vec4f,
}

struct tree_Hit {
  alpha: f32,
  offset: vec3f,   // camera to the point seen
  sky: f32,        // share of skylight that reaches it through its own crown
  path: f32,       // metres of foliage between it and the sun
  below: f32,      // metres below the top of the tree
  along: f32,      // radii from the centre plane along the view ray
}

struct tree_Blend {
  views: vec3u,
  weights: vec3f,
}

// The three views around a unit direction in the tree's axes: a hemi-octahedral
// grid with elevations stretched to reach below the horizon.
fn tree_blend(dir: vec3f) -> tree_Blend {
  let elevation = asin(clamp(dir.y, -1.0, 1.0));
  let e = clamp((elevation + view_BELOW) * (1.57079633 / (1.57079633 + view_BELOW)), 0.0, 1.57079633);
  let flatLength = max(length(dir.xz), 1e-6);
  let d = vec3f(dir.x / flatLength * cos(e), sin(e), dir.z / flatLength * cos(e));
  let p = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  let last = f32(view_GRID - 1u);
  let grid = clamp((vec2f(p.x + p.y, p.x - p.y) + 1.0) * (0.5 * last), vec2f(0.0), vec2f(last));
  let cell = min(vec2u(grid), vec2u(view_GRID - 2u));
  let f = grid - vec2f(cell);
  let low = cell.x + cell.y * view_GRID;
  if (f.x + f.y < 1.0) {
    return tree_Blend(vec3u(low, low + 1u, low + view_GRID), vec3f(1.0 - f.x - f.y, f.x, f.y));
  }
  return tree_Blend(vec3u(low + view_GRID + 1u, low + view_GRID, low + 1u), vec3f(f.x + f.y - 1.0, 1.0 - f.x, 1.0 - f.y));
}

// A view's projection of a point, and of a direction, in radii.
fn tree_project(view: u32, p: vec3f) -> vec3f {
  let right = flora.basis[view * 2u].xyz;
  let toEye = flora.basis[view * 2u + 1u].xyz;
  return vec3f(dot(p, right), -dot(p, cross(toEye, right)), -dot(p, toEye));
}

/** Where (uv, view) lies in a layer that holds all views, `size` texels each. */
fn view_uv(uv: vec2f, view: u32, size: f32, lod: f32) -> vec2f {
  // Half a texel of the coarser level read, so that no view bleeds into the next.
  let edge = min(0.5 * exp2(ceil(lod)) / size, 0.5);
  return (vec2f(f32(view % view_GRID), f32(view / view_GRID)) + clamp(uv, vec2f(edge), vec2f(1.0 - edge))) / f32(view_GRID);
}

fn tree_fetch(uv: vec2f, view: u32, slot: u32, lod: f32) -> vec4f {
  return textureSampleLevel(tree_views, view_sampler, view_uv(uv, view, view_DEPTH, lod), slot, lod);
}

/**
 * Corner `index` (0 to 3, triangle strip) of the quad around one tree.
 * `base` is camera to the foot of the trunk, `axes` turns tree axes (y up) into
 * surface axes, `pixelAngle` is the angle one pixel covers. The species must
 * have a slot.
 */
fn tree_vertex(index: u32, base: vec3f, axes: mat3x3f, scale: f32, species: u32, sunDir: vec3f,
    viewProj: mat4x4f, pixelAngle: f32) -> tree_Varyings {
  let shape = flora.species[species].shape;
  let slot = u32(shape.w);
  let radius = shape.y * scale;
  let center = base + axes[1] * (shape.x * scale);
  // Camera and sun in the tree's axes; positions in radii about the centre.
  let camera = -(center * axes) / radius;
  let reach = length(camera);
  let toEye = camera / reach;
  let sun = sunDir * axes;
  let seen = tree_blend(toEye);
  let lit = tree_blend(sun);

  let first = slot * view_COUNT;
  let extent = max(flora.extents[first + seen.views.x],
    max(flora.extents[first + seen.views.y], flora.extents[first + seen.views.z]));
  let corner = vec2f(select(-extent.z, extent.x, (index & 1u) != 0u), select(-extent.w, extent.y, index > 1u));

  let right = select(vec3f(1.0, 0.0, 0.0), normalize(vec3f(toEye.z, 0.0, -toEye.x)), length(toEye.xz) > 1e-4);
  let rise = cross(toEye, right);
  // The near side of the crown looks larger than its size on the centre plane.
  let plane = (right * corner.x + rise * corner.y) * (1.0 + 0.6 / max(reach - 0.6, 0.6));
  let ray = normalize(plane - camera);

  var uv: array<vec2f, 6>;
  var change: array<vec2f, 6>;
  var depthAt: array<f32, 6>;
  var depthStep: array<f32, 6>;
  for (var i = 0; i < 6; i++) {
    var view = 0u;
    if (i < 3) { view = seen.views[i]; } else { view = lit.views[i - 3]; }
    let p = tree_project(view, plane);
    let v = tree_project(view, ray);
    uv[i] = p.xy * 0.5 + 0.5;
    change[i] = v.xy * 0.5;
    depthAt[i] = p.z;
    depthStep[i] = v.z;
  }

  var out: tree_Varyings;
  let offset = center + axes * plane * radius;
  out.position = viewProj * vec4f(offset, 1.0);
  out.uvA = vec4f(uv[0], uv[1]);
  out.uvB = vec4f(uv[2], uv[3]);
  out.uvC = vec4f(uv[4], uv[5]);
  out.stepA = vec4f(change[0], change[1]);
  out.stepB = vec4f(change[2], change[3]);
  out.stepC = vec4f(change[4], change[5]);
  out.viewAt = vec4f(depthAt[0], depthAt[1], depthAt[2], seen.weights.x);
  out.viewStep = vec4f(depthStep[0], depthStep[1], depthStep[2], seen.weights.y);
  out.lightAt = vec4f(depthAt[3], depthAt[4], depthAt[5], lit.weights.x);
  out.lightStep = vec4f(depthStep[3], depthStep[4], depthStep[5], lit.weights.y);
  out.offset = vec4f(offset, plane.y);
  out.ray = vec4f(axes * ray * radius, ray.y);
  // view_DEPTH texels span the diameter.
  let lod = max(log2(reach * pixelAngle * 0.5 * view_DEPTH), 0.0);
  // The dither shift must not move with the camera, so it comes from the tree's size.
  out.info = vec4f(lod, fract(scale * 437.585), radius, f32(species));
  let pack = vec3u(1u, 64u, 4096u);
  out.layers = vec4u(dot(seen.views, pack) | (slot << 18u), dot(lit.views, pack), 0u, 0u);
  return out;
}

fn tree_views_of(packed: u32) -> vec3u {
  return vec3u(packed, packed >> 6u, packed >> 12u) & vec3u(63u);
}

// Where the ray meets the tree, in radii from the centre plane, from the three
// views' nearest depths at `t`; y: opacity, z: skylight times opacity.
fn tree_march(v: tree_Varyings, weights: vec3f, t: f32) -> vec3f {
  let lod = v.info.x;
  let views = tree_views_of(v.layers.x);
  let slot = v.layers.x >> 18u;
  let s0 = tree_fetch(v.uvA.xy + t * v.stepA.xy, views.x, slot, lod);
  let s1 = tree_fetch(v.uvA.zw + t * v.stepA.zw, views.y, slot, lod);
  let s2 = tree_fetch(v.uvB.xy + t * v.stepB.xy, views.z, slot, lod);
  let alpha = vec3f(s0.a, s1.a, s2.a) * weights;
  let opacity = alpha.x + alpha.y + alpha.z;
  // Stored depth d is -1 + 2 d radii; solve for the point of the ray at that depth.
  let along = (2.0 * vec3f(s0.r, s1.r, s2.r) - vec3f(s0.a, s1.a, s2.a) * (1.0 + v.viewAt.xyz)) / v.viewStep.xyz;
  let hit = dot(along, weights) / max(opacity, 1e-4);
  return vec3f(clamp(hit, -1.0, 1.0), opacity, dot(vec3f(s0.b, s1.b, s2.b), weights));
}

fn tree_fragment(v: tree_Varyings) -> tree_Hit {
  let weights = vec3f(v.viewAt.w, v.viewStep.w, 1.0 - v.viewAt.w - v.viewStep.w);
  var march = tree_march(v, weights, 0.0);
  // How small the tree is on screen, whatever the views' size: 0 at 128 pixels across.
  let small = v.info.x - log2(view_DEPTH / 128.0);
  // Trees a few pixels tall show no difference after the first step.
  if (small < 1.5) { march = tree_march(v, weights, march.x); }
  let t = march.x;

  let lod = v.info.x;
  let lights = tree_views_of(v.layers.y);
  let slot = v.layers.x >> 18u;
  // Depth of the point minus the depth where the sun's ray enters.
  let l0 = tree_fetch(v.uvB.zw + t * v.stepB.zw, lights.x, slot, lod);
  let l1 = tree_fetch(v.uvC.xy + t * v.stepC.xy, lights.y, slot, lod);
  let l2 = tree_fetch(v.uvC.zw + t * v.stepC.zw, lights.z, slot, lod);
  let lightWeights = vec3f(v.lightAt.w, v.lightStep.w, 1.0 - v.lightAt.w - v.lightStep.w);
  let alpha = vec3f(l0.a, l1.a, l2.a);
  let through = alpha * (v.lightAt.xyz + t * v.lightStep.xyz + 1.0) - 2.0 * vec3f(l0.r, l1.r, l2.r);
  let path = max(dot(through, lightWeights) / max(dot(alpha, lightWeights), 1e-4), 0.0);

  let shape = flora.species[u32(v.info.w)].shape;
  let scale = v.info.z / shape.y;
  let height = shape.x * scale + (v.offset.w + t * v.ray.w) * v.info.z;
  // Half covered texels are mostly where the three views disagree; up close,
  // push them towards solid or empty. Far away they are true coverage.
  let opacity = clamp((march.y - 0.5) * mix(1.8, 1.0, clamp(small * 0.5, 0.0, 1.0)) + 0.5, 0.0, 1.0);
  return tree_Hit(opacity, v.offset.xyz + t * v.ray.xyz, march.z / max(march.y, 1e-4), path * v.info.z,
    max(shape.z * scale - height, 0.0), t);
}

/** Whether this pixel of the tree is drawn: opacity dithered to one sample. */
fn tree_covers(v: tree_Varyings, alpha: f32) -> bool {
  let noise = fract(52.9829189 * fract(dot(floor(v.position.xy), vec2f(0.06711056, 0.00583715))));
  return alpha > fract(noise + v.info.y) * 0.96 + 0.02;
}

/** Metres of foliage between a point of the tree (in radii about its centre) and the sun. */
fn tree_path(slot: u32, p: vec3f, sun: vec3f, radius: f32) -> f32 {
  let lit = tree_blend(sun);
  var through = 0.0;
  var cover = 0.0;
  // Soft: the level that spans a crown with 64 texels.
  let lod = log2(view_DEPTH / 64.0);
  for (var i = 0; i < 3; i++) {
    let q = tree_project(lit.views[i], p);
    let s = tree_fetch(q.xy * 0.5 + 0.5, lit.views[i], slot, lod);
    through += (s.a * (q.z + 1.0) - 2.0 * s.r) * lit.weights[i];
    cover += s.a * lit.weights[i];
  }
  return max(through / max(cover, 1e-4), 0.0) * radius;
}

/**
 * The sun a crown reflects towards the eye, per unit of its irradiance:
 * `v` towards the eye. Backlit leaves pass light on, warmer than they reflect it.
 */
fn tree_phase(v: vec3f, sunDir: vec3f) -> vec3f {
  let cosine = clamp(dot(v, sunDir), -1.0, 1.0);
  let hotspot = 1.0 - tree_HOTSPOT.x * (1.0 - exp(-tree_HOTSPOT.y * acos(cosine)));
  let behind = max(-cosine, 0.0);
  return 2.0 * hotspot + vec3f(2.2, 2.0, 0.7) * (behind * behind * behind * behind);
}

/**
 * Outgoing radiance. `direct` is the sun's irradiance times tree_phase, `dome`
 * the skylight on level ground, `density` the trees per square metre around.
 */
fn tree_shade(albedo: vec3f, direct: vec3f, dome: vec3f, path: f32, sky: f32, below: f32, density: f32) -> vec3f {
  let depth = clamp(path, 0.0, 20.0);
  // Single scattering, plus what bounces on from leaf to leaf.
  let through = 0.7 * exp(-tree_EXTINCTION * depth) + 0.3 * exp(-0.1 * depth);
  // Neighbours hide the sky from low down in the canopy; light off leaves and ground remains.
  let open = 0.65 + 0.35 * sky / (1.0 + below * below * density * 0.25);
  return albedo * 0.31830989 * (direct * through + dome * open);
}
