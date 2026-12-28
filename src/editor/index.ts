/**
 * Editing vector features directly in the 3D view, after section 6 and figure 13
 * of Bruneton and Neyret 2008, "Real-time rendering and editing of vector-based
 * terrains". The features rebuild what an edit changed; this module only picks,
 * edits and draws the control points. It is the canvas tool of the Features,
 * Roads and Towns tabs, each with its own kinds of feature. A town's outline is
 * edited like a lake's, but kept by the towns, which make their own undo steps.
 */
import { type HeightField, type Vec3, type ViewState } from "../contracts.ts";
import { normalize, quatConjugate, rotate, scale, type MQuat, type MVec3 } from "../nav/math.ts";
import type { Body } from "../bodies/body.ts";
import type { PaintStore } from "../paint/store.ts";
import { joinRoads } from "../roads/join.ts";
import { PRESETS, totalWidth, type RoadProfile } from "../roads/profile.ts";
import { ROAD_TOOLS, RoadsTab, type RoadControls, type RoadState, type RoadTool } from "../roads/tab.ts";
import type { CanvasTool, EditHistory, ToolPointer } from "../studio/types.ts";
import type { Towns } from "../towns/index.ts";
import { randomSeed, TOWN_TOOLS, TownsTab, type TownChoices, type TownControls, type TownState, type TownTool } from "../towns/tab.ts";
import { GROWTH_PRESETS, GROWTH_TREES, isField, RURAL, type Town, type TownDraft } from "../towns/types.ts";
import type {
  CurveKind, FeatureId, ResolvedArea, ResolvedCurve, VectorFeatures, VectorRegion,
} from "../vector/types.ts";
import { FeatureEdits, type AreaShape, type CurveShape, type Op } from "./history.ts";
import { Overlay, Shape } from "./overlay.ts";
import { pickGround } from "./pick.ts";
import { bezier, jointOf, merge, mirrored, pieceCount, shifted, smooth, span, split, through } from "./spline.ts";
import { FeaturesTab, TOOLS, type FeatureControls, type FeatureState, type Tool } from "./tab.ts";

/** Grab distances, CSS pixels. */
const POINT_GRAB = 10;
const CURVE_GRAB = 8;
const DRAG_START = 3;
const DOUBLE_CLICK_MS = 350;
const DOUBLE_CLICK_PX = 6;
/** Handles closer than this to their joint on screen would only cover it. */
const HANDLE_CLUTTER = 10;
/** A handle beyond the screen is shown this far inside it, where its arm leaves. */
const HANDLE_MARGIN = 16;
/** Feature search radius: a share of the height above ground, within limits. */
const REACH_PER_HEIGHT = 3;
const REACH_MIN = 1_500;
const REACH_MAX = 400_000;
/** Features smaller than this on screen, in radius, show no line, or no nodes: thousands are in reach from orbit. */
const LINE_MIN_PX = 8;
const NODES_MIN_PX = 40;
/** Joints and handles of features not in hand show where their pieces are at least this long on screen. */
const PIECE_MIN_PX = 60;
/** Lines and points sit this far above their surface. */
const LIFT = 0.5;
/**
 * Marks are drawn at full size from FULL_AT metres away and at SMALLEST of it
 * from SMALLEST_AT, so that close up the road stays visible under them. What
 * takes a click does not shrink.
 */
const SMALLEST = 0.5;
const SMALLEST_AT = 5;
const FULL_AT = 400;
/** The share of its full size a mark at this camera-relative place is drawn at. */
function markScale(x: number, y: number, z: number): number {
  const t = Math.max(0, Math.min(1, Math.log(Math.hypot(x, y, z) / SMALLEST_AT) / Math.log(FULL_AT / SMALLEST_AT)));
  return SMALLEST + (1 - SMALLEST) * t * t * (3 - 2 * t);
}
const PREVIEW_STEPS = 24;
/** Metres of a town's outline between two looks at the ground, at most about. */
const OUTLINE_STEP = 24;
/** The bank a road of this width gets unless one is chosen. */
const bankFor = (width: number): number => Math.max(6, width / 4);

// 0xAABBGGRR.
const LINE_COLORS = { river: 0xffffc850, road: 0xff3c96ff, lake: 0xffffb496, island: 0xff8cd7eb, town: 0xffd0a0ff };
const STEM = 0xa0ffffff;
const NODE = 0xffff823c;
const HANDLE = 0xff64dc3c;
const HOVER = 0xff3ce6ff;
const SELECTED = 0xffffffff;

const TOOL_SETS = { features: TOOLS, roads: ROAD_TOOLS, towns: TOWN_TOOLS };

type FeatureKind = "curve" | "area" | "town";
type AnyTool = Tool | RoadTool | TownTool;
/** What can be picked. Only curves are open; areas and towns have closed outlines. */
type Item = ResolvedCurve | ResolvedArea | Town;

interface Ref {
  kind: FeatureKind;
  id: FeatureId;
  /** Index into the feature's spline, or null for the feature as a whole. */
  point: number | null;
}

interface Target extends Ref {
  x: number;
  y: number;
  /** The far end, for a line segment. */
  x2: number;
  y2: number;
}

/** A feature whose shape a drag changes, as it was before. */
interface Member {
  kind: FeatureKind;
  id: FeatureId;
  points: Vec3[];
  before: CurveShape | AreaShape | Pick<Town, "outline">;
  from?: FeatureId;
  to?: FeatureId;
}

interface Drag {
  members: Member[];
  /** What is dragged: a node, or a point of the first member. */
  node: FeatureId | null;
  index: number;
  origin: Vec3;
  /** Raw ground under the pointer at the start; the point moves as far as the pointer's ground does. */
  grab: Vec3;
  /** Handles that turn with the dragged one, to keep the joint smooth. */
  partners: { member: Member; index: number; joint: Vec3 }[];
  startX: number;
  startY: number;
  moved: boolean;
  /** Where the point was last put, so that a still pointer rebuilds nothing. */
  applied: { target: Vec3; alt: boolean } | null;
}

interface DraftPoint {
  dir: Vec3;
  node?: FeatureId;
}

interface Geometry {
  /** World positions of the polyline, three numbers per point. */
  line: Float64Array;
  /** Surface height at each joint of the spline. */
  joints: number[];
  /** Joints of a river that lie under the land. */
  under: boolean[];
}

