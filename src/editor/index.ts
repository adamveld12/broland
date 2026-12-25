/**
 * Editing vector features directly in the 3D view, after section 6 and figure 13
 * of Bruneton and Neyret 2008, "Real-time rendering and editing of vector-based
 * terrains". The features rebuild what an edit changed; this module only picks,
 * edits and draws the control points.
 */
import { PLANET, type HeightField, type Vec3, type ViewState } from "../contracts.ts";
import type { Navigator } from "../nav/index.ts";
import { normalize, quatConjugate, rotate, scale, type MQuat, type MVec3 } from "../nav/math.ts";
import { CpuHeightField } from "../planet/index.ts";
import { onKey } from "../shell/dom.ts";
import type {
  CurveKind, FeatureId, ResolvedArea, ResolvedCurve, VectorFeatures, VectorRegion,
} from "../vector/types.ts";
import { History, type AreaShape, type CurveShape, type Op } from "./history.ts";
import { Overlay, Shape } from "./overlay.ts";
import { Panel, TOOLS, type PanelState, type Tool } from "./panel.ts";
import { pickGround } from "./pick.ts";
import { bezier, jointOf, merge, mirrored, pieceCount, shifted, smooth, span, split, through } from "./spline.ts";

/** Grab distances, CSS pixels. */
const POINT_GRAB = 10;
const CURVE_GRAB = 8;
const DRAG_START = 3;
const DOUBLE_CLICK_MS = 350;
const DOUBLE_CLICK_PX = 6;
/** Handles closer than this to their joint on screen would only cover it. */
const HANDLE_CLUTTER = 10;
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
const PREVIEW_STEPS = 24;

// 0xAABBGGRR.
const LINE_COLORS = { river: 0xffffc850, road: 0xff3c96ff, lake: 0xffffb496, island: 0xff8cd7eb };
const STEM = 0xa0ffffff;
const NODE = 0xffff823c;
const HANDLE = 0xff64dc3c;
const HOVER = 0xff3ce6ff;
const SELECTED = 0xffffffff;

type FeatureKind = "curve" | "area";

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
  before: CurveShape | AreaShape;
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
}

export interface EditorOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameLayout: GPUBindGroupLayout;
  canvas: HTMLCanvasElement;
  ui: HTMLElement;
  features: VectorFeatures;
  /** The terrain as shown, with the features in it. */
  heightField: HeightField;
  navigator: Navigator;
}

export class Editor {
  private editing = false;
  private readonly features: VectorFeatures;
  private readonly field: HeightField;
  /** Terrain without features: dragging against it avoids a carve moving its own control point. */
  private readonly raw: HeightField = new CpuHeightField(PLANET.seed);
  private readonly navigator: Navigator;
  private readonly canvas: HTMLCanvasElement;
  private readonly ui: HTMLElement;
  private readonly overlay: Overlay;
  private readonly panel: Panel;
  private readonly history: History;

  private tool: Tool = "select";
  private readonly defaults = {
    river: { width: 30, bank: 20 },
    road: { width: 8, bank: 6 },
    lake: { width: 0, bank: 30 },
    island: { width: 0, bank: 30 },
  };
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
  private version = -1;
  private readonly geometry = new WeakMap<ResolvedCurve | ResolvedArea, Geometry>();
  private heights = new WeakMap<Vec3, number>();
  private readonly spheres = new WeakMap<ResolvedCurve | ResolvedArea, Float64Array>();
  private readonly points: Target[] = [];
  private readonly lines: Target[] = [];

  // Projection of the current frame.
  private width = 1;
  private height = 1;
  private focal = 1;
  private readonly toCamera: MQuat = [0, 0, 0, 1];
  private readonly v: MVec3 = [0, 0, 0];

