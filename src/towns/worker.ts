/** Makes the plans of towns, so that sampling the land and laying streets never delay a frame. */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { bezier, pieceCount, span } from "../editor/spline.ts";
import { PaintStore } from "../paint/index.ts";
import { CpuHeightField } from "../planet/index.ts";
import { FeatureSnapshot } from "../vector/snapshot.ts";
import { cells } from "./cells.ts";
import { farmland } from "./farmland.ts";
import { growth } from "./growth.ts";
import { Plane } from "./plane.ts";
import { isCells, isFarmland, type FromTowns, type Plan, type PlanRequest, type Point, type ToTowns } from "./types.ts";

/** Metres between the points of the outline. */
const STEP = 8;
/** Ground higher than this is taken to be far from the sea. */
const COAST = 15;
/** Ground lower than this above sea level counts as at the water. */
const ABOVE_SEA = 1.5;

/** The world, from the first message. */
let body: Body;
const paint = new PaintStore();
/** The newest request that has not been started. */
let waiting: PlanRequest | null = null;

/** The spline as a closed line of points about `STEP` apart. */
function outlineOf(points: readonly Vec3[], plane: Plane): Point[] {
  const out: Point[] = [];
  for (let piece = 0; piece < pieceCount(points, true); piece++) {
    const [a, b, c] = [points[3 * piece]!, points[3 * piece + 1]!, points[3 * piece + 2]!];
    const d = points[(3 * piece + 3) % points.length]!;
    const steps = Math.max(1, Math.ceil(((span(a, b) + span(b, c) + span(c, d)) * body.radius) / STEP));
    for (let k = 0; k < steps; k++) out.push(plane.to(bezier(points, piece, k / steps)));
  }
  return out;
}

function make(request: PlanRequest): Plan {
  const features = new FeatureSnapshot();
  features.load(request.features);
  const field = new CpuHeightField(body, features, paint);
  const plane = new Plane(body.radius, request.origin);
  // The layout asks for the height and then the water of the same point.
  let lastX = NaN, lastY = NaN, last = 0;
  const height = (x: number, y: number): number => {
    if (x !== lastX || y !== lastY) {
      lastX = x;
      lastY = y;
      last = field.heightAt(plane.from(x, y));
    }
    return last;
  };
  /** An estimate of the way to the sea, from the height and the slope. */
  const sea = (x: number, y: number): number => {
    const h = height(x, y);
    if (h >= COAST) return Infinity;
    const gx = field.heightAt(plane.from(x + STEP, y)) - h, gy = field.heightAt(plane.from(x, y + STEP)) - h;
    const distance = h / Math.max(0.01, Math.sqrt(gx * gx + gy * gy) / STEP);
    // Ground that is nearly at sea level is too near it, however far the shore.
    return h < ABOVE_SEA ? Math.min(distance, STEP - 1) : Math.max(distance, STEP);
  };
  const site = {
    outline: outlineOf(request.outline, plane),
    height,
    water: (x: number, y: number): number => Math.min(field.edges(plane.from(x, y)).water, sea(x, y)),
    roads: request.roads,
    taken: request.taken,
  };
  const { seed, settings, looks } = request;
  // Which settings these are says which layout it is.
  if (isCells(settings)) return cells(site, seed, settings, looks);
  return isFarmland(settings) ? farmland(site, seed, settings, looks) : growth(site, seed, settings, looks);
}

function work(): void {
  // Null if an earlier turn has already answered for this one.
  const request = waiting;
  if (!request) return;
  waiting = null;
  const message: FromTowns = { serial: request.serial, plan: make(request) };
  postMessage(message);
}

onmessage = ({ data }: MessageEvent<ToTowns>): void => {
  if (data.type === "init") body = data.body;
  else if (data.type === "paint") paint.apply(data.delta);
  else {
    waiting = data.request;
    // Behind whatever is queued, so that only the newest of several is made.
    setTimeout(work);
  }
};