export interface EditorOptions {
  device: GPUDevice;
  body: Body;
  format: GPUTextureFormat;
  frameLayout: GPUBindGroupLayout;
  canvas: HTMLCanvasElement;
  ui: HTMLElement;
  features: VectorFeatures;
  /** The terrain as shown, with the features in it. */
  heightField: HeightField;
  /** The painted terrain without features. */
  bare: HeightField;
  paint: PaintStore;
  history: EditHistory;
  towns: Towns;
}

export class Editor implements CanvasTool, FeatureControls, RoadControls, TownControls {
  private readonly body: Body;
  readonly tab = new FeaturesTab(this);
  readonly roadsTab = new RoadsTab(this);
  readonly townsTab = new TownsTab(this);
  /** Which tab's kinds are picked and drawn, and nothing else. */
  private kind: keyof typeof TOOL_SETS = "features";
  private readonly towns: Towns;
  private readonly features: VectorFeatures;
  private readonly field: HeightField;
  /** Terrain without features: dragging against it avoids a carve moving its own control point. */
  private readonly bare: HeightField;
  private readonly canvas: HTMLCanvasElement;
  private readonly ui: HTMLElement;
  private readonly overlay: Overlay;
  private readonly history: EditHistory;
  private readonly edits: FeatureEdits;

  private tool: AnyTool = "select";
  private readonly defaults = {
    river: { width: 30, bank: 20 },
    // A new road is as wide as its profile, which also gives its bank until one is chosen.
    road: { width: 0, bank: null as number | null },
    lake: { width: 0, bank: 30 },
    island: { width: 0, bank: 30 },
  };
  private roadProfile: RoadProfile = PRESETS["Two-lane"];
  private islandHeight = 2;
  /** What the next town is made with. */
  private townDraft: Omit<TownDraft, "outline"> = {
    layout: "growth", seed: randomSeed(), settings: GROWTH_PRESETS.Village, looks: RURAL, trees: GROWTH_TREES.Village,
  };
  /** What the tab last showed. */
  private shown: { tool: AnyTool; selected: Ref | null; version: number; towns: number } | null = null;
  private selected: Ref | null = null;
  private hovered: Ref | null = null;
  private drag: Drag | null = null;
  private draft: DraftPoint[] = [];
  /** Pointer position on the canvas, CSS pixels; null outside it. */
  private pointer: { x: number; y: number } | null = null;
  private alt = false;
  private lastDown = { time: 0, x: 0, y: 0 };

  private view: ViewState | null = null;
  private region: VectorRegion = { centre: [1, 0, 0], radius: REACH_MIN };
  private curves: readonly ResolvedCurve[] = [];
  private areas: readonly ResolvedArea[] = [];
  private nearTowns: readonly Town[] = [];
  private version = -1;
  private readonly geometry = new WeakMap<ResolvedCurve | ResolvedArea, Geometry>();
  /** Town outlines laid on the ground, which may move under them. */
  private outlines = new WeakMap<readonly Vec3[], Geometry>();
  private heights = new WeakMap<Vec3, number>();
  /** By feature, or by a town's outline. */
  private readonly spheres = new WeakMap<ResolvedCurve | ResolvedArea | readonly Vec3[], Float64Array>();
  private readonly points: Target[] = [];
  private readonly lines: Target[] = [];

  // Projection of the current frame.
  private width = 1;
  private height = 1;
  /** Pixels at the right that the panel lies over. */
  private covered = 0;
  private focal = 1;
  private readonly toCamera: MQuat = [0, 0, 0, 1];
  private readonly v: MVec3 = [0, 0, 0];

  constructor(options: EditorOptions) {
    this.body = options.body;
    this.features = options.features;
    this.field = options.heightField;
    this.bare = options.bare;
    this.canvas = options.canvas;
    this.ui = options.ui;
    this.overlay = new Overlay(options.device, options.format, options.frameLayout);
    this.history = options.history;
    this.towns = options.towns;
    this.edits = new FeatureEdits(options.features, options.towns, () => this.validate());
    options.towns.onMade((ops) => this.record(...ops));
  }

  /** This editor as the tool of one of its tabs. */
  toolFor(kind: "features" | "roads" | "towns"): CanvasTool {
    return {
      start: () => {
        this.kind = kind;
        this.start();
      },
      stop: () => this.stop(),
      down: (p) => this.down(p),
      click: (p) => this.press(p.x, p.y, p.time),
      move: (p) => this.move(p),
      up: (p) => this.up(p),
      cancel: () => this.cancel(),
      reset: () => this.reset(),
      leave: () => this.leave(),
      key: (event) => this.key(event),
      update: (view, covered) => this.update(view, covered),
      draw: (encoder, output, depth, frameGroup) => this.draw(encoder, output, depth, frameGroup),
    };
  }

  start(): void {
    this.shown = null;
    // The ground may have been painted in another tab.
    this.outlines = new WeakMap();
  }

  stop(): void {
    this.endDrag();
    this.setTool("select");
    this.selected = this.hovered = null;
    this.shown = null;
    this.pointer = null;
    this.points.length = this.lines.length = 0;
    this.overlay.clear();
    this.canvas.style.cursor = "";
  }

  /** Takes only a press on a point or a line; placing and deselecting wait for the click. */
  down(p: ToolPointer): boolean {
    this.move(p);
    if (this.tool !== "select" || !this.hit(p.x, p.y)) return false;
    this.press(p.x, p.y, p.time);
    return true;
  }

  move({ x, y, alt }: ToolPointer): void {
    this.pointer = { x, y };
    this.alt = alt;
  }

  up(p: ToolPointer): void {
    // A whole drag can fit between two frames.
    this.move(p);
    if (this.drag) this.moveDrag();
    this.endDrag();
  }

  cancel(): void {
    this.endDrag();
  }

  leave(): void {
    if (!this.drag) this.pointer = null;
  }

  key(e: KeyboardEvent): boolean {
    const tool = TOOL_SETS[this.kind].find((t) => t.key === e.code);
    if (e.code === "Escape") {
      if (this.draft.length > 0 || this.tool !== "select") this.setTool("select");
      else this.selected = null;
    } else if (tool) this.setTool(tool.id);
    else if (e.code === "Enter") this.finish();
    else if (e.code === "Delete" || e.code === "Backspace") {
      if (this.draft.length > 0) this.draft.pop();
      else this.delete(!e.shiftKey && this.selected?.point != null);
    } else return false;
    return true;
  }