  constructor(options: EditorOptions) {
    this.features = options.features;
    this.field = options.heightField;
    this.navigator = options.navigator;
    this.canvas = options.canvas;
    this.ui = options.ui;
    this.overlay = new Overlay(options.device, options.format, options.frameLayout);
    this.history = new History(options.features);
    this.panel = new Panel(options.ui, {
      toggle: () => this.toggle(),
      tool: (tool) => this.setTool(tool),
      width: (metres) => this.resizeSelected(metres, null),
      bankWidth: (metres) => this.resizeSelected(null, metres),
      remove: (point) => this.delete(point),
      undo: () => this.undo(),
      redo: () => this.redo(),
    });
    this.listen();
  }

  /** Call once per frame, after the camera has moved. */
  update(view: ViewState): void {
    this.view = view;
    this.overlay.clear();
    if (!this.editing) return;
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.focal = this.height / 2 / Math.tan(view.fovY / 2);
    quatConjugate(view.orientation, this.toCamera);
    if (this.drag) this.moveDrag();

    this.gather();
    if (this.features.version !== this.version) {
      this.version = this.features.version;
      this.heights = new WeakMap();
    }
    if (!this.drag) {
      this.hovered = this.pointer && this.tool === "select" ? this.hit(this.pointer.x, this.pointer.y) : null;
    }
    this.canvas.style.cursor = this.drag ? "grabbing" : this.hovered ? "grab" : this.tool === "select" ? "default" : "crosshair";
    this.points.length = 0;
    this.lines.length = 0;
    if (!this.ui.classList.contains("ui-hidden")) this.build();
    this.panel.show(this.panelState());
  }

  /** Draws over `output`; `depth` is the scene's, used to dim what the terrain hides. */
  draw(encoder: GPUCommandEncoder, output: GPUTextureView, depth: GPUTextureView, frameGroup: GPUBindGroup): void {
    if (!this.editing) return;
    const { width, height } = this.canvas;
    this.overlay.draw(encoder, output, depth, frameGroup, width, height, width / Math.max(1, this.width));
  }

