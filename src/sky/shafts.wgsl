// Light shafts: the sunlight that mountains and clouds keep from the air in
// front of a pixel, to be taken off the sky and the haze, whose tables know no
// shadows (Hillaire 2020, section 7). Half resolution, after atmosphere.wgsl.

@group(2) @binding(9) var sky_reliefMap: texture_2d_array<f32>;
@group(2) @binding(10) var<uniform> sky_relief: relief_Params;
@group(2) @binding(11) var sky_cloudMap: texture_2d<f32>;
@group(2) @binding(12) var<uniform> sky_cloud: cloud_Shadow;
@group(2) @binding(13) var sky_shaftsRaw: texture_2d<f32>;

// Kilometres above which nothing casts a shadow, and to which they are followed.
const sky_SHADOWED = 10.0;
const sky_SHAFT_REACH = 300.0;
const sky_SHAFT_STEPS = 32;
// Kilometres up to which most shade lies, under the tops of the usual clouds,
// and the steps of a ray that go below that when it also runs above it.
const sky_CLOUD_TOPS = 3.0;
const sky_LOW_STEPS = 24;
// Every 4 x 4 block of texels takes sixteen different places within a step.
const sky_BAYER = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);

// Share of the sun's light missing at camera + offset (metres), `h` km up.
fn sky_shaded(offset: vec3f, h: f32) -> f32 {
  let land = relief_air(sky_reliefMap, sky_sampler, sky_relief, frame.camUp * frame.camRadius + offset, h * 1000.0 + body_AIR_FLOOR);
  if (land <= 0.0) { return 1.0; }
  let cloud = cloud_shadow(sky_cloudMap, sky_sampler, sky_cloud, offset, h * 1000.0);
  return 1.0 - land * cloud;
}

// rgb: the light missing, a: distance of the surface in km as in sky_aerialHalf.
@fragment
fn sky_shafts(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(sky_depth));
  let at = vec2u(pos.xy);
  let uv = (floor(pos.xy) * 2.0 + 0.5) / size;
  let depth = textureLoad(sky_depth, vec2u(min(uv * size, size - 1.0)), 0);
  let dir = normalize(sky_unproject(uv, 1.0));
  var surface = sky_FAR;
  if (depth > 0.0) { surface = min(length(sky_unproject(uv, depth)) * 0.001, sky_FAR); }
  let none = vec4f(0.0, 0.0, 0.0, surface);

  let h = max(frame.camAltitude * 0.001, 0.0005);
  let mu = dot(frame.camUp, dir);
  let ray = sky_ray(h, mu, length(cross(frame.camUp, dir)));
  let shell = sky_RG + sky_SHADOWED;
  if (!ray.hit || ray.perp >= shell) { return none; }
  // The cloud on this pixel: its distance and the share of the light from behind
  // it that gets through.
  var cloud = sky_FAR;
  var through = 1.0;
  if (sky_CLOUDS) {
    let distance = textureLoad(sky_cloudDistance, at, 0).r * 0.001;
    if (distance > 0.0) {
      cloud = distance;
      through = textureLoad(sky_cloudColor, at, 0).a;
    }
  }
  // Nothing is seen behind an opaque cloud, so no steps go there.
  var stop = surface;
  if (through < 0.01) { stop = min(stop, cloud); }
  let camera = ray.r * mu;
  let half = sqrt((shell - ray.perp) * (shell + ray.perp));
  let start = max(ray.s0, -half);
  var end = min(min(stop + camera, half), start + sky_SHAFT_REACH);
  if (depth <= 0.0) { end = min(end, ray.s1); }
  if (end <= start) { return none; }

  let muS = dot(frame.camUp, sky_u.sunDir);
  let nu = dot(dir, sky_u.sunDir);
  let phaseR = sky_phaseRayleigh(nu);
  let phaseM = sky_phaseMie(nu);
  var T = vec3f(1.0);
  if (start > ray.s0) {
    let dt = (start - ray.s0) / 6.0;
    for (var i = 0; i < 6; i++) {
      let s = ray.s0 + (f32(i) + 0.5) * dt;
      T *= exp(-sky_medium(sqrt(ray.perp * ray.perp + s * s) - sky_RG).extinction * dt);
    }
  }
  let place = (sky_BAYER[(at.y & 3u) * 4u + (at.x & 3u)] + 0.5) / 16.0;
  // The ray is below the cloud tops in one stretch at most, with up to one
  // stretch above them before it and one after.
  let tops = sky_RG + sky_CLOUD_TOPS;
  let low = sqrt(max((tops - ray.perp) * (tops + ray.perp), 0.0));
  let edges = array<f32, 4>(start, clamp(-low, start, end), clamp(low, start, end), end);
  let before = edges[1] - start;
  let after = end - edges[2];
  var lowSteps = 0;
  if (edges[2] > edges[1]) { lowSteps = select(sky_SHAFT_STEPS, sky_LOW_STEPS, before + after > 0.0); }
  let highSteps = sky_SHAFT_STEPS - lowSteps;
  let beforeSteps = clamp(i32(round(f32(highSteps) * before / max(before + after, 1e-6))),
    select(0, 1, before > 0.0), highSteps - select(0, 1, after > 0.0));
  let steps = array<i32, 3>(beforeSteps, lowSteps, highSteps - beforeSteps);
  var missing = vec3f(0.0);
  for (var part = 0; part < 3; part++) {
    var prev = edges[part];
    for (var i = 1; i <= steps[part]; i++) {
      let x = f32(i) / f32(steps[part]);
      let next = edges[part] + (edges[part + 1] - edges[part]) * x * x;
      let dt = next - prev;
      let s = prev + place * dt;
      prev = next;
      let rp = sqrt(ray.perp * ray.perp + s * s);
      let t = s - camera;
      let altitude = rp - sky_RG;
      let m = sky_medium(altitude);
      let ext = max(m.extinction, vec3f(1e-9));
      let step = exp(-ext * dt);
      let shaded = sky_shaded(dir * (t * 1000.0), max(altitude, 0.0));
      if (shaded > 0.0) {
        let muP = clamp((ray.r * muS + t * nu) / rp, -1.0, 1.0);
        let seen = select(1.0, through, t > cloud);
        missing += T * (1.0 - step) / ext * (shaded * seen) * sky_SUN_E * sky_u.airLight * sky_skylit(vec3f(0.0)) * sky_sunTransmittance(altitude, muP)
          * (m.rayleigh * phaseR + m.mie * phaseM);
      }
      T *= step;
    }
  }
  return vec4f(missing, surface);
}

// Averages the sixteen places, keeping surfaces at other distances apart.
@fragment
fn sky_shaftsBlur(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let at = vec2i(pos.xy);
  let last = vec2i(textureDimensions(sky_shaftsRaw)) - 1;
  let own = textureLoad(sky_shaftsRaw, at, 0);
  var sum = vec3f(0.0);
  var total = 0.0;
  for (var y = -2; y < 2; y++) {
    for (var x = -2; x < 2; x++) {
      let tap = textureLoad(sky_shaftsRaw, clamp(at + vec2i(x, y), vec2i(0), last), 0);
      let w = saturate(1.0 - 3.0 * abs(tap.a - own.a) / own.a) + 0.001;
      sum += tap.rgb * w;
      total += w;
    }
  }
  return vec4f(sum / total, own.a);
}
