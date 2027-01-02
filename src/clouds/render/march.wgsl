// Sunlight scattered once or twice: lobes of the phase function, then an octave
// of them with less extinction and a rounder phase (Wrenninge 2013). The higher
// orders are those of a flat layer, see `radiance`.
const OCTAVES = 2;
const OCTAVE_LIGHT = 0.55;
const OCTAVE_EXTINCTION = 0.4;
const OCTAVE_PHASE = 0.5;
const MAX_STEPS = 120;
// Optical depth of a step above which it is taken again as this many short ones,
// unless the ray has too few steps left for that.
const CLOSE_DEPTH = 1.0;
const CLOSE_STEPS = 8.0;
const CLOSE_LAST = 108;
const LIGHT_STEPS = 3;
// Above this camera altitude clouds are smooth over kilometres, so longer steps
// do, and a sample's own density stands in for the walk towards the sun.
const ORBIT_ALTITUDE = 150000.0;
// Share of the sunlight on a layer that leaves its lit face by the octaves: taken
// off the flat layer's light there, which includes it.
const OCTAVE_SHARE = 0.2;
// Column depth given to clouds seen from orbit, whose opacity already stands for
// how much light they send back; such a layer returns about 0.7 of it.
const ORBIT_DEPTH = 28.0;
// Share of a flat layer's transmitted light that a heap loses through its sides
// before it reaches the far one.
const HEAP_LEAK = 0.8;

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
    let alt = altitude + muS * t + (1.0 - muS * muS) * t * t / (2.0 * body_RADIUS);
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
  let sun = sky_SUN_E * sky_u.light * sky_eclipse(offset) * sky_sunTransmittance(km, muS);
  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(km, muS, vec2f(64.0, 16.0)), 0.0).rgb
    * sky_u.light * sky_skylit(offset);

  var lobes = 0.0;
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
      lobes += a * phase(cosSun, c) * exp(-min(depth * b, 60.0));
      a *= OCTAVE_LIGHT;
      b *= OCTAVE_EXTINCTION;
      c *= OCTAVE_PHASE;
    }
  }

  // Vertical depth is this share of the depth towards the sun.
  let steep = clamp(muS, 0.2, 1.0);
  let q = cloud_params.camQ + cloud_params.spin * offset;
  let weather = textureSampleLevel(cloud_weather, cloud_sampler, q, max(log2(footprint / cloud_WEATHER_TEXEL), 0.0));
  // Outside the local maps the column is what the sun march saw above the sample
  // and the sample's own density down to the base.
  let base = select(cloud_FLOOR, cloud_base(weather.a), footprint <= cloud_WEATHER_TEXEL);
  let own = extinction * clamp(altitude - base, 0.0, 1500.0) / steep;
  var column = cloud_column(sky_cloudMap, sky_sampler, sky_cloud, offset, altitude);
  // The maps are dropped on the way up; fade from them first.
  column.y *= 1.0 - smoothstep(30000.0, 60000.0, frame.camAltitude);
  let total = max(mix(mix(depth + own, ORBIT_DEPTH, cloud_params.orbit), column.x, column.y), depth);
  let through = cloud_share(total);

  // A flat layer sends 1 - T back and lets T through, less what crosses it
  // unscattered, which the view ray sees for itself. Where the weather leaves
  // gaps, or the air builds heaps, less gets through than in a layer.
  let heap = (1.0 - smoothstep(0.4, 0.9, weather.r)) * (1.0 - cloud_params.stable) * (1.0 - cloud_params.orbit);
  let kept = 1.0 - HEAP_LEAK * heap;
  // 1 on the face towards the light, 0 on the far side. Falls off fastest near
  // the lit face, and faster in a heap, whose sides let light out on the way.
  let below = pow(saturate((cloud_share(depth) - through) / max(1.0 - through, 1e-4)), 1.0 + 1.5 * heap);
  let sunShare = mix((through - exp(-min(total, 60.0))) * kept, 1.0 - through, below);
  // Sky and ground light come from all round: a thin cloud returns as much as it passes.
  let vertical = total * steep;
  let passed = cloud_share(vertical);
  let skyShare = mix(passed * kept, 1.0 - passed, below) + (below - 0.5) * exp(-min(vertical, 60.0));
  // The lamps of a city light the cloud over it from below, whose lit face is its base.
  var lamps = vec3f(0.0);
  if (cityGlow.on > 0.0) {
    let light = city_glow(cityMap, citySampler, cityGlow, offset, altitude, footprint);
    let above = pow(saturate((cloud_share(own * steep) - passed) / max(1.0 - passed, 1e-4)), 1.0 + 1.5 * heap);
    lamps = city_LAMPS * (light * mix(passed * kept, 1.0 - passed, above));
  }
  let ground = sky_GROUND * (sun * max(muS, 0.0) + skyE) * passed;
  let diffuse = sun * (max(muS, 0.0) * max(sunShare - OCTAVE_SHARE * below, 0.0))
    + skyE * skyShare + ground * (1.0 - skyShare);
  return sun * lobes + (diffuse + lamps + sky_u.night * 0.05) / sky_PI + flashGlow(offset, extinction);
}

