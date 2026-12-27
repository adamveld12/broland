// Ruts in snow around the camera, filled by src/tracks/window.ts.

struct Tracks {
  // Middle of the window's cells, from the camera.
  origin: vec3f,
  // Metres of refill: a cell's sink is what it holds above this.
  filled: f32,
  // Cells per metre along the window's rows and columns.
  di: vec3f,
  // Metres around `centre` where the ground is drawn by the fine quads.
  radius: f32,
  dj: vec3f,
  centre: vec3f,
  up: vec3f,
}
@group(1) @binding(10) var<uniform> tracks: Tracks;
@group(1) @binding(11) var<storage, read> tracks_cells: array<f32>;
// Per patch quad: draw (10 bits), then the quad's column and row (6 each).
@group(1) @binding(12) var<storage, read> tracks_quads: array<u32>;

const tracks_SIZE = 512;

fn tracks_cell(c: vec2i) -> f32 {
  if (any(c < vec2i(0)) || any(c >= vec2i(tracks_SIZE))) { return 0.0; }
  return max(tracks_cells[c.y * tracks_SIZE + c.x] - tracks.filled, 0.0);
}

fn tracks_at(c: vec2f) -> f32 {
  let q = c - 0.5;
  let low = vec2i(floor(q));
  let t = q - floor(q);
  return mix(
    mix(tracks_cell(low), tracks_cell(low + vec2i(1, 0)), t.x),
    mix(tracks_cell(low + vec2i(0, 1)), tracks_cell(low + vec2i(1, 1)), t.x),
    t.y,
  );
}

fn tracks_coords(offset: vec3f) -> vec2f {
  let p = offset - tracks.origin;
  return vec2f(dot(tracks.di, p), dot(tracks.dj, p)) + f32(tracks_SIZE / 2);
}

// Metres the snow is pressed down at a position from the camera.
fn tracks_sink(offset: vec3f) -> f32 {
  return tracks_at(tracks_coords(offset));
}

// Change of the sink per metre of ground.
fn tracks_slope(offset: vec3f) -> vec3f {
  let c = tracks_coords(offset);
  let di = tracks_at(c + vec2f(1.0, 0.0)) - tracks_at(c - vec2f(1.0, 0.0));
  let dj = tracks_at(c + vec2f(0.0, 1.0)) - tracks_at(c - vec2f(0.0, 1.0));
  return (tracks.di * di + tracks.dj * dj) / 2.0;
}

// Metres across the ground from the patch's centre.
fn tracks_away(offset: vec3f) -> f32 {
  let p = offset - tracks.centre;
  return length(p - tracks.up * dot(p, tracks.up));
}