  private listen(): void {
    const { canvas } = this;
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.editing || e.button !== 0) return;
      (document.activeElement as HTMLElement | null)?.blur();
      canvas.setPointerCapture(e.pointerId);
      this.pointer = { x: e.offsetX, y: e.offsetY };
      this.alt = e.altKey;
      this.press(e.offsetX, e.offsetY, e.timeStamp);
    });
    canvas.addEventListener("pointermove", (e) => {
      this.pointer = { x: e.offsetX, y: e.offsetY };
      this.alt = e.altKey;
    });
    canvas.addEventListener("pointerleave", () => {
      if (!this.drag) this.pointer = null;
    });
    canvas.addEventListener("pointerup", (e) => {
      // A whole drag can fit between two frames.
      this.pointer = { x: e.offsetX, y: e.offsetY };
      if (this.drag) this.moveDrag();
      this.endDrag();
    });
    canvas.addEventListener("pointercancel", () => this.endDrag());
    // The right button turns the view while editing.
    canvas.addEventListener("contextmenu", (e) => {
      if (this.editing) e.preventDefault();
    });
    onKey((code) => {
      if (code === "KeyV" && !(document.activeElement instanceof HTMLInputElement)) this.toggle();
    });
    window.addEventListener("keydown", (e) => this.key(e));
  }

  private key(e: KeyboardEvent): void {
    if (!this.editing) return;
    if (e.target instanceof HTMLInputElement) {
      if (e.code === "Enter" || e.code === "Escape") e.target.blur();
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      if (e.code !== "KeyZ" && e.code !== "KeyY") return;
      e.preventDefault();
      if (e.code === "KeyY" || e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (e.repeat || e.altKey) return;
    const tool = TOOLS.find((t) => t.key === e.code);
    if (e.code === "Escape") {
      if (this.draft.length > 0 || this.tool !== "select") this.setTool("select");
      else this.selected = null;
    } else if (tool) this.setTool(tool.id);
    else if (e.code === "Enter" && !(e.target instanceof HTMLButtonElement)) this.finish();
    else if (e.code === "Delete" || e.code === "Backspace") {
      e.preventDefault();
      if (this.draft.length > 0) this.draft.pop();
      else this.delete(!e.shiftKey && this.selected?.point != null);
    }
  }

  private toggle(): void {
    this.endDrag();
    this.editing = !this.editing;
    this.navigator.pointerLook = !this.editing;
    if (this.editing && document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.setTool("select");
    this.selected = this.hovered = null;
    this.points.length = this.lines.length = 0;
    this.panel.setEditing(this.editing);
    this.canvas.style.cursor = "";
    this.overlay.clear();
  }

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.draft = [];
    if (tool !== "select") this.selected = this.hovered = null;
  }

  private undo(): void {
    this.endDrag();
    this.history.undo();
    this.validate();
  }

  private redo(): void {
    this.endDrag();
    this.history.redo();
    this.validate();
  }

  /** Point indices do not survive a change of shape, and features may be gone. */
  private validate(): void {
    this.gather();
    this.hovered = null;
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
  }

  private find(ref: Ref): ResolvedCurve | ResolvedArea | undefined {
    return ref.kind === "curve"
      ? this.curves.find((c) => c.curve.id === ref.id)
      : this.areas.find((a) => a.area.id === ref.id);
  }

  private position(node: FeatureId): Vec3 {
    return this.features.node(node)!.position;
  }

  private spline(item: ResolvedCurve | ResolvedArea): readonly Vec3[] {
    if ("area" in item) return item.area.outline;
    return [this.position(item.curve.from), ...item.curve.controls, this.position(item.curve.to)];
  }

  // Picking.

  /** Terrain direction under a canvas position. */
  private ground(field: HeightField, x: number, y: number): MVec3 | null {
    const view = this.view!;
    const ray = normalize([(x - this.width / 2) / this.focal, (this.height / 2 - y) / this.focal, -1]);
    return pickGround(field, view.surfacePos, rotate(view.orientation, ray, ray));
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

  private member(item: ResolvedCurve | ResolvedArea): Member {
    const points = this.spline(item).slice();
    if ("area" in item) {
      const { id, outline, bankWidth } = item.area;
      return { kind: "area", id, points, before: { outline, bankWidth } };
    }
    const { id, controls, width, footprintWidth, from, to } = item.curve;
    return { kind: "curve", id, points, before: { controls, width, footprintWidth }, from, to };
  }

  private startDrag(ref: Ref, index: number, x: number, y: number): void {
    const item = this.find(ref);
    const grab = this.ground(this.raw, x, y);
    if (!item || !grab) return;
    const first = this.member(item);
    const count = first.points.length;
    const joint = jointOf(index, count);
    const jointNode = first.kind === "area" ? null : joint === 0 ? first.from! : joint === count - 1 ? first.to! : null;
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
          if (jointNode === null && Math.abs(i - joint) > 1 && !(first.kind === "area" && joint === 0)) continue;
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
    const ground = this.ground(this.raw, x, y);
    if (!ground) return;
    drag.moved = true;
    const { members, node, index, origin } = drag;
    const target = shifted(origin, drag.grab, ground);
    // A centimetre on the ground.
    if (drag.applied && drag.applied.alt === this.alt && span(target, drag.applied.target) < 0.01 / PLANET.radius) return;
    drag.applied = { target, alt: this.alt };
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
    if (member.kind === "area") this.features.updateArea(member.id, { outline: points });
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
      const item = this.find({ kind: member.kind, id: member.id, point: null });
      if (!item) continue;
      const after = this.member(item).before;
      ops.push({ type: member.kind, id: member.id, before: member.before, after } as Op);
    }
    this.history.record(ops);
  }

  // Creating, inserting and deleting.

  private place(x: number, y: number): void {
    const tool = this.tool as Exclude<Tool, "select">;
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
    if (dir) this.draft.push({ dir });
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
    const { width, bank } = this.defaults[tool];
    let selected: Ref;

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
      };
      const id = this.features.addCurve(data);
      this.history.record([{ type: "addCurve", curve: { id, ...data }, start: first.dir, end: last.dir }]);
      selected = { kind: "curve", id, point: null };
    } else {
      const data = { outline: points, island: tool === "island", bankWidth: bank };
      const id = this.features.addArea(data);
      this.history.record([{ type: "addArea", area: { id, ...data } }]);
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
    for (let i = 0; i < pieceCount(member.points, member.kind === "area"); i++) {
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
    const after = member.kind === "area" ? { outline: points } : { controls: points.slice(1, -1) };
    this.history.record([{ type: member.kind, id: member.id, before: member.before, after: { ...member.before, ...after } } as Op]);
  }

  private delete(pointOnly: boolean): void {
    this.endDrag();
    this.gather();
    const ref = this.selected;
    const item = ref && this.find(ref);
    if (!item) return;
    if (!pointOnly || ref.point === null) {
      this.history.record([this.removeFeature(item)]);
      this.selected = null;
      return;
    }
    const member = this.member(item);
    const count = member.points.length;
    const joint = jointOf(ref.point, count);
    const closed = member.kind === "area";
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
      };
      const removal = this.removeFeature(item);
      const id = this.features.addCurve(data);
      this.history.record([removal, { type: "addCurve", curve: { id, ...data }, start, end }]);
      this.selected = { kind: "curve", id, point: null };
      return;
    } else {
      this.history.record([this.removeFeature(item)]);
      this.selected = null;
      return;
    }
    this.selected = { ...ref, point: null };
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

  private resizeSelected(width: number | null, bank: number | null): void {
    if (this.tool !== "select") {
      const d = this.defaults[this.tool];
      d.width = width ?? d.width;
      d.bank = bank ?? d.bank;
      return;
    }
    this.gather();
    const item = this.selected && this.find(this.selected);
    if (!item) return;
    const member = this.member(item);
    let after: CurveShape | AreaShape;
    if ("area" in item) {
      if (bank === null) return;
      after = { ...(member.before as AreaShape), bankWidth: bank };
      this.features.updateArea(member.id, { bankWidth: bank });
    } else {
      const next = width ?? item.curve.width;
      const sides = bank ?? (item.curve.footprintWidth - item.curve.width) / 2;
      after = { ...(member.before as CurveShape), width: next, footprintWidth: next + 2 * sides };
      this.features.updateCurve(member.id, { width: next, footprintWidth: next + 2 * sides });
    }
    this.history.record([{ type: member.kind, id: member.id, before: member.before, after } as Op]);
  }

  private panelState(): PanelState {
    const { tool } = this;
    const state: PanelState = {
      tool, type: "Nothing selected", width: null, bankWidth: null, flow: null,
      canDelete: false, canDeletePoint: false,
      canUndo: this.history.canUndo, canRedo: this.history.canRedo,
    };
    if (tool !== "select") {
      const d = this.defaults[tool];
      state.type = `New ${tool}`;
      if (tool === "river" || tool === "road") state.width = d.width;
      state.bankWidth = d.bank;
      return state;
    }
    const item = this.selected && this.find(this.selected);
    if (!item) return state;
    state.canDelete = true;
    state.canDeletePoint = this.selected!.point !== null;
    if ("area" in item) {
      state.type = item.area.island ? "Island" : "Lake";
      state.bankWidth = item.area.bankWidth;
    } else {
      state.type = item.curve.kind === "river" ? "River" : "Road";
      state.width = item.curve.width;
      state.bankWidth = (item.curve.footprintWidth - item.curve.width) / 2;
      if (item.curve.kind === "river") state.flow = item.flow;
    }
    return state;
  }

  // Drawing.

  private geometryOf(item: ResolvedCurve | ResolvedArea): Geometry {
    let geometry = this.geometry.get(item);
    if (geometry) return geometry;
    const points = item.points;
    const line = new Float64Array(points.length * 3);
    points.forEach((p, i) => {
      const r = PLANET.radius + ("area" in item ? item.z : item.z[i]!) + LIFT;
      line[3 * i] = p[0] * r;
      line[3 * i + 1] = p[1] * r;
      line[3 * i + 2] = p[2] * r;
    });
    const spline = this.spline(item);
    const joints: number[] = [];
    for (let j = 0; j < spline.length; j += 3) {
      if ("area" in item) {
        joints.push(item.z);
        continue;
      }
      let nearest = Infinity, z = 0;
      points.forEach((p, i) => {
        const d = span(p, spline[j]!);
        if (d < nearest) [nearest, z] = [d, item.z[i]!];
      });
      joints.push(z);
    }
    geometry = { line, joints };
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
    const p = scale(dir, PLANET.radius + this.heightOf(dir));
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
  private screenSize(item: ResolvedCurve | ResolvedArea): number {
    let s = this.spheres.get(item);
    if (!s) {
      s = new Float64Array(4);
      const points = item.points;
      for (const p of points) for (let c = 0; c < 3; c++) s[c]! += (p[c]! * PLANET.radius) / points.length;
      for (const p of points) {
        s[3] = Math.max(s[3]!, Math.hypot(p[0] * PLANET.radius - s[0]!, p[1] * PLANET.radius - s[1]!, p[2] * PLANET.radius - s[2]!));
      }
      this.spheres.set(item, s);
    }
    // Most features in reach are too small to show: reject those before turning anything into the camera.
    const camera = this.view!.surfacePos;
    const distance = Math.hypot(s[0]! - camera[0], s[1]! - camera[1], s[2]! - camera[2]);
    const size = (this.focal * s[3]!) / Math.max(distance, s[3]!, 1);
    if (size < LINE_MIN_PX) return 0;
    this.project(s[0]!, s[1]!, s[2]!);
    // Heights are left out of the sphere, so allow for them here.
    const [x, y, z] = this.v;
    const radius = s[3]! + PLANET.maxHeight;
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
    const shown: [ResolvedCurve | ResolvedArea, FeatureKind, FeatureId, number, number][] = [];
    const show = (item: ResolvedCurve | ResolvedArea, kind: FeatureKind, id: FeatureId, color: number): void => {
      const active = this.is(this.selected, kind, id) || this.is(this.hovered, kind, id);
      const size = active ? Infinity : this.screenSize(item);
      if (size >= LINE_MIN_PX) shown.push([item, kind, id, color, size]);
    };
    for (const item of this.curves) show(item, "curve", item.curve.id, LINE_COLORS[item.curve.kind]);
    for (const item of this.areas) show(item, "area", item.area.id, LINE_COLORS[item.area.island ? "island" : "lake"]);
    // Lines first, so that points lie on top of them.
    for (const [item, kind, id, color] of shown) this.buildLine(item, kind, id, color, kind === "area");
    for (const [item, kind, id, , size] of shown) if (size >= NODES_MIN_PX) this.buildPoints(item, kind, id, size);
    if (this.draft.length > 0 || this.tool !== "select") this.buildDraft();
  }

  private buildLine(item: ResolvedCurve | ResolvedArea, kind: FeatureKind, id: FeatureId, color: number, closed: boolean): void {
    const { line } = this.geometryOf(item);
    const n = line.length / 3;
    const active = this.is(this.selected, kind, id) ? SELECTED : this.is(this.hovered, kind, id) ? HOVER : null;
    let ax = 0, ay = 0, az = 0;
    let from: [number, number] | null = null;
    for (let k = 0; k < n + Number(closed); k++) {
      const i = (k % n) * 3;
      const to = this.project(line[i]!, line[i + 1]!, line[i + 2]!);
      // Points closer than a few pixels add nothing.
      if (k > 0 && k < n - 1 && from && to && Math.hypot(to[0] - from[0], to[1] - from[1]) < 4) continue;
      const [bx, by, bz] = this.v;
      if (k > 0 && (from || to)) {
        this.overlay.add(ax, ay, az, bx, by, bz, active === null ? 1.5 : 2.5, Shape.Line, active ?? color);
        if (from && to) this.lines.push({ kind, id, point: null, x: from[0], y: from[1], x2: to[0], y2: to[1] });
      }
      ax = bx;
      ay = by;
      az = bz;
      from = to;
    }
  }

  private buildPoints(item: ResolvedCurve | ResolvedArea, kind: FeatureKind, id: FeatureId, size: number): void {
    const points = this.spline(item);
    const count = points.length;
    const { joints } = this.geometryOf(item);
    const chosen = this.is(this.selected, kind, id);
    const active = chosen || this.is(this.hovered, kind, id);

    const detail = active || (2 * size) / pieceCount(points, kind === "area") >= PIECE_MIN_PX;

    for (let j = 0; j < count; j += 3) {
      const node = kind === "curve" && (j === 0 || j === count - 1);
      if (!node && !detail) continue;
      const joint = points[j]!;
      const z = joints[j / 3]! + LIFT;
      const r = PLANET.radius + z;
      const jx = joint[0] * r, jy = joint[1] * r, jz = joint[2] * r;
      const centre = this.project(jx, jy, jz);
      const [ox, oy, oz] = this.v;

      for (const i of [j === 0 && kind === "area" ? count - 1 : j - 1, j + 1]) {
        if (!detail || i < 0 || i >= count || !centre) continue;
        const handle = points[i]!;
        // Finding the ground is costly, so only the feature in hand follows it; the rest take the joint's height.
        const hr = PLANET.radius + (active ? Math.max(z, this.heightOf(handle)) : z);
        const at = this.project(handle[0] * hr, handle[1] * hr, handle[2] * hr);
        if (!at || Math.hypot(at[0] - centre[0], at[1] - centre[1]) < HANDLE_CLUTTER) continue;
        const [hx, hy, hz] = this.v;
        this.overlay.add(ox, oy, oz, hx, hy, hz, 0.75, Shape.Line, STEM);
        this.point(kind, id, i, at, hx, hy, hz, 4.5, Shape.Disc, HANDLE);
      }
      if (!centre) continue;
      this.point(kind, id, j, centre, ox, oy, oz, node ? 6 : 5.5, node ? Shape.Square : Shape.Disc, NODE);
    }
  }

  private point(
    kind: FeatureKind, id: FeatureId, index: number, at: [number, number],
    x: number, y: number, z: number, radius: number, shape: Shape, color: number,
  ): void {
    const selected = this.is(this.selected, kind, id) && this.selected!.point === index;
    const hovered = this.is(this.hovered, kind, id) && this.hovered!.point === index;
    const fill = selected ? SELECTED : hovered ? HOVER : color;
    this.overlay.add(x, y, z, x, y, z, selected || hovered ? radius + 2 : radius, shape, fill);
    this.points.push({ kind, id, point: index, x: at[0], y: at[1], x2: at[0], y2: at[1] });
  }

  private buildDraft(): void {
    const tool = this.tool as Exclude<Tool, "select">;
    const closed = tool === "lake" || tool === "island";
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
        const r = PLANET.radius + Math.max(0, this.field.heightAt(dir)) + LIFT;
        const at = this.project(dir[0] * r, dir[1] * r, dir[2] * r);
        const [bx, by, bz] = this.v;
        if (k > 0 && (seen || at)) this.overlay.add(ax, ay, az, bx, by, bz, 1.5, Shape.Line, LINE_COLORS[tool]);
        [ax, ay, az] = [bx, by, bz];
        seen = at !== null;
      }
    }
    for (const { dir } of this.draft) {
      if (!this.screenOf(dir)) continue;
      const [x, y, z] = this.v;
      this.overlay.add(x, y, z, x, y, z, 5.5, Shape.Disc, SELECTED);
    }
  }
}
