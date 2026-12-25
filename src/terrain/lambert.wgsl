fn shade_surface(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f) -> vec3f {
  return albedo * (max(dot(normal, frame.sunDir), 0.0) + 0.02);
}

fn shade_water(normal: vec3f, vertical: vec3f, variance: f32, foam: f32, depth: f32, offset: vec3f) -> vec3f {
  return shade_surface(vec3f(0.01, 0.05, 0.08), 0.0, normal, offset);
}