  reset(): void {
    this.edits.forget();
    this.shown = null;
  }

  /** Call once per frame while active, after the camera has moved. */
  update(view: ViewState, covered: number): void {
    this.view = view;
    this.covered = covered;
    this.overlay.clear();
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.focal = this.height / 2 / Math.tan(view.fovY / 2);
    quatConjugate(view.orientation, this.toCamera);
    if (this.drag) this.moveDrag();

    this.gather();
    if (this.features.version !== this.version) {
      this.version = this.features.version;
      this.heights = new WeakMap();
      this.outlines = new WeakMap();
    }
    if (!this.drag) {
      this.hovered = this.pointer && this.tool === "select" ? this.hit(this.pointer.x, this.pointer.y) : null;
    }
    this.canvas.style.cursor = this.drag ? "grabbing" : this.hovered ? "grab" : this.tool === "select" ? "default" : "crosshair";
    this.points.length = 0;
    this.lines.length = 0;
    if (!this.ui.classList.contains("ui-hidden")) this.build();
  }

  /** Draws over `output`; `depth` is the scene's, used to dim what the terrain hides. */
  draw(encoder: GPUCommandEncoder, output: GPUTextureView, depth: GPUTextureView, frameGroup: GPUBindGroup): void {
    const { width, height } = this.canvas;
    this.overlay.draw(encoder, output, depth, frameGroup, width, height, width / Math.max(1, this.width));
  }

  setTool(tool: AnyTool): void {
    this.tool = tool;
    this.draft = [];
    if (tool !== "select") this.selected = this.hovered = null;
  }

  /** Point indices do not survive a change of shape, and features may be gone. */
  private validate(): void {
    this.gather();
    this.hovered = null;
    // A draft may hang on a node that the step removed.
    for (const point of this.draft) {
      if (point.node !== undefined && !this.features.node(point.node)) delete point.node;
    }
    if (this.selected) this.selected = this.find(this.selected) ? { ...this.selected, point: null } : null;
  }

  private gather(): void {
    const view = this.view;
    if (!view) return;
    const height = Math.max(0, view.altitudeGround ?? Infinity);
    this.region = {
      centre: normalize(view.surfacePos),
      radius: Math.min(REACH_MAX, REACH_MIN + REACH_PER_HEIGHT * height),
    };
    this.curves = this.features.curvesNear(this.region);
    this.areas = this.features.areasNear(this.region);
    this.nearTowns = this.towns.near(this.region);
  }

  private find(ref: Ref): Item | undefined {
    if (ref.kind === "town") return this.towns.get(ref.id);
    return ref.kind === "curve"
      ? this.curves.find((c) => c.curve.id === ref.id)
      : this.areas.find((a) => a.area.id === ref.id);
  }

  private position(node: FeatureId): Vec3 {
    return this.features.node(node)!.position;
  }

  private spline(item: Item): readonly Vec3[] {
    if ("outline" in item) return item.outline;
    if ("area" in item) return item.area.outline;
    return [this.position(item.curve.from), ...item.curve.controls, this.position(item.curve.to)];
  }

  // Picking.

  /** Terrain direction under a canvas position. */
  private ground(field: HeightField, x: number, y: number): MVec3 | null {
    const view = this.view!;
    const ray = normalize([(x - this.width / 2) / this.focal, (this.height / 2 - y) / this.focal, -1]);
    return pickGround(this.body, field, view.surfacePos, rotate(view.orientation, ray, ray));
  }

