// Single scattering lobes, then octaves of the same light with less extinction
// and a rounder phase standing in for multiple scattering (Wrenninge 2013).
const OCTAVES = 4;
const OCTAVE_LIGHT = 0.55;
const OCTAVE_EXTINCTION = 0.4;
const OCTAVE_PHASE = 0.5;
const MAX_STEPS = 96;
const LIGHT_STEPS = 3;
// Above this camera altitude clouds are smooth over kilometres, so longer steps
// do, and a sample's own density stands in for the walk towards the sun.
const ORBIT_ALTITUDE = 150000.0;

struct Marched {
  @location(0) color: vec4f,
  // Mean distance of the cloud light (0 where there is none), and scene distance.
  @location(1) aux: vec2f,
}

struct State {
  light: vec3f,
  transmittance: f32,
  weighted: f32,
  weight: f32,
  steps: i32,
}

fn henyey(c: f32, g: f32) -> f32 {
  let d = max(1.0 + g * g - 2.0 * g * c, 1e-4);
  return (1.0 - g * g) / (4.0 * sky_PI * d * sqrt(d));
}

// The narrow third lobe is the silver lining around a cloud in front of the sun.
fn phase(c: f32, spread: f32) -> f32 {
  return 0.5 * henyey(c, 0.8 * spread) + 0.45 * henyey(c, -0.25 * spread) + 0.05 * henyey(c, 0.95 * spread);
}

// Optical depth towards the sun. Every sample walks the same distance: a walk
// that changes length along the view ray draws a ring where it changes.
fn sunDepth(offset: vec3f, altitude: f32, up: vec3f, footprint: f32) -> f32 {
  var depth = 0.0;
  var start = 0.0;
  // Large samples cannot see short shadows; they walk further instead.
  var len = clamp(0.5 * footprint, 90.0, 180.0);
  let muS = dot(up, sky_u.sunDir);
  for (var i = 0; i < LIGHT_STEPS; i++) {
    let t = start + 0.5 * len;
    let alt = altitude + muS * t + (1.0 - muS * muS) * t * t / (2.0 * R);
    if (alt > CLOUD_TOP) { break; }
    if (alt > CLOUD_BASE) {
      depth += cloud_density(offset + sky_u.sunDir * t, alt, max(footprint, 0.5 * len)) * len;
    }
    start += len;
    len *= 3.0;
  }
  return depth;
}

fn radiance(offset: vec3f, altitude: f32, up: vec3f, cosSun: f32, footprint: f32, extinction: f32) -> vec3f {
  let muS = dot(up, sky_u.sunDir);
  let km = max(altitude, 0.0) * 0.001;
  let sun = sky_SUN_E * sky_sunTransmittance(km, muS);
  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(km, muS, vec2f(64.0, 16.0)), 0.0).rgb;

  var direct = 0.0;
  var depth = 0.0;
  if (max(sun.r, sun.g) > 1e-3) {
    if (frame.camAltitude > ORBIT_ALTITUDE) {
      depth = extinction * 600.0;
    } else {
      depth = sunDepth(offset, altitude, up, footprint);
    }
    var a = 1.0;
    var b = 1.0;
    var c = 1.0;
    for (var i = 0; i < OCTAVES; i++) {
      direct += a * phase(cosSun, c) * exp(-min(depth * b, 60.0));
      a *= OCTAVE_LIGHT;
      b *= OCTAVE_EXTINCTION;
      c *= OCTAVE_PHASE;
    }
  }
  let height = clamp((altitude - CLOUD_BASE) / 3000.0, 0.0, 1.0);
  // Cloud towards the sun also hides much of the sky: creases are darker.
  let dome = skyE * (0.35 + 0.65 * height) * (0.4 + 0.6 * exp(-min(0.4 * depth, 60.0)));
  let bounce = sky_GROUND * (sun * max(muS, 0.0) + skyE) * (0.5 * (1.0 - height));
  return 1.15 * sun * direct + (dome + bounce + sky_u.night * 0.05) / sky_PI;
}

