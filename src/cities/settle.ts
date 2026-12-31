/**
 * Where people settle in a river basin: on harbours, river mouths, junctions
 * and banks. The best site grows into the largest city, with towns around it.
 * It follows from the unpainted ground and the generated rivers alone, so that
 * no edit moves a city.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { addScaled, cross, normalize } from "../nav/math.ts";
import { awayFromHome, BIOMES, biomeAt, climateAt } from "../planet/biomes.ts";
import { hash } from "../planet/noise.ts";
import type { CpuHeightField } from "../planet/terrain.ts";
import type { CurveRecord } from "../vector/network.ts";
import { lookOf, basinAt, chord, MOST, type Town } from "./sites.ts";

/** Radii of cities, metres, by the worth of their site from 0 to 1. */
export const SMALLEST = 350;
export const LARGEST = 2400;
const GROWTH = 2.2;
/** The most a basin's second city and the next ones have of the radius of the first. */
const RANKS = [1, 0.55, 0.42, 0.34];
/** Free land between two cities, as a multiple of their radii, and metres besides. */
const APART = 1.3;
const COUNTRY = 1200;
/** Metres above the sea of a city's middle. */
const LOWEST = 3;
const HIGHEST = 700;
/** °C of the yearly mean between which people settle. */
const COLDEST = 2;
const HOTTEST = 28;
/** Metres of relief a city takes for each metre of its radius, and besides. */
const HILLY = 0.035;
const ROLLING = 12;
/** Points of the ground looked at in and around a site, and the most of them in the sea. */
const PROBES = 14;
const WET = 5;
/** Sites whose ground is looked at, the best first. */
const TRIES = 24;
/** No city stands where these cover more than half of the ground. */
const EMPTY = (["desert", "wetland", "tundra", "alpine"] as const).map((name) => BIOMES.indexOf(name));
const GOLDEN = 2.399963229728653;

/** Rays from the shore that tell a harbour, and metres they go. */
const RAYS = 16;
const SHELTER = 6000;
/** Metres from the shore within which a harbour's depth counts. */
const ANCHORAGE = 1200;
/** Metres between two sites looked at on the same shore or river. */
const STEP = 1500;
/** The narrowest river that draws people, and one as good as any, metres. */
const STREAM = 8;
const BROAD = 90;

/** What generateBasin knows of a basin. */
export interface Land {
  readonly body: Body;
  readonly key: number;
  readonly field: CpuHeightField;
  /** Samples of the ground, `side` a row, and the metres between them. */
  readonly position: readonly Vec3[];
  readonly height: Float64Array;
  readonly side: number;
  readonly spacing: number;
  readonly rivers: Iterable<CurveRecord>;
}

/** A place on the water, or anywhere for want of one. */
interface Site {
  readonly at: Vec3;
  /** Along the river or the shore, a unit vector; null without either. */
  readonly along: Vec3 | null;
  /** Of the river, metres. */
  readonly width: number;
  /** From 0 to 1. */
  worth: number;
}

const clamp = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const randomOf = (body: Body, key: number) => (a: number, b: number): number => hash(a, b, key, body.seed ^ 0xc17135) / 4294967296;

/** Whether people settle on ground of a height. */
function habitableOn(body: Body): (dir: Vec3, height: number) => boolean {
  const weights = new Float32Array(BIOMES.length);
  return (dir, h) => {
    if (h < LOWEST || h > HIGHEST) return false;
    const { temperature } = climateAt(body.radius, dir, h);
    if (temperature < COLDEST || temperature > HOTTEST) return false;
    biomeAt(body.radius, dir, h, 0, weights);
    return EMPTY.reduce((sum, biome) => sum + weights[biome], 0) <= 0.5;
  };
}

/** How many of a hundred samples of a basin people could live on: a city lives off the land around it. */
function inhabited(body: Body, key: number, side: number, position: readonly Vec3[], height: (c: number) => number): number {
  const random = randomOf(body, key), habitable = habitableOn(body), count = position.length;
  let fields = 0;
  for (let k = 0; k < 100; k++) {
    const c = Math.floor(((k + 0.5) / 100) * count + random(k, 1) * side) % count;
    if (habitable(position[c], height(c))) fields++;
  }
  return fields;
}

/** False where `settle` finds no city whatever the rivers, which takes a hundred samples to tell. */
export const anyoneCouldLive = (body: Body, key: number, side: number, position: readonly Vec3[], height: (c: number) => number): boolean =>
  inhabited(body, key, side, position, height) > 0;

