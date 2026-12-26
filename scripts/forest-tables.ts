// Usage: bun scripts/forest-tables.ts
//
// Measures the far forest's tables (section 6 of Bruneton and Neyret 2012) on
// stands of one typical conifer and one typical broadleaf, and writes
// src/forest/tables.ts. Run again after changing those species or tree_shade.
//
// The trees are turned into voxels that are solid or empty, so that the view ray
// and the sun ray meet the same gaps: that is what makes the hotspot.
import { paintAtlas, SPECIES, TILE_SIZE, type PlantSpecies } from "../src/flora/index.ts";
import { MAX_TREE_DENSITY, spacingOf } from "../src/forest/density.ts";

const KINDS = ["Norway spruce", "Beech"];

// The layout light.wgsl reads: (view angle, sun angle, azimuth within density),
// then one layer by (view angle, density).
const ANGLES = 16;
const AZIMUTHS = 8;
const DENSITIES = 8;
const LAYERS = DENSITIES * AZIMUTHS + 1;

/** The engine's tree grid (LAYER_TREE in plants/place.ts). */
const CELL = 200 / 28;
const CELLS = 10;
const PATCH = CELL * CELLS;
const VOXEL = 0.35;
const RAYS = 1600;
// tree_shade's foliage attenuation.
const EXTINCTION = 1.3;

const atlas = paintAtlas().levels[0];
const linear = (byte: number): number => (byte <= 10 ? byte / 3294.6 : ((byte / 255 + 0.055) / 1.055) ** 2.4);

let state = 1;
const random = (): number => {
  state = (Math.imul(state, 0x6c8e9cf5) + 0x2545f491) | 0;
  let h = state ^ (state >>> 15);
  h = Math.imul(h, 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 8) / 16777216;
};

interface Model {
  /** Per point on an opaque surface: x, y, z, area, albedo over the species' tint. */
  points: Float32Array;
  top: number;
  /** Crown height over width. */
  aspect: number;
}

function sample(species: PlantSpecies): Model {
  const mesh = species.build(1, 0);
  const p = mesh.positions;
  const out: number[] = [];
  const leaves: [number, number][] = [];
  let top = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
    const u = [0, 1, 2].map((k) => p[3 * b + k] - p[3 * a + k]);
    const v = [0, 1, 2].map((k) => p[3 * c + k] - p[3 * a + k]);
    const area = 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    const count = Math.max(1, Math.ceil(area / 0.02));
    for (let s = 0; s < count; s++) {
      let i = random(), j = random();
      if (i + j > 1) [i, j] = [1 - i, 1 - j];
      const at = (values: Float32Array, size: number, k: number): number =>
        values[size * a + k] * (1 - i - j) + values[size * b + k] * i + values[size * c + k] * j;
      const tx = Math.floor((at(mesh.uvs, 2, 0) % 1 + 1) % 1 * TILE_SIZE);
      const ty = Math.floor((at(mesh.uvs, 2, 1) % 1 + 1) % 1 * TILE_SIZE);
      const texel = 4 * (tx + TILE_SIZE * (ty + TILE_SIZE * mesh.tiles[a]));
      if (atlas[texel + 3] < 128) continue;
      const x = at(p, 3, 0), y = at(p, 3, 1), z = at(p, 3, 2);
      out.push(x, y, z, area / count, linear(atlas[texel + 1]) * at(mesh.colors, 3, 1) / species.tint[1]);
      top = Math.max(top, y);
      // Green texels are leaves; the crown's proportions come from them.
      if (atlas[texel + 1] >= atlas[texel]) leaves.push([Math.hypot(x, z), y]);
    }
  }
  // Percentiles, so that a stray leaf does not set the proportions.
  const radii = leaves.map((l) => l[0]).sort((a, b) => a - b);
  const heights = leaves.map((l) => l[1]).sort((a, b) => a - b);
  const span = heights[Math.floor(0.95 * heights.length)] - heights[Math.floor(0.05 * heights.length)];
  const aspect = span / (2 * radii[Math.floor(0.9 * radii.length)]);
  return { points: new Float32Array(out), top, aspect };
}

interface Stand {
  solid: Uint8Array;
  owner: Uint16Array;
  albedo: Float32Array;
  /** Per owner: the tree's highest point. */
  tops: number[];
  nx: number;
  ny: number;
}

