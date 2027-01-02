// The other bodies as lit balls in the sky. Part of the atmosphere module, so
// that a ball lies behind the ground, the clouds and the air's glow exactly as
// the sun does. Each is a square around it on screen; drawn farthest first.

struct balls_Ball {
  centre: vec4f, // xyz: from the camera, unit; w: radius over distance
  sun: vec4f,    // xyz: from the ball to the sun; w: distance to its centre, m
  turn: vec4f,   // quaternion from our axes to its own
  look: vec4f,   // x: 0 with clouds, 1 without air, 2 with bare land under its air, 3 a small moon that is no ball; y: light from the planet on its night side, share of sunlight; z: radius, m; w: air's rim, or how far a small moon rises above its radius, share of that
  shadow: vec4f, // xyz: from its centre to the body whose shadow can fall on it, m; w: how wide that is cast, m
  light: vec4f,  // rgb: how an eye adapted to it sees the middle of that shadow; w: the sun's angular radius there
  air: vec4f,    // rgb: colour of the air at its rim; w: 0, or how far the world drawn has faded into this, its ball
  axes: vec3f,   // half the lengths of a small moon, radii
  sunlight: f32, // how bright the sun is there, against 1 AU from it
}

@group(3) @binding(0) var<uniform> balls_ball: balls_Ball;
// Without air: r = reflectance, g = height above the smooth shape in metres. Bare land and small moons: rgb = reflectance, a = height. With clouds: sqrt of the ground's colour, a = cloud.
@group(3) @binding(1) var balls_map: texture_cube<f32>;
@group(3) @binding(2) var balls_sampler: sampler;

// Heights are steepened in the shading, or craters barely show from afar.
const balls_RELIEF = 1.8;

@vertex
fn balls_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let s = balls_ball.centre.w;
  if (s > 0.8) { return vec4f(corner, 0.0, 1.0); }
  let c = balls_ball.centre.xyz;
  let u = normalize(cross(c, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(c.z) > 0.9)));
  let v = cross(c, u);
  let pixel = 2.0 / (length(vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y)) * frame.viewport.y);
  let reach = s / sqrt(1.0 - s * s) * (1.0 + 4.0 * balls_ball.look.w) + 4.0 * pixel;
  let p = frame.viewProj * vec4f(c + (u * corner.x + v * corner.y) * reach, 1.0);
  return vec4f(p.xy, 0.0, p.w);
}

// What reaches `point`, from the ball's centre in our axes, past the body
// that can shade it. In the shadow the eye has adapted: far brighter than the land
// is lit, and darker towards the shadow's middle.
fn balls_sunlight(point: vec3f) -> vec3f {
  let to = balls_ball.shadow.xyz - point;
  let share = eclipse_share(balls_ball.sun.xyz, balls_ball.light.w, to, balls_ball.shadow.w);
  if (share <= 0.0) { return vec3f(1.0); }
  let distance = length(to);
  let apart = length(cross(balls_ball.sun.xyz, to / distance));
  let depth = saturate(apart / max(asin(min(balls_ball.shadow.w / distance, 1.0)) - balls_ball.light.w, 1e-6));
  let copper = balls_ball.light.rgb * mix(0.35, 1.5, depth * depth);
  return vec3f((1.0 - share) * (1.0 - share)) + copper * smoothstep(0.85, 1.0, share);
}