export function settle(land: Land): Town[] {
  const { body, key, position, height } = land;
  const R = body.radius, count = position.length;
  // The land about the start stays as it is.
  if (position.some((p) => awayFromHome(R, p) < 1)) return [];
  const random = randomOf(body, key);
  const habitable = habitableOn(body);
  const fields = inhabited(body, key, land.side, position, (c) => height[c]);
  if (fields === 0) return [];
  const plenty = 0.45 + 0.55 * Math.sqrt(fields / 100);

  const sites = [...riverSites(land), ...harbours(land)];
  // What lies by a harbour and on a river has both.
  const joined = sites.map((s) => {
    let best = s.worth;
    for (const o of sites) if ((o.width === 0) !== (s.width === 0) && chord(o.at, s.at) * R < STEP) best = Math.max(best, s.worth + o.worth);
    return best;
  });
  sites.forEach((s, i) => { s.worth = joined[i]; });
  for (let k = 0; k < 10; k++) {
    const c = Math.floor(random(k, 2) * count);
    if (height[c] >= LOWEST) sites.push({ at: position[c], along: null, width: 0, worth: 0 });
  }
  // Some places have luck.
  sites.forEach((s, i) => { s.worth = clamp((0.1 + s.worth) * plenty * (0.85 + 0.3 * random(i, 3))); });
  sites.sort((a, b) => b.worth - a.worth);

  const cities: Town[] = [];
  let first = 0, tries = 0, room = 1;
  for (const site of sites) {
    if (cities.length >= room || tries >= TRIES) break;
    const most = SMALLEST + (LARGEST - SMALLEST) * site.worth ** GROWTH;
    const radius = cities.length === 0 ? most : Math.min(most, Math.max(SMALLEST, first * RANKS[cities.length]));
    const free = (at: Vec3, r: number): boolean => cities.every((c) => chord(c.centre, at) * R > APART * (c.radius + r) + COUNTRY);
    if (!free(site.at, radius)) continue;
    tries++;
    const found = place(land, site, radius, habitable, random) ?? place(land, site, Math.max(SMALLEST, 0.6 * radius), habitable, random);
    if (!found || !free(found.centre, found.radius)) continue;
    if (cities.length === 0) {
      // Many a poor place stays empty, and a rich one draws others.
      if (random(0, 4) > 0.35 + 0.9 * site.worth) return [];
      first = found.radius;
      room = Math.min(MOST, 1 + Math.floor(4 * site.worth * plenty + random(1, 4)));
    }
    cities.push(found);
  }
  return cities;
}

/** Mouths, junctions and stretches of the rivers. */
function riverSites({ body, field, rivers }: Land): Site[] {
  const R = body.radius;
  const sites: Site[] = [];
  const curves = [...rivers].filter(({ curve }) => curve.kind === "river" && curve.width >= STREAM);
  const leaves = new Set(curves.map(({ curve }) => curve.from));
  const arriving = new Map<number, number>();
  for (const { curve } of curves) arriving.set(curve.to, (arriving.get(curve.to) ?? 0) + 1);
  for (const { curve, points } of curves) {
    const size = Math.sqrt(clamp(curve.width / BROAD));
    const add = (i: number, worth: number): void => {
      const a = points[Math.max(0, i - 4)], b = points[Math.min(points.length - 1, i + 4)];
      sites.push({ at: points[i], along: normalize([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), width: curve.width, worth: worth * size });
    };
    let end = points.length - 1;
    if (!leaves.has(curve.to) && field.heightAt(points[end]) < 0) {
      // It runs on under the sea: the mouth is at the shore.
      while (end > 0 && field.heightAt(points[end]) < 0.5) end--;
      add(end, 0.6);
    } else if ((arriving.get(curve.to) ?? 0) > 1) add(end, 0.42);
    let from = points[end];
    for (let i = end; i >= 0; i--) {
      if (chord(points[i], from) * R < STEP) continue;
      from = points[i];
      add(i, 0.28);
    }
  }
  return sites;
}

/** Shores where land keeps the waves out and ships find depth, and plainer ones for less. */
function harbours({ body, position, height, side, spacing }: Land): Site[] {
  const R = body.radius;
  const found: Site[] = [];
  const steps = Math.ceil(SHELTER / spacing);
  for (let c = 0; c < height.length; c++) {
    if (height[c] < 0) continue;
    const i = c % side, j = (c - i) / side;
    let sea = -1;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (i + di < 0 || i + di >= side || j + dj < 0 || j + dj >= side) continue;
      const n = c + dj * side + di;
      if (height[n] < 0 && (sea < 0 || height[n] < height[sea])) sea = n;
    }
    if (sea < 0) continue;
    const si = sea % side, sj = (sea - si) / side;
    let open = 0, shut = 0, deepest = 0;
    for (let k = 0; k < RAYS; k++) {
      const x = Math.cos((k * 2 * Math.PI) / RAYS), y = Math.sin((k * 2 * Math.PI) / RAYS);
      for (let s = 1; ; s++) {
        const a = Math.round(si + s * x), b = Math.round(sj + s * y);
        // Nobody knows what lies in the next basin.
        if (a < 0 || a >= side || b < 0 || b >= side) break;
        const h = height[b * side + a];
        if (h >= 0) { shut++; break; }
        if (s * spacing < ANCHORAGE) deepest = Math.min(deepest, h);
        if (s >= steps) { open++; break; }
      }
    }
    if (open + shut < RAYS / 2) continue;
    // Half of the rays from a straight shore meet land. Water with no way out is a lagoon.
    const calm = smooth(0.55, 0.8, shut / (open + shut)) * (open > 0 ? 1 : 0.35) * smooth(1.5, 10, -deepest);
    const p = position[c], q = position[sea];
    found.push({ at: p, along: normalize(cross(p, [q[0] - p[0], q[1] - p[1], q[2] - p[2]])), width: 0, worth: 0.12 + 0.45 * calm });
  }
  // One of each stretch of shore, the best.
  found.sort((a, b) => b.worth - a.worth);
  const kept: Site[] = [];
  for (const site of found) if (kept.every((k) => chord(k.at, site.at) * R > STEP)) kept.push(site);
  return kept;
}