function plant(model: Model, species: PlantSpecies, density: number): Stand {
  const [low, high] = species.height;
  const nx = Math.round(PATCH / VOXEL);
  const ny = Math.ceil((model.top * (2 * high) / (low + high)) / VOXEL) + 1;
  const area = new Float32Array(nx * ny * nx);
  const albedo = new Float32Array(nx * ny * nx);
  const owner = new Uint16Array(nx * ny * nx);
  const tops = [0];
  state = 7;
  const step = PATCH / nx;
  // As plants/place.ts: wide species keep their distance, so fewer of them stand.
  const chance = density * CELL * CELL * Math.min(1, (CELL / spacingOf(SPECIES.indexOf(species))) ** 2);
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const rank = random(), x = (i + 0.1 + 0.8 * random()) * CELL, z = (j + 0.1 + 0.8 * random()) * CELL;
      const yaw = 2 * Math.PI * random(), size = (low + (high - low) * random()) * 2 / (low + high);
      if (rank >= chance) continue;
      const id = tops.push(model.top * size) - 1;
      const cos = Math.cos(yaw) * size, sin = Math.sin(yaw) * size;
      const q = model.points;
      for (let k = 0; k < q.length; k += 5) {
        const y = Math.floor(q[k + 1] * size / step);
        if (y < 0 || y >= ny) continue;
        const vx = ((Math.floor((x + q[k] * cos + q[k + 2] * sin) / step) % nx) + nx) % nx;
        const vz = ((Math.floor((z - q[k] * sin + q[k + 2] * cos) / step) % nx) + nx) % nx;
        const at = vx + nx * (vz + nx * y);
        const a = q[k + 3] * size * size;
        area[at] += a;
        albedo[at] += a * Math.sqrt(q[k + 4]);
        owner[at] = id;
      }
    }
  }
  const solid = new Uint8Array(area.length);
  for (let at = 0; at < area.length; at++) {
    if (area[at] === 0) continue;
    albedo[at] /= area[at];
    // Surfaces turned every way show half their area.
    if (random() < 1 - Math.exp(-0.5 * area[at] / step ** 2)) solid[at] = 1;
  }
  return { solid, owner, albedo, tops, nx, ny };
}

/**
 * Walks from (x, y, z), in voxels, along a direction until a solid voxel, the
 * ground or the top of the stand. With `own`, voxels of that tree are passed and
 * the farthest one's distance kept in `reach`; any other tree stops the ray.
 * Returns the voxel hit, its distance kept in `reach` too, or -1.
 */
let reach = 0;
function march(s: Stand, x: number, y: number, z: number, dx: number, dy: number, dz: number, own: number): number {
  const { solid, owner, nx, ny } = s;
  reach = 0;
  for (let t = 1; t < 4000; t++) {
    const h = y + dy * t;
    if (h < 0 || (h >= ny && dy > 0)) return -1;
    if (h >= ny) continue;
    let i = Math.floor(x + dx * t) % nx, k = Math.floor(z + dz * t) % nx;
    if (i < 0) i += nx;
    if (k < 0) k += nx;
    const at = i + nx * (k + nx * Math.floor(h));
    if (solid[at] === 0) continue;
    reach = t;
    if (own === 0 || owner[at] !== own) return at;
  }
  return -1;
}

/** A direction at `angle` from the vertical after crowns are squashed into spheres. */
function direction(angle: number, azimuth: number, aspect: number): [number, number, number] {
  const flat = Math.sin(angle), up = Math.max(Math.cos(angle), 0.04) * aspect;
  const length = Math.hypot(flat, up);
  return [flat * Math.cos(azimuth) / length, up / length, flat * Math.sin(azimuth) / length];
}

const data = new Uint8Array(ANGLES * ANGLES * LAYERS * 4);
const byte = (x: number): number => Math.round(255 * Math.min(Math.max(x, 0), 1));
const aspects: number[] = [];
const albedos: number[] = [];