fn marchSegment(state: ptr<function, State>, dir: vec3f, mu: f32, start: f32, end: f32, jitter: f32, cosSun: f32) {
  let span = end - start;
  // Bounds the step so that a crossing seen from orbit puts several samples in
  // a cloud: with one or none, the jitter decides the pixel.
  let cap = max(select(400.0, 1900.0, frame.camAltitude > ORBIT_ALTITUDE), span / 64.0);
  // The jitter moves the step boundaries, not just the sample inside a step:
  // with fixed boundaries the depth at which a cloud is first hit depends on
  // where its face falls between them, which draws rings under a flat base.
  var t = start - (1.0 - jitter) * min(max(60.0, start * 0.028), cap);
  // Fine steps run up to here; past it the next stretch is tested for emptiness.
  var fineEnd = start;
  let base = frame.camUp * frame.camRadius;
  loop {
    if (t >= end || (*state).steps >= MAX_STEPS || (*state).transmittance < 0.01) { break; }
    (*state).steps++;
    // A ray that finds cloud all the way takes longer steps at the end, so that
    // it leaves the cirrus before the steps run out, which would cut a ring.
    let ds = min(max(60.0, t * 0.028), cap) * (1.0 + 0.1 * max(f32((*state).steps) - 64.0, 0.0));
    if (t >= fineEnd) {
      let reach = min(ds * 6.0, end - t);
      let m = t + 0.5 * reach;
      let rise = m * (2.0 * frame.camRadius * mu + m);
      let altitude = frame.camAltitude + rise / (sqrt(max(frame.camRadius * frame.camRadius + rise, 0.0)) + frame.camRadius);
      if (cloud_bound(dir * m, altitude, reach) <= 0.0) {
        t += reach;
        fineEnd = t;
        continue;
      }
      fineEnd = t + reach;
    }
    let near = max(t, start);
    t += ds;
    let dt = min(t, end) - near;
    if (dt <= 0.0) { continue; }
    let s = near + 0.5 * dt;
    let rise = s * (2.0 * frame.camRadius * mu + s);
    let altitude = frame.camAltitude + rise / (sqrt(max(frame.camRadius * frame.camRadius + rise, 0.0)) + frame.camRadius);
    let offset = dir * s;
    let footprint = max(s * pass_u.pixelAngle, 0.3 * ds);
    let extinction = cloud_density(offset, altitude, footprint);
    if (extinction <= 0.0) { continue; }
    let through = exp(-min(extinction * dt, 60.0));
    let seen = (*state).transmittance * (1.0 - through);
    let up = normalize(base + offset);
    (*state).light += seen * radiance(offset, altitude, up, cosSun, footprint, extinction);
    (*state).weighted += seen * s;
    (*state).weight += seen;
    (*state).transmittance *= through;
  }
}

// Takes consecutive march texels: at a stride of two it degenerates into a ramp.
fn interleavedNoise(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

@fragment
fn march(@builtin(position) position: vec4f) -> Marched {
  let pixel = min(vec2u(position.xy) * 2u + vec2u(pass_u.offset), vec2u(pass_u.size) - 1u);
  let dir = viewDir(pixel);
  let mu = dot(dir, frame.camUp);
  let limit = sceneDistance(pixel);
  let s = segments(mu, limit);
  // Each visit to a pixel takes the next point of a low-discrepancy sequence,
  // and the four pixels of a block start a quarter apart.
  let phase4 = 0.25 * f32((pixel.x & 1u) * 2u + (pixel.y & 1u));
  let jitter = fract(interleavedNoise(position.xy) + phase4 + pass_u.visit * 0.61803399);
  let cosSun = dot(dir, sky_u.sunDir);
  var state = State(vec3f(0.0), 1.0, 0.0, 0.0, 0);
  if (s.y > s.x) { marchSegment(&state, dir, mu, s.x, s.y, jitter, cosSun); }
  if (s.w > s.z) { marchSegment(&state, dir, mu, s.z, s.w, jitter, cosSun); }
  // The early exit leaves a remainder that would show the sun's disc through.
  let transmittance = clamp((state.transmittance - 0.01) / 0.99, 0.0, 1.0);
  var distance = 0.0;
  if (state.weight > 1e-5) { distance = state.weighted / state.weight; }
  return Marched(vec4f(state.light, transmittance), vec2f(distance, limit));
}
