// What rain, snow and spray share. The lighting goes before.

fn drops_random(n: u32) -> vec4f {
  var v = n * vec4u(1664525u, 2654435761u, 3266489917u, 668265263u) + vec4u(1013904223u, 374761393u, 1274126177u, 2246822519u);
  v = (v ^ (v >> vec4u(15u))) * 0x2c1b3c6du;
  v = (v ^ (v >> vec4u(13u))) * 0x297a2d39u;
  return vec4f(v >> vec4u(16u)) / 65535.0;
}

// What a drop, or with `white` a flake or a puff of fine ones, at camera + offset sends to the camera.
fn drops_light(offset: vec3f, white: bool) -> vec3f {
  let light = sky_lightAt(offset);
  let c = dot(normalize(offset), sky_u.sunDir);
  if (white) {
    return 1.3 * (light.diffuse + 0.5 * light.sun + sky_u.night) / sky_PI;
  }
  // A drop passes on a wide view of the sky, and much of the sun behind it.
  let forward = 0.36 / (4.0 * sky_PI * pow(1.64 - 1.6 * c, 1.5));
  return 1.3 * (light.diffuse + sky_u.night) / sky_PI + light.sun * forward * 0.4;
}
