/**
 * The brush of the Terrain and Biomes tabs. A press and drag paints along the
 * ground as one undo step; a ring on the ground shows where.
 */
import { PLANET, type HeightField, type Vec3, type ViewState } from "../contracts.ts";
import { Overlay, Shape } from "../editor/overlay.ts";
import { pickGround } from "../editor/pick.ts";
import type { PlantForm } from "../flora/index.ts";
import { normalize, rotate, type MVec3 } from "../nav/math.ts";
import { smoothstep, type Biome } from "../planet/biomes.ts";
import { CpuHeightField } from "../planet/index.ts";
import type { CanvasTool, EditHistory, ToolPointer } from "../studio/types.ts";
import type { PaintStore } from "./store.ts";
import { MAX_RADIUS, MIN_RADIUS, Stroke, type Brush } from "./stroke.ts";

export type TerrainMode = "raise" | "lower" | "smooth" | "flatten" | "mountain" | "warmer" | "colder";
/** What the Biomes tab paints; null is erasing, or the natural density. */
export type Cover =
  | { readonly kind: "biome"; readonly biome: Biome | null }
  | { readonly kind: "density"; readonly form: PlantForm; readonly value: number | null };
export type StrengthKey = TerrainMode | Cover["kind"];

/** Distance between the stamps of a drag, and stamps of one segment, at most. */
const SPACING = 0.25;
const MAX_SEGMENT = 64;
/** Milliseconds between the stamps of a brush held still. */
const REPEAT_MS = 100;
/** Milliseconds of stamping per frame; at least one stamp is made. */
const BUDGET_MS = 4;
/** Recent raising that the pointer looks through. */
const RECENT = 64;
/** Vertices of the rim and of the fade's ring: each costs a height per frame while painting. */
const RING_POINTS = [48, 32] as const;
const RADIUS_STEP = 1.25;
const RING = 0xffffffff;
const RING_SOFT = 0x80ffffff;

interface Raised {
  readonly centre: Vec3;
  readonly radius: number;
  readonly softness: number;
  amount: number;
}

/** A stamp yet to be made, with the settings of the moment it was drawn. */
interface Stamp {
  readonly centre: Vec3;
  readonly brush: Brush;
  readonly strength: number;
  readonly radius: number;
  readonly softness: number;
}

interface Gesture {
  readonly stroke: Stroke;
  /** Where the path has got to. */
  last: Vec3 | null;
  readonly path: Stamp[];
  stampedAt: number;
  released: boolean;
  /** The height to flatten towards. */
  height: number | null;
  /** What this stroke has added to the ground lately. */
  readonly raised: Raised[];
}

export interface BrushOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameLayout: GPUBindGroupLayout;
  canvas: HTMLCanvasElement;
  ui: HTMLElement;
  paint: PaintStore;
  /** The terrain as shown, with the features in it. */
  heightField: HeightField;
  history: EditHistory;
}

export class BrushTool implements CanvasTool {
  /** The tab showing, which says what is painted. */
  tab: "terrain" | "biomes" = "terrain";
  mode: TerrainMode = "raise";
  cover: Cover = { kind: "biome", biome: "temperateForest" };
  readonly strength: Record<StrengthKey, number> = {
    raise: 0.5, lower: 0.5, smooth: 0.5, flatten: 1, mountain: 1, warmer: 0.5, colder: 0.5, biome: 1, density: 1,
  };
  /** A mountain keeps a radius of its own: at a brush's size it would be a needle. */
  private readonly radii = { brush: 100, mountain: 4_000 };
  softness = 0.6;
  /** Null takes the height where a stroke starts. */
  flattenHeight: number | null = null;
  typedHeight = 100;
  mountainHeight = 1500;
  seed = 1;
  /** Why the last stamp did nothing. */
  message = "";
  /** Counts changes of the radius that the tabs have not made themselves. */
  resized = 0;