  /** The point or feature under the pointer; points win over lines, and the selection wins ties. */
  private hit(x: number, y: number): Ref | null {
    let best: Target | null = null;
    let bestDistance = POINT_GRAB;
    for (const p of this.points) {
      let d = Math.hypot(p.x - x, p.y - y);
      if (this.selected?.id === p.id && this.selected.kind === p.kind) d -= 2;
      if (d < bestDistance) {
        best = p;
        bestDistance = d;
      }
    }
    if (best) return { kind: best.kind, id: best.id, point: best.point };
    bestDistance = CURVE_GRAB;
    for (const s of this.lines) {
      const dx = s.x2 - s.x, dy = s.y2 - s.y;
      const t = Math.max(0, Math.min(1, ((x - s.x) * dx + (y - s.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(s.x + t * dx - x, s.y + t * dy - y);
      if (d < bestDistance) {
        best = s;
        bestDistance = d;
      }
    }
    return best && { kind: best.kind, id: best.id, point: null };
  }

  private press(x: number, y: number, time: number): void {
    const last = this.lastDown;
    const double = time - last.time < DOUBLE_CLICK_MS && Math.hypot(x - last.x, y - last.y) < DOUBLE_CLICK_PX;
    this.lastDown = { time: double ? 0 : time, x, y };
    if (this.tool !== "select") {
      if (double) this.finish();
      else this.place(x, y);
      return;
    }
    const hit = this.hit(x, y);
    this.selected = hit;
    if (!hit) return;
    if (hit.point !== null) this.startDrag(hit, hit.point, x, y);
    else if (double) this.insert(hit, x, y);
  }

  // Dragging.

  private member(item: Item): Member {
    const points = this.spline(item).slice();
    if ("outline" in item) return { kind: "town", id: item.id, points, before: { outline: item.outline } };
    if ("area" in item) {
      const { id, outline, bankWidth, island, height } = item.area;
      return { kind: "area", id, points, before: { outline, bankWidth, ...(island && { height: height ?? 2 }) } };
    }
    const { id, controls, width, footprintWidth, profile, from, to } = item.curve;
    return { kind: "curve", id, points, before: { controls, width, footprintWidth, profile }, from, to };
  }

  private startDrag(ref: Ref, index: number, x: number, y: number): void {
    const item = this.find(ref);
    const grab = this.ground(this.bare, x, y);
    if (!item || !grab) return;
    const first = this.member(item);
    const count = first.points.length;
    const joint = jointOf(index, count);
    const closed = first.kind !== "curve";
    const jointNode = closed ? null : joint === 0 ? first.from! : joint === count - 1 ? first.to! : null;
    const members = jointNode === null ? [first] : this.features.curvesAt(jointNode).map((c) => this.member(c));
    const own = members.find((m) => m.id === first.id)!;
    members.splice(members.indexOf(own), 1);
    members.unshift(own);

    const origin = own.points[index]!;
    const partners: Drag["partners"] = [];
    if (index !== joint) {
      const at = own.points[joint]!;
      for (const member of members) {
        const n = member.points.length;
        const handles = jointNode === null
          ? [(2 * joint - index + n) % n]
          : [...(member.from === jointNode ? [1] : []), ...(member.to === jointNode ? [n - 2] : [])];
        for (const i of handles) {
          if (member === own && i === index) continue;
          // An open spline's ends have a single handle.
          if (jointNode === null && Math.abs(i - joint) > 1 && !(closed && joint === 0)) continue;
          if (smooth(at, origin, member.points[i]!)) partners.push({ member, index: i, joint: at });
        }
      }
    }
    this.drag = {
      members, node: index === joint ? jointNode : null, index, origin, grab, partners,
      startX: x, startY: y, moved: false, applied: null,
    };
  }

  private moveDrag(): void {
    const drag = this.drag!;
    const { x, y } = this.pointer!;
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) < DRAG_START) return;
    const ground = this.ground(this.bare, x, y);
    if (!ground) return;
    drag.moved = true;
    const target = shifted(drag.origin, drag.grab, ground);
    // A centimetre on the ground.
    if (drag.applied && drag.applied.alt === this.alt && span(target, drag.applied.target) < 0.01 / this.body.radius) return;
    drag.applied = { target, alt: this.alt };
    // The node and every member move as one change, so the network is solved once.
    this.features.batch(() => this.reshapeDrag(drag, target));
  }

  private reshapeDrag(drag: Drag, target: Vec3): void {
    const { members, node, index, origin } = drag;
    const shapes = new Map<Member, Vec3[]>(members.map((m) => [m, m.points.slice()]));
    const own = shapes.get(members[0]!)!;

    if (node !== null) {
      this.features.moveNode(node, target);
      for (const member of members) {
        const points = shapes.get(member)!;
        const n = points.length;
        for (const [end, handle, id] of [[0, 1, member.from], [n - 1, n - 2, member.to]] as const) {
          if (id !== node) continue;
          points[handle] = shifted(member.points[handle]!, origin, target);
          points[end] = target;
        }
      }
    } else {
      own[index] = target;
      if (index % 3 === 0) {
        for (const i of [(index + own.length - 1) % own.length, (index + 1) % own.length]) {
          own[i] = shifted(members[0]!.points[i]!, origin, target);
        }
      } else if (!this.alt) {
        for (const { member, index: i, joint } of drag.partners) {
          shapes.get(member)![i] = mirrored(joint, target, span(member.points[i]!, joint));
        }
      }
    }
    for (const member of members) this.setPoints(member, shapes.get(member)!);
  }

  private setPoints(member: Member, points: Vec3[]): void {
    if (member.kind === "town") this.towns.change(member.id, { outline: points });
    else if (member.kind === "area") this.features.updateArea(member.id, { outline: points });
    else this.features.updateCurve(member.id, { controls: points.slice(1, -1) });
  }

  private endDrag(): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag?.moved) return;
    const ops: Op[] = [];
    if (drag.node !== null) ops.push({ type: "node", id: drag.node, before: drag.origin, after: this.position(drag.node) });
    this.gather();
    for (const member of drag.members) {
      // A town is dragged alone, and its undo steps come from the towns.
      if (member.kind === "town") return;
      const item = this.find({ kind: member.kind, id: member.id, point: null });
      if (!item) continue;
      const after = this.member(item).before;
      ops.push({ type: member.kind, id: member.id, before: member.before, after } as Op);
    }
    const moved = drag.members.filter((m) => m.kind === "curve").map((m) => m.id);
    this.record(...ops, ...this.join(moved));
  }

  /** Joins these roads to whatever they now meet; the steps belong to the edit that moved them. */
  private join(ids: readonly FeatureId[]): Op[] {
    this.gather();
    const ops: Op[] = joinRoads(this.body.radius, this.features, this.curves.filter((c) => ids.includes(c.curve.id)).map((c) => c.curve));
    if (ops.length > 0) this.validate();
    return ops;
  }

  // Creating, inserting and deleting.

  private place(x: number, y: number): void {
    const tool = this.tool as Exclude<AnyTool, "select">;
    const last = this.draft.at(-1);
    if (tool === "river" || tool === "road") {
      const node = this.nodeAt(x, y, tool);
      if (node !== undefined) {
        if (node === last?.node) return;
        this.draft.push({ dir: this.position(node), node });
        // Dropping onto an existing node joins the curve there and completes it.
        if (this.draft.length > 1) this.finish();
        return;
      }
    } else if (this.draft.length > 2) {
      const start = this.screenOf(this.draft[0]!.dir);
      if (start && Math.hypot(start[0] - x, start[1] - y) < POINT_GRAB) {
        this.finish();
        return;
      }
    }
    const dir = this.ground(this.field, x, y);
    // Twice on one spot would make a piece of no length, which has no direction.
    if (dir && !(last && span(dir, last.dir) * this.body.radius < 1)) this.draft.push({ dir });
  }

  private nodeAt(x: number, y: number, kind: CurveKind): FeatureId | undefined {
    for (const p of this.points) {
      if (p.kind !== "curve" || Math.hypot(p.x - x, p.y - y) >= POINT_GRAB) continue;
      const item = this.find(p) as ResolvedCurve | undefined;
      if (item?.curve.kind !== kind) continue;
      if (p.point === 0) return item.curve.from;
      if (p.point === item.curve.controls.length + 1) return item.curve.to;
    }
    return undefined;
  }