fn balls_turned(v: vec3f) -> vec3f {
  let q = balls_ball.turn;
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

// The maria are cooler in tint than the highlands.
fn balls_tint(albedo: f32) -> vec3f {
  return mix(vec3f(0.975, 0.998, 1.045), vec3f(1.035, 0.995, 0.945), smoothstep(0.075, 0.12, albedo));
}

fn balls_height(n: vec3f, level: f32) -> f32 {
  let here = textureSampleLevel(balls_map, balls_sampler, n, level);
  return select(here.g, here.a, balls_ball.look.x > 1.5);
}

// Radiance of the surface where the normal is `n` in its own axes, seen at
// cosine `mu`, with `footprint` radians of the sphere to a pixel.
fn balls_surface(n: vec3f, mu: f32, footprint: f32) -> vec3f {
  let sun = balls_turned(balls_ball.sun.xyz);
  let texel = 1.5708 / f32(textureDimensions(balls_map).x);
  let level = max(log2(footprint / texel), 0.0);
  let here = textureSampleLevel(balls_map, balls_sampler, n, level);
  if (balls_ball.look.x > 0.5) {
    let a = normalize(cross(n, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(n.z) > 0.9)));
    let b = cross(n, a);
    let e = max(texel, footprint);
    let slope = vec2f(
      balls_height(n + a * e, level) - balls_height(n - a * e, level),
      balls_height(n + b * e, level) - balls_height(n - b * e, level),
    ) * (balls_RELIEF / (2.0 * e * balls_ball.look.z));
    let normal = normalize(n - a * slope.x - b * slope.y);
    if (balls_ball.look.x > 1.5) {
      let light = max(dot(normal, sun), 0.0) * smoothstep(-0.04, 0.05, dot(n, sun));
      let rim = 1.0 - max(mu, 0.0);
      return mix(here.rgb, balls_ball.air.rgb, 0.06 + 0.5 * rim * rim * rim) * sky_SUN_E / sky_PI * light;
    }
    // Lommel-Seeliger: the full disc is as bright at its edge as in its middle.
    let mu0 = max(dot(normal, sun), 0.0);
    let lit = 2.0 * mu0 / (mu0 + max(mu, 0.05)) * smoothstep(-0.04, 0.05, dot(n, sun));
    return here.r * balls_tint(here.r) * sky_SUN_E / sky_PI * (lit + balls_ball.look.y);
  }
  let ground = here.rgb * here.rgb;
  let color = mix(ground, vec3f(0.72), here.a);
  let light = max(dot(n, sun) + 0.05, 0.0) / 1.05;
  let rim = 1.0 - max(mu, 0.0);
  return mix(color, balls_ball.air.rgb * 0.55, 0.08 + 0.7 * rim * rim * rim) * sky_SUN_E / sky_PI * light;
}

// Radii from a small moon's centre to its ground in the direction `n`, its own axes.
fn balls_ground(n: vec3f, level: f32) -> vec3f {
  return n * (1.0 / length(n / balls_ball.axes) + textureSampleLevel(balls_map, balls_sampler, n, level).a / balls_ball.look.z);
}

// How far a point in its own axes lies above that ground, radii.
fn balls_above(p: vec3f, level: f32) -> f32 {
  return length(p) - length(balls_ground(normalize(p), level));
}

// A small moon, followed along the ray to its true outline. rgb: radiance; a: share of the pixel.
fn balls_rock(dir: vec3f, pixel: f32) -> vec4f {
  let far = 1.0 / balls_ball.centre.w;
  // From its centre to the nearest point of the ray, radii.
  let middle = (dir * dot(dir, balls_ball.centre.xyz) - balls_ball.centre.xyz) * far;
  let span = 1.0 + balls_ball.look.w;
  let reach = span * span - dot(middle, middle);
  if (reach <= 0.0) { return vec4f(0.0); }
  let wide = pixel * far;
  let texel = 1.5708 / f32(textureDimensions(balls_map).x);
  let level = max(log2(wide / texel), 0.0);
  let origin = balls_turned(middle);
  let way = balls_turned(dir);
  var t = -sqrt(reach);
  var nearest = 1e9;
  var at = t;
  for (var i = 0; i < 48 && t * t <= reach * 1.0001; i++) {
    let above = balls_above(origin + way * t, level);
    if (above < nearest) {
      nearest = above;
      at = t;
    }
    if (above < 0.3 * wide) { break; }
    t += max(0.6 * above, 0.3 * wide);
  }
  let cover = saturate(1.3 - nearest / wide);
  if (cover <= 0.0) { return vec4f(0.0); }

  let point = origin + way * at;
  let n = normalize(point);
  let a = normalize(cross(n, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(n.z) > 0.9)));
  let b = cross(n, a);
  let e = max(texel, wide);
  let normal = normalize(cross(
    balls_ground(normalize(n + a * e), level) - balls_ground(normalize(n - a * e), level),
    balls_ground(normalize(n + b * e), level) - balls_ground(normalize(n - b * e), level),
  ));
  let sun = balls_turned(balls_ball.sun.xyz);
  // The shadows it casts on itself.
  var open = 1.0;
  var d = 0.02;
  for (var i = 0; i < 16; i++) {
    open = min(open, saturate(0.5 + balls_above(point + normal * e + sun * d, level) / (0.04 * d)));
    d *= 1.4;
  }
  let mu0 = max(dot(normal, sun), 0.0);
  let lit = 2.0 * mu0 / (mu0 + max(-dot(normal, way), 0.05)) * open;
  let colour = textureSampleLevel(balls_map, balls_sampler, n, level).rgb;
  let sunlight = balls_sunlight((middle + dir * at) * balls_ball.look.z);
  return vec4f(colour * sky_SUN_E / sky_PI * (lit + balls_ball.look.y) * sunlight * cover, cover);
}