  private active = false;
  private readonly overlay: Overlay;
  private readonly ground: (dir: Vec3) => number;
  /** The ground the pointer meets: as shown, without what the stroke has just raised. */
  private readonly picked: HeightField;
  private gesture: Gesture | null = null;
  private pointer: { x: number; y: number } | null = null;
  private shift = false;
  private view: ViewState | null = null;
  /** Direction under the pointer. */
  private hit: Vec3 | null = null;
  /** Pointer and camera that `hit` was found with. */
  private readonly seen = new Float64Array(9);
  private stale = true;
  private readonly ring = new Float64Array((RING_POINTS[0] + RING_POINTS[1]) * 3);
  private ringStale = true;

  constructor(private readonly options: BrushOptions) {
    const { paint, heightField } = options;
    this.overlay = new Overlay(options.device, options.format, options.frameLayout);
    const bare = new CpuHeightField(PLANET.seed, undefined, paint);
    this.ground = (dir) => bare.heightAt(dir);
    this.picked = { heightAt: (dir) => heightField.heightAt(dir) - this.raisedAt(dir) };
    paint.onChange(() => (this.stale = this.ringStale = true));
  }

  start(): void {
    this.active = true;
    this.stale = this.ringStale = true;
  }

  stop(): void {
    this.cancel();
    this.pointer = this.hit = null;
    this.overlay.clear();
    this.options.canvas.style.cursor = "";
    this.active = false;
  }

  down(p: ToolPointer): void {
    this.cancel();
    this.move(p);
    this.gesture = {
      stroke: new Stroke(this.options.paint, this.ground),
      last: null, path: [], stampedAt: 0, released: false, height: null, raised: [],
    };
    // At once, so that a click needs no frame and lands where the ring shows.
    if (this.view) this.advance(this.view);
  }

  move({ x, y, shift }: ToolPointer): void {
    this.pointer = { x, y };
    this.shift = shift;
  }

  up(p: ToolPointer): void {
    this.move(p);
    const { gesture, view } = this;
    if (!gesture || gesture.released) return;
    // The last stretch, which no frame may have seen yet.
    if (view) {
      this.pick(view);
      if (this.hit) this.follow(gesture, this.hit);
    }
    gesture.released = true;
  }

  /** Makes the stamps still waiting, then records the stroke. */
  cancel(): void {
    const gesture = this.gesture;
    if (!gesture) return;
    for (const stamp of gesture.path) this.stamp(gesture, stamp);
    this.gesture = null;
    this.stale = true;
    const edit = gesture.stroke.end();
    if (edit) this.options.history.record(edit);
  }

  reset(): void {
    this.message = "";
    this.stale = this.ringStale = true;
  }

  leave(): void {
    if (this.gesture && !this.gesture.released) return;
    this.pointer = null;
    this.stale = true;
  }

  key(e: KeyboardEvent): boolean {
    if (e.code !== "BracketLeft" && e.code !== "BracketRight") return false;
    this.setRadius(e.code === "BracketLeft" ? this.radius / RADIUS_STEP : this.radius * RADIUS_STEP);
    this.resized++;
    return true;
  }

  private get placing(): boolean {
    return this.tab === "terrain" && this.mode === "mountain";
  }

  get radius(): number {
    return this.radii[this.placing ? "mountain" : "brush"];
  }