  private finish(): void {
    const tool = this.tool;
    if (tool === "select") return;
    const draft = this.draft;
    const curve = tool === "river" || tool === "road";
    if (draft.length < (curve ? 2 : 3)) return;
    const points = through(draft.map((p) => p.dir), !curve);
    if (tool === "town") {
      const id = this.towns.create({ ...this.townDraft, outline: points });
      this.townDraft = { ...this.townDraft, seed: randomSeed() };
      this.setTool("select");
      this.selected = { kind: "town", id, point: null };
      return;
    }
    const profile = tool === "road" ? this.roadProfile : undefined;
    const width = profile ? totalWidth(profile) : this.defaults[tool].width;
    const bank = this.defaults[tool].bank ?? bankFor(width);
    let selected: Ref | null;

    if (curve) {
      const first = draft[0]!, last = draft.at(-1)!;
      // Continue an existing curve smoothly where the new one meets just one.
      for (const [node, end, handle] of [[first.node, 0, 1], [last.node, points.length - 1, points.length - 2]] as const) {
        if (node === undefined) continue;
        const others = this.features.curvesAt(node);
        if (others.length !== 1) continue;
        const other = others[0]!.curve;
        const theirs = other.from === node ? other.controls[0]! : other.controls.at(-1)!;
        points[handle] = mirrored(points[end]!, theirs, span(points[handle]!, points[end]!));
      }
      const data = {
        kind: tool,
        from: first.node ?? this.features.addNode(first.dir),
        to: last.node ?? this.features.addNode(last.dir),
        controls: points.slice(1, -1),
        width,
        footprintWidth: width + 2 * bank,
        ...(profile && { profile }),
      };
      const id = this.features.addCurve(data);
      const joins = joinRoads(this.body.radius, this.features, [{ id, ...data }]);
      this.record({ type: "addCurve", curve: { id, ...data }, start: first.dir, end: last.dir }, ...joins);
      // A road that was split at a junction is left unselected.
      selected = joins.some((s) => s.type === "removeCurve" && s.curve.id === id) ? null : { kind: "curve", id, point: null };
    } else {
      const island = tool === "island";
      const data = { outline: points, island, bankWidth: bank, ...(island && { height: this.islandHeight }) };
      const id = this.features.addArea(data);
      this.record({ type: "addArea", area: { id, ...data } });
      selected = { kind: "area", id, point: null };
    }
    this.setTool("select");
    this.selected = selected;
  }

  /** Adds a joint where a curve was double-clicked, keeping its shape. */
  private insert(ref: Ref, x: number, y: number): void {
    const item = this.find(ref);
    const at = this.ground(this.field, x, y);
    if (!item || !at) return;
    const member = this.member(item);
    const probe: MVec3 = [0, 0, 0];
    let piece = 0, t = 0.5, nearest = Infinity;
    for (let i = 0; i < pieceCount(member.points, member.kind !== "curve"); i++) {
      for (let j = 1; j < 100; j++) {
        const d = span(bezier(member.points, i, j / 100, probe), at);
        if (d < nearest) [piece, t, nearest] = [i, j / 100, d];
      }
    }
    this.reshape(member, split(member.points, piece, t));
    this.selected = { ...ref, point: 3 * piece + 3 };
  }

  private reshape(member: Member, points: Vec3[]): void {
    this.setPoints(member, points);
    if (member.kind === "town") return;
    const after = member.kind === "area" ? { outline: points } : { controls: points.slice(1, -1) };
    this.record({ type: member.kind, id: member.id, before: member.before, after: { ...member.before, ...after } } as Op);
  }

  delete(pointOnly: boolean): void {
    this.endDrag();
    this.gather();
    const ref = this.selected;
    const item = ref && this.find(ref);
    if (!item) return;
    if (!pointOnly || ref.point === null) {
      this.discard(item);
      return;
    }
    const member = this.member(item);
    const count = member.points.length;
    const joint = jointOf(ref.point, count);
    const closed = member.kind !== "curve";
    const pieces = pieceCount(member.points, closed);

    if (closed ? pieces > 2 : joint > 0 && joint < count - 1) {
      this.reshape(member, merge(member.points, joint, closed));
    } else if (!closed && this.features.curvesAt(joint === 0 ? member.from! : member.to!).length > 1) {
      // Removing a junction would leave the other curves loose.
      return;
    } else if (!closed && pieces > 1) {
      // Deleting an end drops its piece, which needs a new node, so the curve is replaced.
      const { curve } = item as ResolvedCurve;
      const points = joint === 0 ? member.points.slice(3) : member.points.slice(0, -3);
      const start = points[0]!, end = points.at(-1)!;
      const data = {
        kind: curve.kind,
        from: joint === 0 ? this.features.addNode(start) : curve.from,
        to: joint === 0 ? curve.to : this.features.addNode(end),
        controls: points.slice(1, -1),
        width: curve.width,
        footprintWidth: curve.footprintWidth,
        ...(curve.profile && { profile: curve.profile }),
      };
      const removal = this.removeFeature(item as ResolvedCurve);
      const id = this.features.addCurve(data);
      this.record(removal, { type: "addCurve", curve: { id, ...data }, start, end });
      this.selected = { kind: "curve", id, point: null };
      return;
    } else {
      this.discard(item);
      return;
    }
    this.selected = { ...ref, point: null };
  }

  /** Removes the whole of what is selected. */
  private discard(item: Item): void {
    if ("outline" in item) this.towns.remove(item.id);
    else this.record(this.removeFeature(item));
    this.selected = null;
  }

  private removeFeature(item: ResolvedCurve | ResolvedArea): Op {
    if ("area" in item) {
      this.features.remove(item.area.id);
      return { type: "removeArea", area: item.area };
    }
    const { curve } = item;
    const op: Op = { type: "removeCurve", curve, start: this.position(curve.from), end: this.position(curve.to) };
    this.features.remove(curve.id);
    return op;
  }

  resize({ width, bankWidth, height }: { width?: number; bankWidth?: number; height?: number }): void {
    this.shown = null;
    if (this.tool !== "select") {
      const d = this.defaults[this.tool as Exclude<Tool | RoadTool, "select">];
      d.width = width ?? d.width;
      d.bank = bankWidth ?? d.bank;
      this.islandHeight = height ?? this.islandHeight;
      return;
    }
    this.gather();
    const item = this.selected && this.find(this.selected);
    if (!item || "outline" in item) return;
    const member = this.member(item);
    let after: CurveShape | AreaShape;
    if ("area" in item) {
      const change = { ...(bankWidth !== undefined && { bankWidth }), ...(height !== undefined && { height }) };
      after = { ...(member.before as AreaShape), ...change };
      this.features.updateArea(member.id, change);
    } else {
      const next = width ?? item.curve.width;
      const sides = bankWidth ?? (item.curve.footprintWidth - item.curve.width) / 2;
      after = { ...(member.before as CurveShape), width: next, footprintWidth: next + 2 * sides };
      this.features.updateCurve(member.id, { width: next, footprintWidth: next + 2 * sides });
    }
    this.record({ type: member.kind, id: member.id, before: member.before, after } as Op);
  }

