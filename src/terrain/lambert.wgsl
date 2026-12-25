const sky_NIGHT = vec3f(0.0);

struct sky_Light {
  up: vec3f,
  muS: f32,
  sun: vec3f,
  dome: vec3f,
}

fn sky_lightAt(offset: vec3f) -> sky_Light {
  let up = normalize(frame.camUp * frame.camRadius + offset);
  return sky_Light(up, dot(up, frame.sunDir), vec3f(20.0), vec3f(2.0));
}

fn shade_surface(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f) -> vec3f {
  return albedo * (max(dot(normal, frame.sunDir), 0.0) + 0.02);
}

fn sky_standOpenness(density: f32, depth: f32) -> f32 {
  return 1.0;
}

fn shade_occluded(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f, open: f32, lift: f32) -> vec3f {
  return shade_surface(albedo, roughness, normal, offset);
}

fn shade_water(normal: vec3f, vertical: vec3f, wind: vec3f, variance: vec2f, foam: f32, depth: f32, offset: vec3f) -> vec3f {
  return shade_surface(vec3f(0.01, 0.05, 0.08), 0.0, normal, offset);
}