// The whole disc as one point: its mean radiance at this phase.
fn balls_mean(phase: f32) -> vec3f {
  let a = clamp(phase, 0.001, sky_PI - 0.001);
  let small = balls_ball.look.x > 2.5;
  if (small || balls_ball.look.x == 1.0) {
    let law = 1.0 - sin(a * 0.5) * tan(a * 0.5) * log(1.0 / tan(a * 0.25));
    var albedo = vec3f(0.125);
    if (small) { albedo = textureSampleLevel(balls_map, balls_sampler, balls_turned(-balls_ball.centre.xyz), 16.0).rgb; }
    return albedo * sky_SUN_E / sky_PI * (law + balls_ball.look.y);
  }
  let law = (sin(a) + (sky_PI - a) * cos(a)) / sky_PI;
  var colour = vec3f(0.19, 0.24, 0.33);
  if (balls_ball.look.x > 1.5) { colour = textureSampleLevel(balls_map, balls_sampler, balls_turned(-balls_ball.centre.xyz), 16.0).rgb; }
  return colour * sky_SUN_E / sky_PI * (2.0 / 3.0) * law;
}

// rgb: what the ball adds to a pixel, a: share of what lies behind that it hides.
fn balls_look(dir: vec3f, pixel: f32) -> vec4f {
  let c = balls_ball.centre.xyz;
  let s = balls_ball.centre.w;
  let along = dot(dir, c);
  if (along <= 0.0) { return vec4f(0.0); }
  let perp = dir - c * along;
  let across = length(perp);
  let angle = atan2(across, along);
  let radius = asin(min(s, 1.0));
  let size = radius / pixel;
  let off = angle / pixel;
  let small = balls_ball.look.x > 2.5;
  let halo = select(balls_ball.look.w * size, 0.0, small);
  if (off > size * select(1.0, 1.0 + balls_ball.look.w, small) + 4.0 * halo + 2.5) { return vec4f(0.0); }
  // Against its brightness by night, when the exposure is wide open.
  // A moon is shown brighter than a planet under the same sun: it is dark rock, seen mostly against black. A small one is met from near by, where it must match its ground.
  let airless = small || balls_ball.look.x == 1.0;
  let bright = balls_ball.sunlight * min(select(1.6, 3.2, airless) / max(sky_u.exposure, 0.01), select(select(1.0, 1.7, airless), 1.2, small));

  var result = vec4f(0.0);
  let whole = smoothstep(1.0, 2.5, size);
  if (whole < 1.0) {
    // Spread over its neighbours, or it would flicker between pixels. It keeps the disc's light.
    const sigma = 0.7;
    let spread = size * size / (2.0 * sigma * sigma) * exp(-off * off / (2.0 * sigma * sigma));
    let phase = acos(clamp(-dot(balls_ball.sun.xyz, c), -1.0, 1.0));
    let mean = balls_mean(phase) * balls_sunlight(vec3f(0.0));
    result = vec4f(mean * spread, min(spread, 1.0)) * (1.0 - whole);
    // Too far to be seen for its size it is seen as a star is, a little larger, by a power of its light: 1 for Mars at its nearest to Terra.
    let light = dot(mean, vec3f(0.2126, 0.7152, 0.0722));
    let shown = 1.3 * min(pow(balls_ball.sunlight * light * s * s / 3e-10, 0.4), 1.5) * (1.0 - smoothstep(0.4, 2.0, size));
    // Deeper than its colour is, of which the night takes most away.
    let hue = pow(mean, vec3f(1.7));
    sky_planet = hue / max(dot(hue, vec3f(0.2126, 0.7152, 0.0722)), 1e-12) * shown * pow(max(sky_u.exposure, 0.3), -0.7) * exp(-0.5 * off * off);
  }
  if (whole > 0.0 && small) {
    result += balls_rock(dir, pixel) * whole;
  } else if (whole > 0.0) {
    // The nearest point of the sphere to this ray; at and beyond the edge, the limb.
    let sine = min(across, s);
    let side = perp * (sine / max(across, 1e-12));
    let cosine = sqrt(max(1.0 - sine * sine, 0.0));
    let half_ = sqrt(max(s * s - sine * sine, 0.0));
    let normal = normalize(side * (cosine - half_) - c * (sine * sine + half_ * cosine));
    let mu = max(-dot(normal, dir), 0.0);
    let cover = saturate(size - off + 0.5);
    let footprint = pixel * (balls_ball.sun.w / balls_ball.look.z - 1.0) / sqrt(max(mu, 0.1));
    let sunlight = balls_sunlight(normal * balls_ball.look.z);
    if (cover > 0.0) { result += vec4f(balls_surface(balls_turned(normal), mu, footprint) * sunlight * cover, cover) * whole; }
    if (halo > 0.0) {
      // The air seen edge on, just outside the disc.
      let day = smoothstep(-0.15, 0.35, dot(normalize(side), balls_ball.sun.xyz));
      let glow = exp(-max(off - size, 0.0) / max(halo, 0.7)) * min(halo, 1.0) * day * (1.0 - cover);
      result += vec4f(balls_ball.air.rgb * sky_SUN_E / sky_PI * 0.3 * glow * sunlight, 0.0) * whole;
    }
  }
  return vec4f(result.rgb * bright, result.a);
}