  setProfile(profile: RoadProfile): void {
    this.shown = null;
    this.gather();
    const item = this.selected && this.find(this.selected);
    if (!item || !("curve" in item)) {
      this.roadProfile = profile;
      return;
    }
    const member = this.member(item);
    const width = totalWidth(profile);
    const sides = (item.curve.footprintWidth - item.curve.width) / 2;
    // A bank that was never chosen keeps fitting the width.
    const bank = Math.abs(sides - bankFor(item.curve.width)) < 0.01 ? bankFor(width) : sides;
    const after = { ...(member.before as CurveShape), profile, width, footprintWidth: width + 2 * bank };
    this.features.updateCurve(member.id, after);
    this.record({ type: "curve", id: member.id, before: member.before as CurveShape, after });
  }

  takeRoadState(): RoadState | null {
    if (!this.changedSinceShown()) return null;
    const tool: RoadTool = this.tool === "road" ? "road" : "select";
    const state: RoadState = {
      tool, type: "New road", profile: this.roadProfile,
      bankWidth: tool === "road" ? this.defaults.road.bank ?? bankFor(totalWidth(this.roadProfile)) : null,
      canDelete: false, canDeletePoint: false,
    };
    const item = this.selected && this.find(this.selected);
    if (!item || !("curve" in item)) return state;
    state.type = "Selected road";
    state.profile = item.curve.profile!;
    state.bankWidth = (item.curve.footprintWidth - item.curve.width) / 2;
    state.canDelete = true;
    state.canDeletePoint = this.selected!.point !== null;
    return state;
  }

  setTown(change: Partial<TownChoices>): void {
    this.shown = null;
    if (this.selected?.kind === "town") this.towns.change(this.selected.id, change);
    else this.townDraft = { ...this.townDraft, ...change };
  }

  takeTownState(): TownState | null {
    if (!this.changedSinceShown()) return null;
    const { selected } = this;
    const town = selected?.kind === "town" ? this.towns.get(selected.id) : undefined;
    const { layout, seed, settings, looks, trees } = town ?? this.townDraft;
    return {
      tool: this.tool === "town" ? "town" : "select",
      layout, seed, settings, looks, trees,
      made: town
        ? {
          buildings: town.lots.length,
          houses: town.lots.filter((l) => l.kind === "row" || l.kind === "house" || l.kind === "large").length,
          fields: town.plots.filter((p) => isField(p.kind)).length,
          ...this.towns.status(town.id),
        }
        : null,
      canDeletePoint: town !== undefined && selected!.point !== null,
    };
  }

  private changedSinceShown(): boolean {
    const { tool, selected } = this;
    const { version } = this.features;
    const towns = this.towns.version;
    const shown = this.shown;
    if (shown && shown.tool === tool && shown.selected === selected && shown.version === version && shown.towns === towns) return false;
    this.shown = { tool, selected, version, towns };
    return true;
  }

  private record(...ops: Op[]): void {
    this.history.record(this.edits.step(ops));
  }

  takeState(): FeatureState | null {
    if (!this.changedSinceShown()) return null;
    const { selected } = this;
    const tool = this.tool as Tool;

    const state: FeatureState = {
      tool, type: "Nothing selected", width: null, bankWidth: null, height: null, flow: null,
      canDelete: false, canDeletePoint: false,
    };
    if (tool !== "select") {
      const d = this.defaults[tool];
      state.type = `New ${tool}`;
      if (tool === "river") state.width = d.width;
      // An island's shore follows from its height.
      if (tool === "island") state.height = this.islandHeight;
      else state.bankWidth = d.bank;
      return state;
    }
    const item = selected && this.find(selected);
    if (!item || "outline" in item) return state;
    state.canDelete = true;
    state.canDeletePoint = selected.point !== null;
    if ("area" in item) {
      state.type = item.area.island ? "Island" : "Lake";
      if (item.area.island) state.height = item.area.height ?? 2;
      else state.bankWidth = item.area.bankWidth;
    } else {
      state.type = "River";
      state.width = item.curve.width;
      state.bankWidth = (item.curve.footprintWidth - item.curve.width) / 2;
      state.flow = item.flow;
    }
    return state;
  }

  // Drawing.

  /** A town has no level of its own: its outline lies on the ground, looked at again only when either changes. */
  private outlineGeometry(outline: readonly Vec3[]): Geometry {
    let geometry = this.outlines.get(outline);
    if (geometry) return geometry;
    const { radius } = this.body;
    const line: number[] = [];
    const joints: number[] = [];
    const probe: MVec3 = [0, 0, 0];
    for (let piece = 0; 3 * piece < outline.length; piece++) {
      const a = outline[3 * piece]!, b = outline[3 * piece + 1]!, c = outline[3 * piece + 2]!;
      const d = outline[(3 * piece + 3) % outline.length]!;
      joints.push(Math.max(0, this.field.heightAt(a)));
      const steps = Math.max(1, Math.ceil(((span(a, b) + span(b, c) + span(c, d)) * radius) / OUTLINE_STEP));
      for (let k = 0; k < steps; k++) {
        const dir = bezier(outline, piece, k / steps, probe);
        const r = radius + Math.max(0, this.field.heightAt(dir)) + LIFT;
        line.push(dir[0] * r, dir[1] * r, dir[2] * r);
      }
    }
    geometry = { line: new Float64Array(line), joints, under: [] };
    this.outlines.set(outline, geometry);
    return geometry;
  }

  private geometryOf(item: Item): Geometry {
    if ("outline" in item) return this.outlineGeometry(item.outline);
    let geometry = this.geometry.get(item);
    if (geometry) return geometry;
    const points = item.points;
    const line = new Float64Array(points.length * 3);
    points.forEach((p, i) => {
      const r = this.body.radius + ("area" in item ? item.z : item.z[i]!) + LIFT;
      line[3 * i] = p[0] * r;
      line[3 * i + 1] = p[1] * r;
      line[3 * i + 2] = p[2] * r;
    });
    const spline = this.spline(item);
    const joints: number[] = [];
    const under: boolean[] = [];
    for (let j = 0; j < spline.length; j += 3) {
      if ("area" in item) {
        joints.push(item.z);
        continue;
      }
      let nearest = Infinity, at = 0;
      points.forEach((p, i) => {
        const d = span(p, spline[j]!);
        if (d < nearest) [nearest, at] = [d, i];
      });
      joints.push(item.z[at]!);
      under.push(item.buried?.[at] === 1);
    }
    geometry = { line, joints, under };
    this.geometry.set(item, geometry);
    return geometry;
  }

