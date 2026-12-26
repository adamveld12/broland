@group(1) @binding(2) var marchColor: texture_2d<f32>;
@group(1) @binding(3) var marchAux: texture_2d<f32>;
@group(1) @binding(4) var prevColor: texture_2d<f32>;
@group(1) @binding(5) var prevDistance: texture_2d<f32>;
// Scene distance, and how many samples the pixel has gathered.
@group(1) @binding(6) var prevAux: texture_2d<f32>;
@group(1) @binding(7) var linearClamp: sampler;

struct Resolved {
  @location(0) color: vec4f,
  @location(1) distance: f32,
  @location(2) aux: vec2f,
}

// Previous pixel position of a point given relative to the previous camera; w <= 0 behind it.
fn previousPixel(p: vec3f) -> vec3f {
  let w = dot(p, pass_u.prevZ);
  let ndc = vec2f(dot(p, pass_u.prevX), dot(p, pass_u.prevY)) / max(w, 1e-6);
  return vec3f(vec2f(0.5 + 0.5 * ndc.x, 0.5 - 0.5 * ndc.y) * 0.5 * frame.viewport, w);
}

// Catmull-Rom in five bilinear fetches: repeated bilinear resampling would
// blur the history away while the camera turns.
fn historyAt(at: vec2f) -> vec4f {
  let centre = floor(at - 0.5) + 0.5;
  let f = at - centre;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let p0 = (centre - 1.0) / pass_u.size;
  let p3 = (centre + 2.0) / pass_u.size;
  let p12 = (centre + w2 / w12) / pass_u.size;
  let taps = array<vec3f, 5>(
    vec3f(p12.x, p0.y, w12.x * w0.y), vec3f(p0.x, p12.y, w0.x * w12.y), vec3f(p12, w12.x * w12.y),
    vec3f(p3.x, p12.y, w3.x * w12.y), vec3f(p12.x, p3.y, w12.x * w3.y),
  );
  var sum = vec4f(0.0);
  var total = 0.0;
  for (var i = 0; i < 5; i++) {
    sum += textureSampleLevel(prevColor, linearClamp, taps[i].xy, 0.0) * taps[i].z;
    total += taps[i].z;
  }
  return max(sum / total, vec4f(0.0));
}

