fn shade_surface(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f) -> vec3f {
  return albedo * (max(dot(normal, frame.sunDir), 0.0) + 0.02);
}