  /** Writes the camera-relative position into `this.v` and returns canvas pixels, or null behind the camera. */
  private project(x: number, y: number, z: number): [number, number] | null {
    const camera = this.view!.surfacePos;
    this.v[0] = x - camera[0];
    this.v[1] = y - camera[1];
    this.v[2] = z - camera[2];
    const c = rotate(this.toCamera, this.v);
    if (c[2] > -0.2) return null;
    return [this.width / 2 + (c[0] / -c[2]) * this.focal, this.height / 2 - (c[1] / -c[2]) * this.focal];
  }

  private screenOf(dir: Vec3): [number, number] | null {
    const p = scale(dir, this.body.radius + this.heightOf(dir));
    return this.project(p[0], p[1], p[2]);
  }

  private heightOf(dir: Vec3): number {
    let h = this.heights.get(dir);
    if (h === undefined) {
      h = Math.max(0, this.field.heightAt(dir)) + LIFT;
      this.heights.set(dir, h);
    }
    return h;
  }

  private is(ref: Ref | null, kind: FeatureKind, id: FeatureId): boolean {
    return ref?.kind === kind && ref.id === id;
  }

  /** Radius on screen, pixels, of the sphere around a feature; 0 where it is off screen or too small for a line. */
  private screenSize(item: Item): number {
    const key = "outline" in item ? item.outline : item;
    let s = this.spheres.get(key);
    if (!s) {
      s = new Float64Array(4);
      const points = "outline" in item ? item.outline : item.points;
      for (const p of points) for (let c = 0; c < 3; c++) s[c]! += (p[c]! * this.body.radius) / points.length;
      for (const p of points) {
        s[3] = Math.max(s[3]!, Math.hypot(p[0] * this.body.radius - s[0]!, p[1] * this.body.radius - s[1]!, p[2] * this.body.radius - s[2]!));
      }
      this.spheres.set(key, s);
    }
    // Most features in reach are too small to show: reject those before turning anything into the camera.
    const camera = this.view!.surfacePos;
    const distance = Math.hypot(s[0]! - camera[0], s[1]! - camera[1], s[2]! - camera[2]);
    const size = (this.focal * s[3]!) / Math.max(distance, s[3]!, 1);
    if (size < LINE_MIN_PX) return 0;
    this.project(s[0]!, s[1]!, s[2]!);
    // Heights are left out of the sphere, so allow for them here.
    const [x, y, z] = this.v;
    const radius = s[3]! + this.body.maxHeight;
    const ahead = -z;
    if (ahead < -radius) return 0;
    if (ahead > radius) {
      const reach = radius / ahead;
      if (Math.abs(x) / ahead - reach > this.width / 2 / this.focal) return 0;
      if (Math.abs(y) / ahead - reach > this.height / 2 / this.focal) return 0;
    }
    return size;
  }

  private build(): void {
    const shown: [Item, FeatureKind, FeatureId, number, number][] = [];
    const show = (item: Item, kind: FeatureKind, id: FeatureId, color: number): void => {
      // A lake under the land is out of reach, unless already in hand.
      if ("area" in item && item.buried && !this.is(this.selected, kind, id)) return;
      const active = this.is(this.selected, kind, id) || this.is(this.hovered, kind, id);
      const size = active ? Infinity : this.screenSize(item);
      if (size >= LINE_MIN_PX) shown.push([item, kind, id, color, size]);
    };
    if (this.kind === "towns") {
      for (const town of this.nearTowns) show(town, "town", town.id, LINE_COLORS.town);
    } else {
      const roads = this.kind === "roads";
      for (const item of this.curves) {
        if ((item.curve.kind === "road") === roads) show(item, "curve", item.curve.id, LINE_COLORS[item.curve.kind]);
      }
      if (!roads) for (const item of this.areas) show(item, "area", item.area.id, LINE_COLORS[item.area.island ? "island" : "lake"]);
    }
    // Lines first, so that points lie on top of them.
    for (const [item, kind, id, color] of shown) this.buildLine(item, kind, id, color, kind !== "curve");
    for (const [item, kind, id, , size] of shown) if (size >= NODES_MIN_PX) this.buildPoints(item, kind, id, size);
    if (this.draft.length > 0 || this.tool !== "select") this.buildDraft();
  }

