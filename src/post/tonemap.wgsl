// Stephen Hill's fit of the ACES reference and output transforms.
fn post_aces(c: vec3f) -> vec3f {
  let input = mat3x3f(
    0.59719, 0.07600, 0.02840,
    0.35458, 0.90834, 0.13383,
    0.04823, 0.01566, 0.83777);
  let output = mat3x3f(
    1.60475, -0.10208, -0.00327,
    -0.53108, 1.10813, -0.07276,
    -0.07367, -0.00605, 1.07602);
  let v = input * c;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(output * (a / b), vec3f(0.0), vec3f(1.0));
}

// In the dark an eye loses colour and sees blue. What is still bright once
// exposed, as lamps, glows and a sunlit moon, keeps its colour, and so does the
// deep red of an eclipsed moon. `coloured` is the share of the light that comes
// from auroras and from the lamps of cities in the air: it shows its colours from
// about the brightness of the Milky Way.
fn post_nightSight(c: vec3f, coloured: f32) -> vec3f {
  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let red = smoothstep(2.0, 3.0, c.r / max(c.g, 1e-6));
  // Warm light at night is a lamp's or a fire's, and seen as such when dimmer.
  let warm = smoothstep(1.25, 1.45, c.r / max(c.g, 1e-6));
  let lost = 0.75 * post_u.night * (1.0 - smoothstep(mix(1.0, 0.1, warm), mix(3.0, 0.45, warm), lum)) * (1.0 - red) * (1.0 - coloured * smoothstep(0.002, 0.02, lum));
  return mix(c, lum * vec3f(0.86, 0.98, 1.27), lost);
}

// The preferred canvas formats do not encode, so this does.
@fragment
fn post_tonemap(in: post_Vertex) -> @location(0) vec4f {
  let seen = textureSampleLevel(post_source, post_sampler, in.uv, 0.0);
  let mapped = post_aces(post_nightSight(seen.rgb * post_u.exposure, saturate(seen.a)));
  let encoded = select(1.055 * pow(mapped, vec3f(1.0 / 2.4)) - 0.055, mapped * 12.92, mapped <= vec3f(0.0031308));
  // Triangular dither of one 8-bit step, applied in the encoded domain.
  let n = fract(52.9829189 * fract(dot(in.position.xy, vec2f(0.06711056, 0.00583715))));
  let m = fract(52.9829189 * fract(dot(in.position.yx + 17.0, vec2f(0.06711056, 0.00583715))));
  return vec4f(clamp(encoded + (n + m - 1.0) / 255.0, vec3f(0.0), vec3f(1.0)), 1.0);
}