KINDS.forEach((name, kind) => {
  const species = SPECIES.find((s) => s.name === name)!;
  state = 3;
  const model = sample(species);
  aspects.push(model.aspect);
  let colour = 0, coloured = 0;
  const texel = (x: number, y: number, z: number): number => 4 * (x + ANGLES * (y + ANGLES * z)) + 2 * kind;
  const sky = Array.from({ length: 6 }, (_, i) => {
    const up = Math.sqrt(1 - (i + 0.5) / 6), flat = Math.sqrt(1 - up * up);
    return [flat * Math.cos(i * 2.39996), up, flat * Math.sin(i * 2.39996)] as const;
  });

  for (let level = 1; level < DENSITIES; level++) {
    const density = (level / (DENSITIES - 1)) * MAX_TREE_DENSITY;
    const stand = plant(model, species, density);
    const { nx, ny } = stand;
    const seenBy: number[] = [];
    for (let v = 0; v < ANGLES; v++) {
      const view = (v / (ANGLES - 1)) * Math.PI / 2;
      const hits: { x: number; y: number; z: number; own: number; azimuth: number }[] = [];
      let ground = 0, open = 0;
      state = 11 + v;
      for (let r = 0; r < RAYS; r++) {
        const azimuth = 2 * Math.PI * random();
        const [dx, dy, dz] = direction(view, azimuth, model.aspect);
        const gx = random() * nx, gz = random() * nx;
        // From above the stand down to the ground point, in whole steps, so that a
        // sun ray back along the view meets the same voxels.
        const top = Math.ceil(ny / dy);
        const x = gx + dx * top, y = dy * top, z = gz + dz * top;
        const at = march(stand, x, y, z, -dx, -dy, -dz, 0);
        if (at < 0) {
          ground++;
          hits.push({ x: gx, y: 0, z: gz, own: 0, azimuth });
          continue;
        }
        const own = stand.owner[at];
        const hx = x - dx * reach, hy = y - dy * reach, hz = z - dz * reach;
        hits.push({ x: hx, y: hy, z: hz, own, azimuth });
        colour += stand.albedo[at];
        coloured++;
        // As tree_shade: the tree's own shade of the sky, and the neighbours'.
        let free = 0;
        for (const [sx, syy, sz] of sky) {
          march(stand, hx, hy, hz, sx, syy, sz, own);
          if (reach === 0) free++;
        }
        const below = Math.max(stand.tops[own] - hy * VOXEL, 0);
        open += 0.65 + 0.35 * (free / sky.length) / (1 + below * below * density * 0.25);
      }
      const crowns = RAYS - ground;
      seenBy.push(ground / RAYS);
      data[texel(v, level, LAYERS - 1)] = byte(ground / RAYS);
      data[texel(v, level, LAYERS - 1) + 1] = byte(open / Math.max(crowns, 1));

      for (let p = 0; p < AZIMUTHS; p++) {
        // Closer together near the sun, where the hotspot is.
        const phi = Math.PI * (p / (AZIMUTHS - 1)) ** 1.5;
        for (let l = 0; l < ANGLES; l++) {
          const sun = (l / (ANGLES - 1)) * Math.PI / 2;
          let litGround = 0, litCrown = 0;
          for (let h = 0; h < hits.length; h++) {
            const hit = hits[h];
            const [dx, dy, dz] = direction(sun, hit.azimuth + (h & 1 ? phi : -phi), model.aspect);
            const at = march(stand, hit.x, hit.y, hit.z, dx, dy, dz, hit.own);
            if (at >= 0) continue;
            if (hit.own === 0) litGround++;
            else {
              const depth = Math.min(reach * VOXEL, 20);
              litCrown += 0.7 * Math.exp(-EXTINCTION * depth) + 0.3 * Math.exp(-0.1 * depth);
            }
          }
          const z = level * AZIMUTHS + p;
          data[texel(v, l, z)] = byte(ground > 0 ? litGround / ground : 0);
          data[texel(v, l, z) + 1] = byte(litCrown / Math.max(crowns, 1));
        }
      }
    }
    // Skylight on the ground: the seen share of the ground, weighted by cosine.
    let dome = 0, weight = 0;
    seenBy.forEach((seen, v) => {
      const angle = (v / (ANGLES - 1)) * Math.PI / 2;
      const w = Math.sin(2 * angle) + 1e-3;
      dome += w * seen;
      weight += w;
    });
    for (let x = 0; x < ANGLES; x++) data[texel(x, DENSITIES + level, LAYERS - 1)] = byte(dome / weight);
    console.log(
      `${name} ${level}/${DENSITIES - 1}: seen ${seenBy[0].toFixed(2)} ${seenBy[8].toFixed(2)}, sky on ground ${(dome / weight).toFixed(2)}`
      + `, crown lit (view 45) behind the eye ${(data[texel(8, 8, level * AZIMUTHS) + 1] / 255).toFixed(2)}`
      + ` facing the sun ${(data[texel(8, 8, level * AZIMUTHS + AZIMUTHS - 1) + 1] / 255).toFixed(2)}`,
    );
  }
  // Without trees all the ground is seen and lit; crowns are those of a lone tree.
  for (let v = 0; v < ANGLES; v++) {
    for (let y = 0; y < ANGLES; y++) {
      for (let p = 0; p < AZIMUTHS; p++) {
        data[texel(v, y, p)] = 255;
        data[texel(v, y, p) + 1] = data[texel(v, y, AZIMUTHS + p) + 1];
      }
    }
    data[texel(v, 0, LAYERS - 1)] = 255;
    data[texel(v, 0, LAYERS - 1) + 1] = data[texel(v, 1, LAYERS - 1) + 1];
    data[texel(v, DENSITIES, LAYERS - 1)] = 255;
  }
  // The views average colours as square roots; match them.
  albedos.push((colour / coloured) ** 2);
  console.log(`${name}: aspect ${model.aspect.toFixed(2)}, albedo ${albedos[kind].toFixed(2)} of tint`);
});

await Bun.write(`${import.meta.dir}/../src/forest/tables.ts`, `// Written by scripts/forest-tables.ts; do not edit.

/** Width and height, then depth, of the rgba8 table: conifer in rg, broadleaf in ba. */
export const TABLE_SIZE = ${ANGLES};
export const TABLE_LAYERS = ${LAYERS};
export const TABLE_AZIMUTHS = ${AZIMUTHS};
export const TABLE_DENSITIES = ${DENSITIES};
/** Crown height over width, conifer and broadleaf. */
export const CROWN_ASPECT = [${aspects.map((x) => x.toFixed(3)).join(", ")}] as const;
/** Mean albedo of the visible crown over the species' tint. */
export const CROWN_ALBEDO = [${albedos.map((x) => x.toFixed(3)).join(", ")}] as const;
export const TABLE_BASE64 = "${Buffer.from(data).toString("base64")}";
`);