  private buildLine(item: Item, kind: FeatureKind, id: FeatureId, color: number, closed: boolean): void {
    const { line } = this.geometryOf(item);
    const n = line.length / 3;
    const active = this.is(this.selected, kind, id) ? SELECTED : this.is(this.hovered, kind, id) ? HOVER : null;
    let ax = 0, ay = 0, az = 0;
    let from: [number, number] | null = null;
    // Where a river runs under the land it is neither drawn nor picked, unless in hand.
    const buried = "curve" in item && !this.is(this.selected, kind, id) ? item.buried : undefined;
    let open = false;
    for (let k = 0; k < n + Number(closed); k++) {
      if (buried?.[k]) {
        open = false;
        continue;
      }
      const i = (k % n) * 3;
      const to = this.project(line[i]!, line[i + 1]!, line[i + 2]!);
      // Points closer than a few pixels add nothing.
      if (open && k < n - 1 && !buried?.[k + 1] && from && to && Math.hypot(to[0] - from[0], to[1] - from[1]) < 4) continue;
      const [bx, by, bz] = this.v;
      if (open && (from || to)) {
        const size = markScale((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
        this.overlay.add(ax, ay, az, bx, by, bz, size * (active === null ? 1.5 : 2.5), Shape.Line, active ?? color);
        if (from && to) this.lines.push({ kind, id, point: null, x: from[0], y: from[1], x2: to[0], y2: to[1] });
      }
      ax = bx;
      ay = by;
      az = bz;
      from = to;
      open = true;
    }
  }

  private buildPoints(item: Item, kind: FeatureKind, id: FeatureId, size: number): void {
    const points = this.spline(item);
    const count = points.length;
    const { joints, under } = this.geometryOf(item);
    const chosen = this.is(this.selected, kind, id);
    const active = chosen || this.is(this.hovered, kind, id);

    const detail = active || (2 * size) / pieceCount(points, kind !== "curve") >= PIECE_MIN_PX;

    for (let j = 0; j < count; j += 3) {
      const node = kind === "curve" && (j === 0 || j === count - 1);
      if (!node && (!detail || (!chosen && under[j / 3]))) continue;
      const joint = points[j]!;
      const z = joints[j / 3]! + LIFT;
      const r = this.body.radius + z;
      const jx = joint[0] * r, jy = joint[1] * r, jz = joint[2] * r;
      const centre = this.project(jx, jy, jz);
      const [ox, oy, oz] = this.v;

      for (const i of [j === 0 && kind !== "curve" ? count - 1 : j - 1, j + 1]) {
        if (!detail || i < 0 || i >= count || !centre) continue;
        const handle = points[i]!;
        // Finding the ground is costly, so only the feature in hand follows it; the rest take the joint's height.
        const hr = this.body.radius + (active ? Math.max(z, this.heightOf(handle)) : z);
        let at = this.project(handle[0] * hr, handle[1] * hr, handle[2] * hr);
        let [hx, hy, hz] = this.v;
        let radius = 4.5, shape = Shape.Disc;
        // An arm that runs off screen or behind the camera gets a hollow mark where it leaves, which
        // drags the handle by as much as it is dragged itself.
        if (this.onScreen(centre) && !(at && this.onScreen(at))) {
          const t = this.leaves(ox, oy, oz, hx, hy, hz);
          [hx, hy, hz] = [ox + (hx - ox) * t, oy + (hy - oy) * t, oz + (hz - oz) * t];
          const camera = this.view!.surfacePos;
          at = this.project(camera[0] + hx, camera[1] + hy, camera[2] + hz);
          radius = 7;
          shape = Shape.Ring;
        }
        if (!at || Math.hypot(at[0] - centre[0], at[1] - centre[1]) < HANDLE_CLUTTER) continue;
        this.overlay.add(ox, oy, oz, hx, hy, hz, 0.75 * markScale((ox + hx) / 2, (oy + hy) / 2, (oz + hz) / 2), Shape.Line, STEM);
        this.point(kind, id, i, at, hx, hy, hz, radius, shape, HANDLE);
      }
      if (!centre) continue;
      this.point(kind, id, j, centre, ox, oy, oz, node ? 6 : 5.5, node ? Shape.Square : Shape.Disc, NODE);
    }
  }

  /** Whether canvas pixels lie inside the margin that handles keep to. */
  private onScreen([x, y]: readonly [number, number]): boolean {
    const m = HANDLE_MARGIN - 0.5;
    return x >= m && y >= m && x <= this.width - this.covered - m && y <= this.height - m;
  }

  /** How far along the way from one camera-relative place, on screen, to another stays on screen. */
  private leaves(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const a = rotate(this.toCamera, [ax, ay, az]), b = rotate(this.toCamera, [bx, by, bz]);
    const left = (this.width / 2 - HANDLE_MARGIN) / this.focal, right = left - this.covered / this.focal;
    const up = (this.height / 2 - HANDLE_MARGIN) / this.focal;
    let t = 1;
    // Each side of the view, and the near plane, as a sum that is positive beyond it.
    for (const [x, y, z, w] of [[1, 0, right, 0], [-1, 0, left, 0], [0, 1, up, 0], [0, -1, up, 0], [0, 0, 1, 0.5]] as const) {
      const from = x * a[0] + y * a[1] + z * a[2] + w, to = x * b[0] + y * b[1] + z * b[2] + w;
      if (to > 0) t = Math.min(t, from / (from - to));
    }
    return Math.max(0, t);
  }

  private point(
    kind: FeatureKind, id: FeatureId, index: number, at: [number, number],
    x: number, y: number, z: number, radius: number, shape: Shape, color: number,
  ): void {
    const selected = this.is(this.selected, kind, id) && this.selected!.point === index;
    const hovered = this.is(this.hovered, kind, id) && this.hovered!.point === index;
    const fill = selected ? SELECTED : hovered ? HOVER : color;
    this.overlay.add(x, y, z, x, y, z, markScale(x, y, z) * (selected || hovered ? radius + 2 : radius), shape, fill);
    this.points.push({ kind, id, point: index, x: at[0], y: at[1], x2: at[0], y2: at[1] });
  }

  private buildDraft(): void {
    const tool = this.tool as Exclude<AnyTool, "select">;
    const closed = tool === "lake" || tool === "island" || tool === "town";
    const dirs = this.draft.map((p) => p.dir);
    const cursor = this.pointer && this.ground(this.field, this.pointer.x, this.pointer.y);
    if (cursor) dirs.push(cursor);
    if (dirs.length > 1) {
      const points = through(dirs, closed && dirs.length > 2);
      const pieces = pieceCount(points, closed && dirs.length > 2);
      const probe: MVec3 = [0, 0, 0];
      let ax = 0, ay = 0, az = 0;
      let seen = false;
      for (let k = 0; k <= pieces * PREVIEW_STEPS; k++) {
        const piece = Math.min(pieces - 1, Math.floor(k / PREVIEW_STEPS));
        const dir = bezier(points, piece, k / PREVIEW_STEPS - piece, probe);
        const r = this.body.radius + Math.max(0, this.field.heightAt(dir)) + LIFT;
        const at = this.project(dir[0] * r, dir[1] * r, dir[2] * r);
        const [bx, by, bz] = this.v;
        if (k > 0 && (seen || at)) {
          this.overlay.add(ax, ay, az, bx, by, bz, 1.5 * markScale((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), Shape.Line, LINE_COLORS[tool]);
        }
        [ax, ay, az] = [bx, by, bz];
        seen = at !== null;
      }
    }
    for (const { dir } of this.draft) {
      if (!this.screenOf(dir)) continue;
      const [x, y, z] = this.v;
      this.overlay.add(x, y, z, x, y, z, 5.5 * markScale(x, y, z), Shape.Disc, SELECTED);
    }
  }
}
