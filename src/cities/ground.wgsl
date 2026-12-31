// The ground of a city, in the tiles: streets, pavements and gardens between
// the buildings that src/cities draws. The plan is in plan.wgsl.

struct city_Tile {
  // Unit axes of the city's streets, and where the tile's centre lies along them, metres.
  x: vec3f,
  atX: f32,
  y: vec3f,
  atY: f32,
  radius: f32,
  seed: u32,
  peak: f32, // peakOf of layout.ts
  outer: f32, // `City.outer`, 0 for no city
  reach: vec4u,
  // `City.bend`: where its points begin in city_bends, how many lie along a side, and metres between them.
  bendAt: u32,
  bendSide: i32,
  bendSpacing: f32,
}

// Control points of the cities around, 16 bits along x and 16 along y.
@group(0) @binding(10) var<storage, read> city_bends: array<u32>;

// `planAt` of bend.ts.
fn city_planned(city: city_Tile, p: vec2f) -> vec2f {
  let at = p / city.bendSpacing + 0.5 * f32(city.bendSide - 1);
  let cell = floor(at);
  let t = at - cell;
  let s = 1.0 - t;
  let w = array(s * s * s / 6.0, (3.0 * t * t * t - 6.0 * t * t + 4.0) / 6.0, (-3.0 * t * t * t + 3.0 * t * t + 3.0 * t + 1.0) / 6.0, t * t * t / 6.0);
  var moved = vec2f(0.0);
  for (var j = 0; j < 4; j++) {
    let row = clamp(i32(cell.y) + j - 1, 0, city.bendSide - 1) * city.bendSide;
    for (var i = 0; i < 4; i++) {
      let both = city_bends[city.bendAt + u32(row + clamp(i32(cell.x) + i - 1, 0, city.bendSide - 1))];
      moved += w[i].x * w[j].y * vec2f(f32(i32(both << 16u) >> 16u), f32(i32(both) >> 16u));
    }
  }
  return p + moved / city_FINE;
}

struct city_Ground {
  color: vec3f,
  // Share of the ground that is street, pavement or building.
  built: f32,
  // Share left to trees.
  open: f32,
  // Light of the street lamps, see city_lamps.
  lamps: f32,
}

// `at` metres from the tile's centre, `width` the metres a texel covers, `rise` the slope of the ground.
fn city_ground(ground: vec3f, at: vec3f, height: f32, rise: f32, width: f32) -> city_Ground {
  // Nobody builds on hillsides.
  let fit = 1.0 - smoothstep(0.18, 0.3, rise);
  for (var i = 0u; i < city_MOST; i++) {
    let city = tile.cities[i];
    if (city.outer <= 0.0) { break; }
    let here = vec2f(city.atX + dot(at, city.x), city.atY + dot(at, city.y));
    if (length(here) > city.outer + city_BLOCK) { continue; }
    // From here on as if the streets were straight.
    let p = city_planned(city, here);
    // Their suburbs end before those of the next begin, so there is no other here.
    let block = floor(p / city_BLOCK);
    let sprawl = city_sprawl(city, block);
    if (sprawl > -city_FRINGE) { return city_plan(city, p, block, sprawl, ground, height, fit, width); }
  }
  return city_Ground(ground, 0.0, 1.0, 0.0);
}

fn city_sprawl(city: city_Tile, block: vec2f) -> f32 {
  return city_urban(block + 0.5, city.radius, city.seed, city.reach, city_random(block, 1, city.seed));
}

