// Mirrors biomes.ts. Arguments are vec2f for a vertex's own level of detail (x)
// and its parent's (y).

const biome_RAINFOREST = 0;
const biome_SAVANNA = 1;
const biome_DESERT = 2;
const biome_SHRUBLAND = 3;
const biome_STEPPE = 4;
const biome_TEMPERATE = 5;
const biome_WETLAND = 6;
const biome_BOREAL = 7;
const biome_TUNDRA = 8;
const biome_ALPINE = 9;

const biome_HOME = vec3f(-0.7961, -0.1982, -0.5718);

struct Weather {
  temperature: vec2f,
  moisture: vec2f,
  patches: vec2f, // noise that breaks wetlands into patches
}

// `wet` is the whole moisture noise, `warmth` the temperature's noise in
// degrees, `patches` the sum of the 64 and 4 km octaves.
fn weather(sinLat: f32, height: vec2f, wet: vec2f, warmth: vec2f, patches: vec2f) -> Weather {
  let lat = asin(sinLat);
  let dry = (lat - 0.45) / 0.18;
  let rain = lat / 0.2;
  return Weather(
    29.0 - 46.0 * sinLat * sinLat - 0.0065 * max(height, vec2f(0.0)) + warmth,
    saturate(0.5 + wet + 0.2 * (1.0 - smoothstep(vec2f(20.0), vec2f(450.0), height))
      - 0.25 * smoothstep(vec2f(500.0), vec2f(2800.0), height)
      - 0.22 * exp(-min(dry * dry, 40.0)) + 0.25 * exp(-min(rain * rain, 40.0))),
    patches,
  );
}

// The painted sample at a vertex, at its own level of detail (x) and its parent's (y).
struct Paint {
  off: vec2f,
  calm: vec2f,
  riseU: vec2f,     // rise of `off` per metre along the cube face's two axes
  riseV: vec2f,
  temperature: vec2f,
  moisture: vec2f,
  trees: vec2f,     // share of the trees' density painted
  treeShare: vec2f, // that share times the density
  biome: array<vec2f, 10>,
}

fn painted_share(paint: Paint) -> vec2f {
  var share = vec2f(0.0);
  for (var b = 0; b < 10; b++) { share += paint.biome[b]; }
  return share;
}

fn painted_weather(k: Weather, height: vec2f, paint: Paint) -> Weather {
  var share = vec2f(0.0);
  var warm = vec2f(0.0);
  var damp = vec2f(0.0);
  for (var b = 0; b < 10; b++) {
    let w = paint.biome[b];
    share += w;
    warm += w * biome_CLIMATE[b].x;
    damp += w * biome_CLIMATE[b].y;
  }
  return Weather(
    k.temperature * (1.0 - share) + warm - share * 0.0065 * max(height, vec2f(0.0)) + paint.temperature,
    saturate(k.moisture * (1.0 - share) + damp + paint.moisture),
    k.patches,
  );
}

// 0 around the start, 1 away from it.
fn away_from_home(dir: vec3f) -> f32 {
  return smoothstep(25000.0, 45000.0, length(dir - biome_HOME) * body_RADIUS);
}

// `k` is the painted weather.
fn biome_weights(k: Weather, height: vec2f, slope: f32, away: f32, paint: Paint) -> array<vec2f, 10> {
  let t = k.temperature;
  let m = k.moisture;
  var alpine = max(smoothstep(vec2f(1100.0), vec2f(1700.0), height) * (1.0 - smoothstep(vec2f(7.0), vec2f(13.0), t)),
    smoothstep(vec2f(2000.0), vec2f(2700.0), height));
  alpine += (1.0 - alpine) * smoothstep(0.6, 1.0, slope) * smoothstep(vec2f(800.0), vec2f(1400.0), height);
  alpine *= max(vec2f(away), smoothstep(vec2f(200.0), vec2f(900.0), paint.off));
  var rest = 1.0 - alpine;
  let wetland = rest * away * smoothstep(vec2f(0.55), vec2f(0.65), m) * (1.0 - smoothstep(vec2f(60.0), vec2f(140.0), height))
    * smoothstep(vec2f(-6.0), vec2f(-2.0), t) * smoothstep(vec2f(-0.12), vec2f(0.08), k.patches)
    * (1.0 - smoothstep(0.08, 0.2, slope));
  rest -= wetland;
  let tundra = rest * (1.0 - smoothstep(vec2f(-7.0), vec2f(-3.0), t));
  rest -= tundra;
  let cold = rest * (1.0 - smoothstep(vec2f(4.0), vec2f(7.0), t));
  rest -= cold;
  let boreal = cold * smoothstep(vec2f(0.28), vec2f(0.36), m);
  let desert = rest * (1.0 - smoothstep(vec2f(0.24), vec2f(0.32), m));
  rest -= desert;
  let hot = rest * smoothstep(vec2f(17.0), vec2f(21.0), t);
  let mild = rest - hot;
  let rainforest = hot * smoothstep(vec2f(0.64), vec2f(0.72), m);
  let forest = mild * smoothstep(vec2f(0.47), vec2f(0.54), m);
  let shrubland = (mild - forest) * smoothstep(vec2f(9.0), vec2f(12.0), t);

  let home = 1.0 - away;
  var weights = array<vec2f, 10>(
    rainforest * away,
    (hot - rainforest) * away,
    desert * away,
    shrubland * away,
    (mild - forest - shrubland + cold - boreal) * away,
    forest * away + home * (1.0 - alpine - wetland),
    wetland,
    boreal * away,
    tundra * away,
    alpine,
  );
  let share = painted_share(paint);
  for (var b = 0; b < 10; b++) { weights[b] = weights[b] * (1.0 - share) + (1.0 - alpine) * paint.biome[b]; }
  weights[biome_ALPINE] += alpine * share;
  return weights;
}