// A flash is a light in its tower: it falls off with distance, and faster
// through dense cloud than through thin.
fn flashGlow(offset: vec3f, extinction: f32) -> vec3f {
  if (sky_u.flashLight.x <= 0.0) { return vec3f(0.0); }
  let x = sky_u.flashX - offset.x;
  let y = sky_u.flashY - offset.y;
  let z = sky_u.flashZ - offset.z;
  let d2 = x * x + y * y + z * z;
  return sky_FLASH * (1.6 * dot(sky_u.flashLight / (1.0 + d2 / 2.0e6), exp(-sqrt(d2) * (1.0 / 5000.0 + 0.05 * extinction))));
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
  // Up to `clear` the ray is done with; up to `closeEnd` it takes steps of `closeStep`.
  var clear = start;
  var closeEnd = -FAR;
  var closeStep = 0.0;
  let base = frame.camUp * frame.camRadius;
  loop {
    if (t >= end || (*state).steps >= MAX_STEPS || (*state).transmittance < 0.01) { break; }
    (*state).steps++;
    // A ray that finds cloud all the way takes longer steps at the end, so that
    // it leaves the cirrus before the steps run out, which would cut a ring.
    let usual = min(max(60.0, t * 0.028), cap) * (1.0 + 0.1 * max(f32((*state).steps) - 64.0, 0.0));
    let close = t < closeEnd - 0.5 * closeStep;
    let ds = select(usual, closeStep, close);
    if (t >= fineEnd) {
      let reach = min(ds * 6.0, end - t);
      let m = t + 0.5 * reach;
      let rise = m * (2.0 * frame.camRadius * mu + m);
      let altitude = frame.camAltitude + rise / (sqrt(max(frame.camRadius * frame.camRadius + rise, 0.0)) + frame.camRadius);
      if (cloud_bound(dir * m, altitude, reach) <= 0.0) {
        t += reach;
        fineEnd = t;
        clear = t;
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
    let footprint = max(s * pass_u.pixelAngle, 0.3 * usual);
    let extinction = cloud_density(offset, altitude, footprint);
    if (extinction <= 0.0) { clear = s; continue; }
    // One step into dense cloud hides all behind it, so its light would be that
    // of any depth up to a step: rings around a moving camera. Go back to where
    // it was last clear and find the face in short steps.
    if (!close && extinction * dt > CLOSE_DEPTH && (*state).steps < CLOSE_LAST) {
      closeEnd = near + dt;
      closeStep = (closeEnd - clear) / CLOSE_STEPS;
      t = clear;
      continue;
    }
    clear = near + dt;
    let through = exp(-min(extinction * dt, 60.0));
    let seen = (*state).transmittance * (1.0 - through);
    let up = normalize(base + offset);
    (*state).light += seen * radiance(offset, altitude, up, cosSun, footprint, extinction);
    (*state).weighted += seen * s;
    (*state).weight += seen;
    (*state).transmittance *= through;
  }
}

const RAIN_STEPS = 12;

// Curtains under raining cloud: the rain map along the ray below it, lit under
// the deck. Extinction is per metre; snow is several times denser than rain.
fn marchRain(state: ptr<function, State>, dir: vec3f, mu: f32, span: vec2f, jitter: f32, cosSun: f32) {
  if (span.y <= span.x || precip_params.present == 0.0) { return; }
  let muS = dot(frame.camUp, sky_u.sunDir);
  let sun = sky_SUN_E * sky_u.light * sky_eclipse(vec3f(0.0)) * sky_sunTransmittance(0.5, muS);
  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(0.5, muS, vec2f(64.0, 16.0)), 0.0).rgb
    * sky_u.light * sky_skylit(vec3f(0.0));
  let forward = 0.5 * henyey(cosSun, 0.6) + 0.5 * henyey(cosSun, 0.0);
  var near = span.x;
  for (var i = 1; i <= RAIN_STEPS; i++) {
    if ((*state).transmittance < 0.01) { break; }
    // Short steps first: what is near is seen in most detail.
    let f = f32(i) / f32(RAIN_STEPS);
    let far = span.x + (span.y - span.x) * f * (0.25 + 0.75 * f);
    let dt = far - near;
    let s = near + jitter * dt;
    near = far;
    let rise = s * (2.0 * frame.camRadius * mu + s);
    let altitude = frame.camAltitude + rise / (sqrt(max(frame.camRadius * frame.camRadius + rise, 0.0)) + frame.camRadius);
    if (altitude > RAIN_TOP) { continue; }
    let offset = dir * s;
    let q = cloud_params.camQ + cloud_params.spin * (offset - pass_u.rainSlant * max(CLOUD_BASE - altitude, 0.0));
    let weather = textureSampleLevel(cloud_weather, cloud_sampler, q, 0.0);
    // No rain from thin cloud; before the noise, which costs.
    if (weather.r <= 0.72) { continue; }
    let ground = normalize(q);
    var rate = precip_reach(precip_local(ground, weather), weather, altitude);
    if (rate <= 0.05) { continue; }
    // Shafts some hundred metres wide, where the steps can show them.
    let shown = 1.0 - smoothstep(400.0, 1500.0, dt);
    if (shown > 0.0) { rate *= mix(1.0, 2.0 * precip_noise(ground * (body_RADIUS / 600.0)), shown); }
    let through = exp(-min(0.0001 * pow(rate, 0.6) * mix(1.0, 4.0, pass_u.rainSnow) * dt, 60.0));
    let seen = (*state).transmittance * (1.0 - through);
    let cloud = cloud_light(sky_cloudMap, sky_sampler, sky_cloud, offset, altitude);
    let deck = sqrt(sqrt(pow(cloud.y, 4.0) + pow(sky_DECK, 4.0)));
    let diffuse = skyE * deck + sun * (max(muS, 0.0) * (deck - cloud.x));
    let light = sun * cloud.x * forward + (diffuse * mix(0.7, 1.1, pass_u.rainSnow) + sky_u.night * 0.05) / sky_PI;
    (*state).light += seen * light;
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
  // Rain is in front of the clouds from below them, and behind from above.
  let rain = rainSpan(mu, limit);
  let below = frame.camAltitude < RAIN_TOP;
  if (below) { marchRain(&state, dir, mu, rain, jitter, cosSun); }
  // One call site for both segments: Metal inlines each one, and a second copy
  // of the march slows all of the shader, also where that copy never runs.
  for (var k = 0; k < 2; k++) {
    let g = select(s.xy, s.zw, k == 1);
    if (g.y > g.x) { marchSegment(&state, dir, mu, g.x, g.y, jitter, cosSun); }
  }
  if (!below) { marchRain(&state, dir, mu, rain, jitter, cosSun); }
  // The early exit leaves a remainder that would show the sun's disc through.
  let transmittance = clamp((state.transmittance - 0.01) / 0.99, 0.0, 1.0);
  var distance = 0.0;
  if (state.weight > 1e-5) { distance = state.weighted / state.weight; }
  return Marched(vec4f(state.light, transmittance), vec2f(distance, limit));
}