@fragment
fn resolve(@builtin(position) position: vec4f) -> Resolved {
  let pixel = vec2u(position.xy);
  let offset = vec2u(pass_u.offset);
  let q = vec2i(pixel / 2u);
  let last = vec2i(textureDimensions(marchColor)) - 1;
  let fresh = all(pixel % 2u == offset);
  let limit = sceneDistance(pixel);
  let dir = viewDir(pixel);
  let s = segments(dot(dir, frame.camUp), limit);
  // Space, and everything that ends before reaching the shell or any rain.
  let rain = rainSpan(dot(dir, frame.camUp), limit);
  if (s.y <= s.x && s.w <= s.z && rain.y <= rain.x) {
    return Resolved(vec4f(0.0, 0.0, 0.0, 1.0), 0.0, vec2f(limit, 0.0));
  }

  // March texel m holds output pixel 2m + offset.
  let at = (vec2f(pixel) - vec2f(offset)) * 0.5;
  let corner = vec2i(floor(at));
  let f = at - floor(at);
  var current = vec4f(0.0);
  var total = 0.0;
  var distance = 0.0;
  var best = 0.0;
  for (var i = 0; i < 4; i++) {
    let o = vec2i(i & 1, i >> 1);
    let p = clamp(corner + o, vec2i(0), last);
    let w2 = select(1.0 - f, f, o == vec2i(1));
    let aux = textureLoad(marchAux, p, 0).rg;
    // Leave out samples that a different surface cut short.
    let match_ = select(1e-4, 1.0, abs(aux.y - limit) <= 0.2 * min(aux.y, limit));
    let w = (w2.x * w2.y + 1e-5) * match_;
    current += textureLoad(marchColor, p, 0) * w;
    total += w;
    // Cloud behind this surface is a neighbour's: its history would never fit here.
    if (aux.x > 0.0 && aux.x <= 1.2 * limit && w > best) { best = w; distance = aux.x; }
  }
  current /= total;

  var low = vec4f(FAR);
  var high = vec4f(-FAR);
  // A plus-shaped neighbourhood.
  for (var i = 0; i < 5; i++) {
    let o = vec2i((i % 2) * (i - 2), ((i + 1) % 2) * sign(i) * (i - 3));
    let c = textureLoad(marchColor, clamp(q + o, vec2i(0), last), 0);
    low = min(low, c);
    high = max(high, c);
  }
  if (fresh) {
    current = textureLoad(marchColor, q, 0);
    distance = textureLoad(marchAux, q, 0).r;
  }

  // Any 3 x 3 march texels start their steps at nine evenly spread places, so
  // their mean stands in for the history where there is little of it.
  var soft = vec4f(0.0);
  var softTotal = 0.0;
  let d2 = at - vec2f(q);
  for (var i = 0; i < 9; i++) {
    let o = vec2i(i % 3, i / 3) - 1;
    let p = clamp(q + o, vec2i(0), last);
    let other = textureLoad(marchAux, p, 0).g;
    // A quadratic spline, smooth from one output pixel to the next.
    let x = abs(vec2f(o) - d2);
    let s2 = select(0.5 * (1.5 - x) * (1.5 - x), 0.75 - x * x, x < vec2f(0.5));
    let w = s2.x * s2.y * select(1e-4, 1.0, abs(other - limit) <= 0.2 * min(other, limit));
    soft += textureLoad(marchColor, p, 0) * w;
    softTotal += w;
  }
  soft /= softTotal;

  // Where no cloud was found the history is placed where one would first be.
  var d = distance;
  if (d <= 0.0) { d = select(s.z + 5000.0, min(s.x + 5000.0, s.y), s.y > s.x); }
  let before = previousPixel(dir * d + pass_u.delta - pass_u.motion);
  // Where a cloud at rest would have been: the camera's own part of the motion.
  let rested = previousPixel(dir * d + pass_u.delta);
  var valid = pass_u.reset == 0.0 && before.z > 0.0 && all(before.xy >= vec2f(0.0)) && all(before.xy <= pass_u.size);
  var history = current;
  var oldDistance = 0.0;
  var count = 0.0;
  if (valid) {
    let p = min(vec2u(before.xy), vec2u(pass_u.size) - 1u);
    let aux = textureLoad(prevAux, p, 0).rg;
    oldDistance = textureLoad(prevDistance, p, 0).r;
    count = aux.y;
    // Uncovered by terrain that moved aside, or now hidden behind it.
    let uncovered = aux.x < 0.8 * min(limit, 3e5) - length(pass_u.delta);
    let hidden = oldDistance > 1.2 * limit;
    valid = !uncovered && !hidden;
    // A still camera lands on pixel centres, where one fetch is exact.
    if (length(before.xy - position.xy) < 0.1) {
      history = textureLoad(prevColor, pixel, 0);
    } else {
      history = historyAt(before.xy);
    }
  }
  if (!valid) {
    return Resolved(soft, distance, vec2f(limit, 1.0));
  }

  // Rotation reprojects exactly; parallax and passing time do not.
  let turned = previousPixel(dir * d);
  let moving = clamp(max(length(rested.xy - turned.xy) * 2.0, (pass_u.simDt - 0.1) / 3.0), 0.0, 1.0);
  // How far the history had to be resampled, which costs sharpness.
  let sweep = clamp(length(rested.xy - position.xy) / 4.0, 0.0, 1.0);
  let still = 1.0 - max(moving, sweep);
  let slack = (high - low) * mix(0.1, 1.0, still) + still * vec4f(vec3f(1.0), 0.5);
  history = clamp(history, low - slack, high + slack);

  // `count` is how many samples the history is worth, so that once things stop
  // changing, what was gathered meanwhile gives way as fast as it was taken.
  var color = history;
  if (fresh) {
    // At rest every sample of the jitter sequence weighs the same.
    let alpha = max(1.0 / min(count + 1.0, 64.0), max(max(0.7 * moving, 0.8 * sweep), 0.9 * pass_u.lit));
    color = mix(history, mix(current, soft, smoothstep(0.05, 0.4, alpha)), alpha);
    count = 1.0 / alpha;
    if (distance > 0.0 && oldDistance > 0.0) { distance = mix(oldDistance, distance, max(alpha, 0.1)); }
    else if (color.a < 0.999) { distance = max(distance, oldDistance); }
  } else {
    let blend = max(max(0.25 * moving * moving, 0.15 * sweep), 0.85 * pass_u.lit);
    color = mix(history, soft, blend);
    count = min(count, 1.0 / max(4.0 * blend, 1.0 / 64.0));
    if (oldDistance > 0.0 && moving < 0.9) { distance = oldDistance; }
  }
  if (color.a > 0.999) { distance = 0.0; }
  return Resolved(color, distance, vec2f(limit, count));
}