  setRadius(radius: number): void {
    this.radii[this.placing ? "mountain" : "brush"] = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, radius));
    this.ringStale = true;
  }

  setSoftness(softness: number): void {
    this.softness = softness;
    this.ringStale = true;
  }

  update(view: ViewState): void {
    this.view = view;
    this.options.canvas.style.cursor = "crosshair";
    this.advance(view);
    this.overlay.clear();
    if (this.hit && !this.options.ui.classList.contains("ui-hidden")) this.drawRing(view, this.hit);
  }

  /** Draws the ring over `output`; `depth` is the scene's, used to dim what the terrain hides. */
  draw(encoder: GPUCommandEncoder, output: GPUTextureView, depth: GPUTextureView, frameGroup: GPUBindGroup): void {
    if (!this.active) return;
    const { canvas } = this.options;
    this.overlay.draw(encoder, output, depth, frameGroup, canvas.width, canvas.height, canvas.width / Math.max(1, canvas.clientWidth));
  }

  /** Finds the ground under the pointer and paints as far as the stroke has come. */
  private advance(view: ViewState): void {
    this.pick(view);
    const gesture = this.gesture;
    if (!gesture) return;
    const now = performance.now();
    const { path } = gesture;
    if (this.hit && !gesture.released && path.length === 0) {
      this.follow(gesture, this.hit);
      const repeats = this.tab === "terrain" && (this.mode === "raise" || this.mode === "lower");
      if (repeats && path.length === 0 && now - gesture.stampedAt >= REPEAT_MS) this.queue(gesture, this.hit);
    }
    const { paint } = this.options;
    let made = 0;
    while (made < path.length && !paint.busy && (made === 0 || performance.now() - now < BUDGET_MS)) {
      this.stamp(gesture, path[made++]!);
      gesture.stampedAt = now;
    }
    path.splice(0, made);
    if (gesture.released && path.length === 0) this.cancel();
  }

  /** Draws the path on to `to`; a mountain takes one stamp only. */
  private follow(gesture: Gesture, to: Vec3): void {
    if (!gesture.last) this.queue(gesture, to);
    else if (!this.placing) this.extend(gesture, to);
  }

  /** Puts stamps along the way from the path's end to `to`. */
  private extend(gesture: Gesture, to: Vec3): void {
    const from = gesture.last!;
    const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) * PLANET.radius;
    const spacing = Math.max(SPACING * this.radius, length / MAX_SEGMENT);
    for (let at = spacing; at <= length; at += spacing) {
      const t = at / length;
      this.queue(gesture, normalize([
        from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t,
      ]));
    }
  }

  private queue(gesture: Gesture, centre: Vec3): void {
    const { radius, softness } = this;
    gesture.last = centre;
    gesture.path.push({ centre, radius, softness, ...this.brush(gesture, centre) });
  }

  private stamp(gesture: Gesture, { centre, brush, strength, radius, softness }: Stamp): void {
    if (!gesture.stroke.stamp(brush, centre, radius, strength, softness)) {
      this.message = "Paint memory is full: undo, or erase with a larger brush.";
      return;
    }
    this.message = "";
    if (brush.kind !== "raise") return;
    const { raised } = gesture;
    const last = raised[raised.length - 1];
    if (last && last.centre === centre && last.radius === radius && last.softness === softness) last.amount += strength;
    else if (raised.push({ centre, radius, softness, amount: strength }) > RECENT) raised.shift();
  }

  private brush(gesture: Gesture, centre: Vec3): { brush: Brush; strength: number } {
    if (this.tab === "biomes") {
      const { cover } = this;
      const strength = this.strength[cover.kind];
      // Shift turns paint into erase.
      if (!this.shift) return { brush: cover, strength };
      return { brush: cover.kind === "biome" ? { ...cover, biome: null } : { ...cover, value: null }, strength };
    }
    const { mode } = this;
    const strength = this.strength[mode];
    switch (mode) {
      case "raise":
      case "lower": {
        const sign = (mode === "lower") !== this.shift ? -1 : 1;
        return { brush: { kind: "raise" }, strength: sign * strength * Math.min(0.02 * this.radius, 200) };
      }
      case "warmer":
      case "colder":
        return { brush: { kind: "temperature" }, strength: (mode === "colder" ? -4 : 4) * strength };
      case "smooth": return { brush: { kind: "smooth" }, strength };
      case "flatten":
        gesture.height ??= this.flattenHeight ?? this.ground(centre);
        return { brush: { kind: "flatten", height: gesture.height }, strength };
      case "mountain": return { brush: { kind: "mountain", seed: this.seed }, strength: this.mountainHeight };
    }
  }

  private raisedAt(dir: Vec3): number {
    let sum = 0;
    for (const { centre, radius, softness, amount } of this.gesture?.raised ?? []) {
      const d = Math.hypot(dir[0] - centre[0], dir[1] - centre[1], dir[2] - centre[2]) * PLANET.radius;
      if (d < radius) sum += amount * (1 - smoothstep(1 - Math.max(0.01, softness), 1, d / radius));
    }
    return sum;
  }

  private pick(view: ViewState): void {
    const { pointer, seen } = this;
    if (!pointer) {
      this.hit = null;
      return;
    }
    // A still pointer over a still camera and unchanged ground keeps its hit.
    const p = view.surfacePos, q = view.orientation;
    if (
      !this.stale && seen[0] === pointer.x && seen[1] === pointer.y && seen[2] === p[0] && seen[3] === p[1]
      && seen[4] === p[2] && seen[5] === q[0] && seen[6] === q[1] && seen[7] === q[2] && seen[8] === q[3]
    ) return;
    this.stale = false;
    seen[0] = pointer.x; seen[1] = pointer.y;
    seen[2] = p[0]; seen[3] = p[1]; seen[4] = p[2];
    seen[5] = q[0]; seen[6] = q[1]; seen[7] = q[2]; seen[8] = q[3];
    const { clientWidth: width, clientHeight: height } = this.options.canvas;
    const focal = height / 2 / Math.tan(view.fovY / 2);
    const ray: MVec3 = normalize([(pointer.x - width / 2) / focal, (height / 2 - pointer.y) / focal, -1]);
    const hit = pickGround(this.picked, p, rotate(q, ray, ray));
    // A new direction is a new ring.
    if (hit) this.ringStale ||= !this.hit || hit[0] !== this.hit[0] || hit[1] !== this.hit[1] || hit[2] !== this.hit[2];
    this.hit = hit;
  }

  /** The brush's rim and, inside it, where its fade begins. */
  private drawRing(view: ViewState, centre: Vec3): void {
    const { ring, radius, softness } = this;
    if (this.ringStale) {
      this.ringStale = false;
      const [cx, cy, cz] = centre;
      const u = normalize(Math.abs(cz) > 0.9 ? [0, -cz, cy] : [-cy, cx, 0]);
      const v = [cy * u[2] - cz * u[1], cz * u[0] - cx * u[2], cx * u[1] - cy * u[0]];
      const field = this.options.heightField;
      const dir: MVec3 = [0, 0, 0];
      const lift = Math.max(0.3, radius * 0.003);
      let at = 0;
      for (const [n, points] of RING_POINTS.entries()) {
        const angle = (radius * (n === 0 ? 1 : 1 - softness)) / PLANET.radius;
        const c = Math.cos(angle), s = Math.sin(angle);
        for (let i = 0; i < points; i++) {
          const t = (i / points) * 2 * Math.PI;
          const a = Math.cos(t) * s, b = Math.sin(t) * s;
          dir[0] = cx * c + u[0] * a + v[0]! * b;
          dir[1] = cy * c + u[1] * a + v[1]! * b;
          dir[2] = cz * c + u[2] * a + v[2]! * b;
          const r = PLANET.radius + Math.max(field.heightAt(dir), field.waterAt?.(dir) ?? 0, 0) + lift;
          ring[at++] = dir[0] * r;
          ring[at++] = dir[1] * r;
          ring[at++] = dir[2] * r;
        }
      }
    }
    const [ex, ey, ez] = view.surfacePos;
    for (let n = 0; n < (softness < 1 ? 2 : 1); n++) {
      const first = n * RING_POINTS[0] * 3, points = RING_POINTS[n]!;
      for (let i = 0; i < points; i++) {
        const a = first + i * 3, b = first + ((i + 1) % points) * 3;
        this.overlay.add(
          ring[a]! - ex, ring[a + 1]! - ey, ring[a + 2]! - ez,
          ring[b]! - ex, ring[b + 1]! - ey, ring[b + 2]! - ez,
          n === 0 ? 1.5 : 1, Shape.Line, n === 0 ? RING : RING_SOFT,
        );
      }
    }
  }
}
