// Depth of bridge decks in one tree shadow cascade.

@group(0) @binding(0) var<uniform> viewProj: mat4x4f;

@vertex
fn vs(@location(0) origin: vec4f, @location(1) position: vec3f) -> @builtin(position) vec4f {
  return viewProj * vec4f(origin.xyz + position, 1.0);
}