@fragment
fn balls_fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let uv = position.xy / frame.viewport;
  let dir = normalize(sky_unproject(uv, 1.0));
  // Taken before any branch: derivatives need uniform control flow.
  let pixel = length(fwidth(dir)) * 0.7071;
  let ball = balls_look(dir, pixel);
  // WebKit writes a pixel that is discarded if the shader goes on after it.
  if (all(ball == vec4f(0.0))) { discard; return vec4f(0.0); }
  let in = sky_Vertex(position, uv);
  let faded = balls_ball.air.w;
  if (faded > 0.0) {
    return sky_finished(sky_compose(in, dir, pixel, vec4f(0.0)) * (1.0 - ball.a * faded) + ball.rgb * faded);
  }
  let dsize = vec2f(textureDimensions(sky_depth));
  let depth = textureLoad(sky_depth, vec2u(min(uv * dsize, dsize - 1.0)), 0);
  if (depth > 0.0) {
    // From beyond it, a ball lies in front of the planet.
    if (balls_ball.sun.w < length(sky_unproject(uv, depth))) {
      return sky_finished(sky_compose(in, dir, pixel, vec4f(0.0)) * (1.0 - ball.a) + ball.rgb);
    }
    if (textureSampleLevel(sky_scene, sky_sampler, uv, 0.0).a >= 1.0) { discard; return vec4f(0.0); }
  }
  return sky_finished(sky_compose(in, dir, pixel, ball));
}