/** The flattest ground beside a site that has room for a city, or null. */
function place(land: Land, site: Site, radius: number, habitable: (dir: Vec3, height: number) => boolean, random: (a: number, b: number) => number): Town | null {
  const { body, field, key } = land;
  const R = body.radius;
  const axes = (at: Vec3): [Vec3, Vec3] => {
    const east = normalize(cross([0, 0, 1], at));
    return [east, cross(at, east)];
  };
  const [east, north] = axes(site.at);
  const move = (at: Vec3, e: Vec3, n: Vec3, metres: number, angle: number): Vec3 =>
    normalize(addScaled(addScaled(at, e, (metres * Math.cos(angle)) / R), n, (metres * Math.sin(angle)) / R));
  const limit = HILLY * radius + ROLLING;
  let best: Vec3 | null = null, least = Infinity;
  for (let k = 0; k < 13; k++) {
    // The middle stands off the water by a part of the city, on either side.
    const at = k === 0 ? site.at : move(site.at, east, north, site.width / 2 + radius * (k < 7 ? 0.35 : 0.7), k * (Math.PI / 3) + (k < 7 ? 0 : Math.PI / 6));
    const h = field.heightAt(at);
    if (!habitable(at, h)) continue;
    const [e, n] = axes(at);
    let low = h, high = h, wet = 0;
    for (let p = 0; p < PROBES && high - low <= limit && wet <= WET; p++) {
      const g = field.heightAt(move(at, e, n, Math.sqrt((p + 0.5) / PROBES) * radius, p * GOLDEN));
      if (g < 2) { wet++; continue; }
      low = Math.min(low, g);
      high = Math.max(high, g);
    }
    if (high - low > limit || wet > WET) continue;
    // Its last blocks too stay in the basin.
    if (Array.from({ length: 12 }, (_, a) => move(at, e, n, 1.15 * radius + 150, (a * Math.PI) / 6)).some((p) => basinAt(p) !== key)) continue;
    const cost = (high - low) / limit + wet / PROBES + (k < 7 ? 0 : 0.3);
    if (cost < least) { least = cost; best = at; }
  }
  if (!best) return null;
  // Streets run along the water.
  const [e, n] = axes(best);
  const turn = 2 * Math.PI * random(Math.round(site.at[0] * R), Math.round(site.at[1] * R));
  const along = site.along ?? addScaled([e[0] * Math.cos(turn), e[1] * Math.cos(turn), e[2] * Math.cos(turn)], n, Math.sin(turn));
  const x = normalize(addScaled(along, best, -(along[0] * best[0] + along[1] * best[1] + along[2] * best[2])));
  return { basin: key, centre: best, x, y: cross(best, x), radius, seed: lookOf(body.seed, key, best) };
}