fn city_plan(city: city_Tile, p: vec2f, block: vec2f, sprawl: f32, ground: vec3f, height: f32, fit: f32, width: f32) -> city_Ground {
  // Beaches and water stay as they are.
  let dry = fit * smoothstep(1.5, 3.0, height);
  if (dry <= 0.0) { return city_Ground(ground, 0.0, 1.0, 0.0); }
  let urban = city_level(sprawl, block + 0.5, city.peak, city.seed);
  let q = p - block * city_BLOCK;
  let side = min(q, city_BLOCK - q);
  // The nearest street along y, then along x: whether it is there, and how much it is a country lane.
  let past = select(vec2f(0.0), vec2f(1.0), q > vec2f(0.5 * city_BLOCK));
  let left = block + vec2f(2.0 * past.x - 1.0, 0.0);
  let under = block + vec2f(0.0, 2.0 * past.y - 1.0);
  let beside = max(vec2f(sprawl), vec2f(city_sprawl(city, left), city_sprawl(city, under)));
  let line = block + past;
  let there = vec2f(city_street(line.x, block.y, 940, city.seed, beside.x), city_street(line.y, block.x, 941, city.seed, beside.y));
  let lane = 1.0 - smoothstep(vec2f(-0.9 * city_FRINGE), vec2f(-0.6 * city_FRINGE), beside);
  // Edges as wide as a texel, and past a street's width the average of all.
  let far = smoothstep(0.6 * city_STREET, 2.0 * city_STREET, width);
  let edge = max(width, 0.3);
  let streets = there * saturate((mix(vec2f(0.5 * city_STREET), vec2f(4.0), lane) - side) / edge + 0.5);
  let roads = there * saturate((mix(vec2f(0.5 * city_STREET - 3.0), vec2f(3.0), lane) - side) / edge + 0.5);
  let share = 0.5 * (there.x + there.y);
  let street = mix(max(streets.x, streets.y), 0.29 * share, far);
  let road = mix(max(roads.x, roads.y), 0.19 * share, far);
  let country = select(lane.y, lane.x, roads.x > roads.y);
  // A dashed line along the middle, where a texel can show it.
  let near = min(side.x, side.y);
  let along = select(q.y, q.x, side.y < side.x);
  let dashes = saturate((0.12 - near) / edge + 0.5) * step(fract(along / 8.0), 0.4) * (1.0 - smoothstep(0.3, 0.8, width))
    * step(0.5 * city_STREET, max(side.x, side.y)) * (1.0 - country);
  let garden = mix(saturate((city_GARDENS - abs(q.y - 0.5 * city_BLOCK)) / edge + 0.5), 2.0 * city_GARDENS / city_BLOCK, far);
  // What lies between the buildings: paved in the middle, yards in the town, lawns outside.
  let core = step(city_CORE, urban);
  let town = step(city_TOWN, urban);
  // A house's lot, or an empty one that has grown over.
  let lots = city_BLOCK - 2.0 * city_FRONT;
  let a = floor((q.x - city_FRONT) / lots * 4.0);
  let chance = f32(hash(vec3i(vec2i(block), i32(10.0 * (2.0 * a + past.y)) + 3), city.seed) >> 8u) / 16777216.0;
  let taken = city_taken(sprawl);
  let house = mix(step(0.0, a) * step(a, 3.0) * step(chance, taken) * there.y, taken * share, far);
  let field = (1.0 - town) * step(city_random(block, 930, city.seed) + 1e-6, city_fields(sprawl));
  let lawn = mix(max(house, step(-0.5 * city_FRINGE, sprawl)), 1.0, town) * (1.0 - field);
  let paved = mix(mix(0.12 * house, 0.75, town) * (1.0 - garden), 1.0, core) * (1.0 - field);
  var color = ground;
  // Crops in rows, or grass, inside a rough margin.
  if (field > 0.0) {
    let crop = city_random(block, 931, city.seed);
    let tone = mix(mix(vec3f(0.13, 0.17, 0.05), vec3f(0.3, 0.24, 0.11), step(0.4, crop)), vec3f(0.2, 0.14, 0.09), step(0.75, crop));
    let rows = 1.0 + 0.18 * sin(select(q.x, q.y, fract(crop * 7.0) > 0.5) * 2.5) * (1.0 - smoothstep(0.5, 1.5, width));
    color = mix(ground, tone * rows, 0.75 * smoothstep(6.0, 11.0, near));
  }
  color = mix(color, vec3f(0.2, 0.19, 0.175), paved);
  // Roofs, once the buildings are too small to see.
  let roofs = 0.45 * mix(mix(0.8 * house, 0.8, town), 1.0, core) * (1.0 - field) * smoothstep(9.0, 30.0, width);
  color = mix(color, vec3f(0.19, 0.16, 0.14), roofs);
  color = mix(color, mix(vec3f(0.24, 0.235, 0.22), ground, 0.7 * country), street);
  color = mix(color, mix(vec3f(0.055, 0.055, 0.058), vec3f(0.13, 0.105, 0.08), country), road);
  color = mix(color, vec3f(0.6), 0.7 * dashes);
  // Trees keep to gardens in the city and spread over all that is free outside.
  let kept = max(max(street, field), mix(lawn * (1.0 - garden), 1.0, core));
  return city_Ground(mix(ground, color, dry), dry * max(street * (1.0 - 0.6 * country), paved), 1.0 - dry * kept,
    dry * city_lamps(p, urban, city.seed, width, there * (1.0 - 0.95 * lane) * mix(0.55, 1.0, smoothstep(-0.5 * city_FRINGE, 0.1, sprawl))));
}
