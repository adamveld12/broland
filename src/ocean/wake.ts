/**
 * Hulls and splashes in the water: where each hull is and was, the window of the
 * water around the one nearest the camera that their waves and foam are drawn into
 * (wake.wgsl), the shapes that keep water out of hulls (surface.wgsl), and the
 * tracks that floating things feel (src/sim/probe.wgsl). The sea, lakes and rivers
 * read them; each shows only what is near its own height.
 */
import { bodyWgsl, gravityOf, type Body } from "../bodies/body.ts";
import type { Vec3, ViewState } from "../contracts.ts";
import mipsSource from "./mips.wgsl" with { type: "text" };
import madeSource from "./waves-made.wgsl" with { type: "text" };
import wakeSource from "./wake.wgsl" with { type: "text" };

/** Most hulls and most splashes at once; a further splash replaces the oldest. */
export const MAX_HULLS = 16;
export const MAX_SPLASHES = 64;
/** Texels along the window and metres a texel. */
const SIZE = 1024;
const TEXEL = 0.5;
const SIDE = SIZE * TEXEL;
const LEVELS = 6;
/** Seconds of its track that a hull leaves waves and foam on. */
const TRAIL = 50;
/** Metres and seconds between the points kept of a track, and the most kept. */
const SPACING = 2.5;
const PATIENCE = 1;
const POINTS = 160;
/** Metres a second that no hull reaches: a longer move is a jump, which starts a new track. */
const FASTEST = 60;
/** Seconds over which speed and stirring are smoothed. */
const SMOOTHING = 0.4;
/** Metres of height within which hulls, splashes and water are in the same water. */
const LEVEL = 10;
/** Above this altitude, or this far from the camera, nothing of a hull can be seen. */
const UNSEEN_ALTITUDE = 6000;
const UNSEEN_DISTANCE = 20_000;
/** The plane that tracks are flattened onto is kept while the camera is this near to where it was taken. */
const ANCHOR_REACH = 4000;
/** Half-widths as shares of half the beam, stern to bow, of a hull without an outline of its own. */
const OUTLINE = [0.8, 0.9, 0.97, 1, 0.95, 0.81, 0.53, 0.05];
const STATIONS = OUTLINE.length;
/** Floats of a trail vertex, of a hull's quad, of a splash's and of a hull's shape in the uniform. */
const VERTEX = 13;
const QUAD = 12;
const DROP = 7;
const SHAPE = 24;
const UNIFORM = 12 + MAX_HULLS * SHAPE;
/** Floats before the tracks' points in what probes read, and of a point. */
const HEAD = 16 + MAX_HULLS * 16 + MAX_SPLASHES * 8;
const POINT = 8;
/** Bytes that probes read; `waves-made.wgsl` and `probe.wgsl` use them. */
export const FELT_BYTES = (HEAD + MAX_HULLS * (POINTS + 2) * POINT) * 4;
/** The shared wave functions, for the shaders that evaluate them. */
export const WAVES_MADE = madeSource.replace("${TEXEL}", `${TEXEL}`).replace("${TRAIL}", `${TRAIL}`)
  .replace("${LEVEL}", `${LEVEL}`);

export interface HullShape {
  /** Metres along, across and below the water. */
  readonly length: number;
  readonly beam: number;
  readonly draught: number;
  /** Widths as shares of the beam at equal steps from stern to bow; a pointed bow if left out. */
  readonly outline?: readonly number[];
  /** Strengths of its waves and of its foam, 1 if left out, 0 for none. */
  readonly wake?: number;
  readonly foam?: number;
  /** Whether the sea is kept out of the hull, for a model drawn there; true if left out. */
  readonly cut?: boolean;
}

export interface SplashShape {
  /** Metres: the size of what struck the water. */
  readonly radius: number;
  /** Metres that the water is thrown up. */
  readonly height: number;
}

interface TrackPoint {
  readonly position: [number, number, number];
  readonly speed: number;
  readonly time: number;
}

export class WakeHull {
  /** Null until the first move. */
  position: [number, number, number] | null = null;
  readonly forward: [number, number, number] = [1, 0, 0];
  readonly up: [number, number, number] = [0, 0, 1];
  /** Unit direction of motion. */
  readonly heading: [number, number, number] = [1, 0, 0];
  speed = 0;
  /** Height of the rings that its rolling and heaving make, m. */
  stir = 0;
  /** Waves' time of the last move. */
  time = 0;
  /** Newest first. */
  readonly trail: TrackPoint[] = [];
  /** Out of the water since its last move, which ends its track. */
  lifted = false;
  readonly outline: readonly number[];

  constructor(private readonly wake: Wake, readonly shape: HullShape) {
    const given = shape.outline;
    this.outline = !given ? OUTLINE : Array.from({ length: STATIONS }, (_, i) => {
      const t = (i / (STATIONS - 1)) * (given.length - 1);
      const k = Math.min(Math.floor(t), given.length - 2);
      return given[k] + (given[k + 1] - given[k]) * (t - k);
    });
  }

  /** In the water, or out of it with waves left behind. */
  get shows(): boolean {
    return this.position !== null && (!this.lifted || this.wake.time - this.time <= TRAIL);
  }

  lift(): void {
    this.lifted = true;
  }

  /**
   * The hull is now at `position`, the middle of its waterline, with its bow towards
   * `forward` and its deck towards `up`, the planet's vertical if left out.
   */
  move(position: Vec3, forward: Vec3, up?: Vec3): void {
    if (this.lifted) {
      this.lifted = false;
      this.position = null;
      this.trail.length = 0;
      this.speed = 0;
      this.stir = 0;
    }
    const radius = Math.hypot(position[0], position[1], position[2]);
    const vertical: [number, number, number] = [position[0] / radius, position[1] / radius, position[2] / radius];
    const top = unit(up ?? vertical, vertical);
    const bow = unit(forward, this.forward);
    const now = this.wake.time;
    const dt = now - this.time;
    const old = this.position;
    if (old && dt > 0) {
      const d: Vec3 = [position[0] - old[0], position[1] - old[1], position[2] - old[2]];
      const heave = dot(d, vertical);
      const level: Vec3 = [d[0] - heave * vertical[0], d[1] - heave * vertical[1], d[2] - heave * vertical[2]];
      const distance = Math.hypot(level[0], level[1], level[2]);
      if (distance > Math.max(20, FASTEST * dt)) {
        this.trail.length = 0;
        this.speed = 0;
      } else {
        const share = 1 - Math.exp(-dt / SMOOTHING);
        this.speed += (distance / dt - this.speed) * share;
        const roll = Math.hypot(top[0] - this.up[0], top[1] - this.up[1], top[2] - this.up[2]) / dt;
        const motion = 0.12 * roll + 0.05 * Math.abs(heave / dt);
        // None from a hull that neither rolls nor heaves.
        const stir = Math.min(0.012, motion) + Math.min(0.05, motion);
        this.stir += (stir - this.stir) * share;
      }
      copy(this.heading, this.speed > 0.3 && distance > 0 ? unit(level, bow) : bow);
    }
    if (!old) copy(this.heading, bow);
    copy(this.forward, bow);
    copy(this.up, top);
    this.position = [position[0], position[1], position[2]];
    // Paused, the time stands and the track with it.
    if (old && dt <= 0) return;
    this.time = now;
    const last = this.trail[0];
    const gone = last ? Math.hypot(position[0] - last.position[0], position[1] - last.position[1], position[2] - last.position[2]) : Infinity;
    if (gone >= SPACING || (last && now - last.time >= PATIENCE && gone > 0.2)) {
      this.trail.unshift({ position: this.position, speed: this.speed, time: now });
      if (this.trail.length > POINTS) this.trail.pop();
    }
  }
}

interface Drop {
  readonly position: Vec3;
  readonly radius: number;
  readonly height: number;
  readonly time: number;
}

interface Pipelines {
  readonly trail: GPURenderPipeline;
  readonly quad: GPURenderPipeline;
  readonly drop: GPURenderPipeline;
  readonly mips: GPUComputePipeline;
}

interface Window {
  readonly map: GPUTexture;
  readonly target: GPUTextureView;
  readonly mipGroups: GPUBindGroup[];
  readonly vertices: GPUBuffer;
  readonly quads: GPUBuffer;
  readonly drops: GPUBuffer;
}

/** A track's point on the plane: east, north, metres behind the hull along it, speed there, age. */
type Flat = readonly [x: number, y: number, behind: number, speed: number, age: number];

export class Wake {
  /** Waves' time, seconds. */
  time = 0;
  /** Something can be seen: the sea is drawn with the pipeline that reads the window. */
  active = false;
  private readonly hulls: WakeHull[] = [];
  private readonly splashes: Drop[] = [];
  private pipelines: Pipelines | null = null;
  private window: Window | null = null;
  private readonly empty: GPUTextureView;
  readonly uniform: GPUBuffer;
  private readonly data = new Float32Array(UNIFORM);
  private readonly vertices = new Float32Array(MAX_HULLS * (POINTS + 2) * 2 * VERTEX);
  private readonly quads = new Float32Array(MAX_HULLS * QUAD);
  private readonly drops = new Float32Array(MAX_SPLASHES * DROP);
  private felt: Float32Array | null = null;
  /** Origin and axes of the plane that tracks and the window are laid out on. */
  private anchor: { at: Vec3; east: Vec3; north: Vec3 } | null = null;

  /** Radians a second of the rings around a hull, deep water's for their length of 2.2 m. */
  private readonly ripple: number;

  /** `changed` is called when `view` changes. */
  constructor(private readonly device: GPUDevice, private readonly body: Body, private readonly changed: () => void) {
    this.ripple = Math.sqrt((gravityOf(body) * 2 * Math.PI) / 2.2);
    this.empty = device.createTexture({ size: [1, 1], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
    this.uniform = device.createBuffer({ size: UNIFORM * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /** The window, or one black texel while there is nothing in the water. */
  get view(): GPUTextureView {
    return this.window ? this.window.map.createView({ baseArrayLayer: 0, arrayLayerCount: 1, dimension: "2d" }) : this.empty;
  }

  get gpuBytes(): number {
    const window = this.window;
    if (!window) return this.uniform.size;
    let bytes = this.uniform.size + window.vertices.size + window.quads.size + window.drops.size;
    for (let mip = 0; mip < LEVELS; mip++) bytes += (SIZE >> mip) ** 2 * 8;
    return bytes;
  }

  hull(shape: HullShape): WakeHull {
    if (this.hulls.length >= MAX_HULLS) throw new Error(`at most ${MAX_HULLS} hulls at once`);
    if (!(shape.length > 0 && shape.beam > 0 && shape.draught >= 0)) throw new Error("a hull needs a length, a beam and a draught");
    if (shape.outline && shape.outline.length < 2) throw new Error("an outline needs two widths or more");
    const hull = new WakeHull(this, shape);
    this.hulls.push(hull);
    return hull;
  }

  /** The place of a hull in what probes read, -1 once it is closed. */
  indexOf(hull: WakeHull): number {
    return this.hulls.indexOf(hull);
  }

  remove(hull: WakeHull): void {
    const at = this.hulls.indexOf(hull);
    if (at >= 0) this.hulls.splice(at, 1);
    this.release();
  }

  splash(position: Vec3, { radius, height }: SplashShape): void {
    if (!(radius > 0 && height >= 0)) throw new Error("a splash needs a radius and a height");
    if (this.splashes.length >= MAX_SPLASHES) this.splashes.shift();
    this.splashes.push({ position: [position[0], position[1], position[2]], radius, height, time: this.time });
  }

  /** Call once a frame before the hulls move; `dt` is the waves' step. */
  advance(dt: number): void {
    this.time += dt;
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const splash = this.splashes[i];
      if (this.time - splash.time > 8 + 4 * splash.radius) this.splashes.splice(i, 1);
    }
    for (const { trail } of this.hulls) {
      while (trail.length && this.time - trail[trail.length - 1].time > TRAIL) trail.pop();
    }
    this.release();
  }

  private release(): void {
    if (this.splashes.length > 0 || !this.window || this.hulls.some((hull) => hull.shows)) return;
    const { map, vertices, quads, drops } = this.window;
    for (const resource of [map, vertices, quads, drops]) resource.destroy();
    this.window = null;
    this.changed();
  }

  /** Draws the window; call once a frame after the hulls have moved and before the sea is drawn. */
  update(view: ViewState, encoder: GPUCommandEncoder): void {
    this.active = false;
    if ((this.hulls.length === 0 && this.splashes.length === 0) || (view.altitudeSea ?? Infinity) > UNSEEN_ALTITUDE) return;
    const camera = view.surfacePos;
    const far = (p: Vec3) => Math.hypot(p[0] - camera[0], p[1] - camera[1], p[2] - camera[2]);
    // The window follows the hull nearest the camera, or without hulls the nearest splash.
    let nearest: WakeHull | null = null;
    let focus: Vec3 | null = null;
    let least = UNSEEN_DISTANCE;
    for (const hull of this.hulls) {
      if (!hull.position || hull.lifted || far(hull.position) >= least) continue;
      [nearest, focus, least] = [hull, hull.position, far(hull.position)];
    }
    if (!nearest) {
      // Where hulls left the water, and splashes.
      for (const hull of this.hulls) {
        if (!hull.shows || far(hull.position!) >= least) continue;
        [nearest, focus, least] = [hull, hull.position, far(hull.position!)];
      }
      for (const { position } of this.splashes) {
        if (far(position) < least) [nearest, focus, least] = [null, position, far(position)];
      }
    }
    if (!focus) return;
    this.active = true;
    // The window is of one water. What is higher or lower is in another, and stays out of it.
    const level = altitude(this.body.radius, focus);
    const pipelines = (this.pipelines ??= this.compile());
    const window = (this.window ??= this.allocate(pipelines));
    const { at: origin, east, north } = this.plane(camera);

    // Astern of the nearest hull, where its wake is, on whole texels so that nothing crawls.
    const [fx, fy] = this.flat(focus);
    const astern = nearest ? Math.min(0.28 * SIDE, 40 * nearest.speed) : 0;
    const cx = Math.round((fx - (nearest ? dot(nearest.heading, east) * astern : 0)) / TEXEL) * TEXEL;
    const cy = Math.round((fy - (nearest ? dot(nearest.heading, north) * astern : 0)) / TEXEL) * TEXEL;
    const half = SIDE / 2;

    let vertex = 0;
    const strips: [first: number, count: number][] = [];
    let quads = 0;
    for (const hull of this.hulls) {
      if (!hull.shows || Math.abs(altitude(this.body.radius, hull.position!) - level) > LEVEL) continue;
      const first = vertex;
      vertex = this.ribbon(hull, cx, cy, vertex);
      strips.push([first, vertex - first]);
      if (hull.lifted) continue;
      const [x, y] = this.flat(hull.position!);
      const bx = dot(hull.forward, east), by = dot(hull.forward, north);
      const l = Math.hypot(bx, by) || 1;
      const { length, beam, wake = 1, foam = 1 } = hull.shape;
      this.quads.set(
        [x - cx, y - cy, bx / l, by / l, length, beam, hull.speed, hull.stir, (this.time * this.ripple) % (2 * Math.PI), half, wake, foam],
        quads++ * QUAD,
      );
    }
    let drops = 0;
    for (const { position, radius, height, time } of this.splashes) {
      if (Math.abs(altitude(this.body.radius, position) - level) > LEVEL) continue;
      const [x, y] = this.flat(position);
      const age = this.time - time;
      // As far as the longest of its waves that shows has run.
      const reach = Math.min(120, 3 * radius + 1.3 * Math.sqrt(gravityOf(this.body) * radius) * age);
      this.drops.set([x - cx, y - cy, age, radius, height, reach, half], drops++ * DROP);
    }
    // Vertices are in metres from the window's middle up to here.
    for (let i = 0; i < vertex; i++) {
      this.vertices[i * VERTEX] /= half;
      this.vertices[i * VERTEX + 1] /= half;
    }
    const queue = this.device.queue;
    queue.writeBuffer(window.vertices, 0, this.vertices, 0, vertex * VERTEX);
    queue.writeBuffer(window.quads, 0, this.quads, 0, quads * QUAD);
    queue.writeBuffer(window.drops, 0, this.drops, 0, drops * DROP);
    this.writeUniform(camera, [
      origin[0] + cx * east[0] + cy * north[0],
      origin[1] + cx * east[1] + cy * north[1],
      origin[2] + cx * east[2] + cy * north[2],
    ], level);

    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: window.target, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }],
    });
    pass.setPipeline(pipelines.trail);
    pass.setVertexBuffer(0, window.vertices);
    for (const [first, count] of strips) if (count >= 4) pass.draw(count, 1, first);
    if (quads > 0) {
      pass.setPipeline(pipelines.quad);
      pass.setVertexBuffer(0, window.quads);
      pass.draw(4, quads);
    }
    if (drops > 0) {
      pass.setPipeline(pipelines.drop);
      pass.setVertexBuffer(0, window.drops);
      pass.draw(4, drops);
    }
    pass.end();

    const mips = encoder.beginComputePass();
    mips.setPipeline(pipelines.mips);
    window.mipGroups.forEach((group, mip) => {
      const size = Math.ceil((SIZE >> (mip + 1)) / 8);
      mips.setBindGroup(0, group);
      mips.dispatchWorkgroups(size, size);
    });
    mips.end();
  }

  /** Writes the tracks and splashes, relative to the camera, for probes to read. */
  feel(camera: Vec3, buffer: GPUBuffer): void {
    const data = (this.felt ??= new Float32Array(FELT_BYTES / 4));
    const { at, east, north } = this.plane(camera);
    data.set([this.hulls.length, this.splashes.length, 0, 0, at[0] - camera[0], at[1] - camera[1], at[2] - camera[2], 0, ...east, 0, ...north, 0]);
    let end = HEAD;
    this.hulls.forEach((hull, i) => {
      const o = 16 + i * 16;
      if (!hull.shows) {
        data.fill(0, o, o + 16);
        return;
      }
      const points = this.track(hull);
      const { length, beam, wake = 1, foam = 1 } = hull.shape;
      const bx = dot(hull.forward, east), by = dot(hull.forward, north);
      const l = Math.hypot(bx, by) || 1;
      data.set([(end - HEAD) / POINT, points.length, length, beam], o);
      data.set([wake, foam, hull.speed, hull.stir], o + 4);
      data.set([...this.flat(hull.position!), bx / l, by / l], o + 8);
      data.set([(this.time * this.ripple) % (2 * Math.PI), altitude(this.body.radius, hull.position!), hull.lifted ? 1 : 0, 0], o + 12);
      for (const point of points) {
        data.set(point, end);
        end += POINT;
      }
    });
    this.splashes.forEach(({ position, radius, height, time }, i) => {
      data.set([...this.flat(position), this.time - time, altitude(this.body.radius, position), radius, height, 0, 0], 16 + MAX_HULLS * 16 + i * 8);
    });
    this.device.queue.writeBuffer(buffer, 0, data, 0, end);
  }

  private plane(camera: Vec3): { at: Vec3; east: Vec3; north: Vec3 } {
    const old = this.anchor;
    if (old && Math.hypot(camera[0] - old.at[0], camera[1] - old.at[1], camera[2] - old.at[2]) < ANCHOR_REACH) return old;
    const up = unit(camera, camera);
    const east = unit([-up[1], up[0], 0], [0, 1, 0]);
    // At sea level, from which waves and hulls are measured.
    const radius = old ? Math.hypot(...old.at) : null;
    const hull = this.hulls.find((h) => h.position)?.position;
    const level = radius ?? Math.hypot(...(hull ?? this.splashes[0]?.position ?? camera));
    return (this.anchor = { at: [up[0] * level, up[1] * level, up[2] * level], east, north: cross(up, east) });
  }

  private flat(p: Vec3): [number, number] {
    const { at, east, north } = this.anchor!;
    const d: Vec3 = [p[0] - at[0], p[1] - at[1], p[2] - at[2]];
    return [dot(d, east), dot(d, north)];
  }

  /** A hull's track on the plane, from ahead of its bow to the oldest point. */
  private track(hull: WakeHull): Flat[] {
    const { east, north } = this.anchor!;
    const [hx, hy] = this.flat(hull.position!);
    const fx = dot(hull.heading, east), fy = dot(hull.heading, north);
    const fl = Math.hypot(fx, fy) || 1;
    const lead = 0.5 * hull.shape.length + 6;
    // Where it left the water, its waves run on from as a stopped hull's do.
    const since = this.time - hull.time;
    const points: Flat[] = hull.lifted
      ? [[hx, hy, hull.speed * since, hull.speed, since]]
      : [
        [hx + (fx / fl) * lead, hy + (fy / fl) * lead, -lead, hull.speed, 0],
        [hx, hy, 0, hull.speed, 0],
      ];
    let along = 0;
    let previous = points[points.length - 1];
    for (const point of hull.trail) {
      const [x, y] = this.flat(point.position);
      const step = Math.hypot(x - previous[0], y - previous[1]);
      if (step < 0.5) continue;
      along += step;
      const age = this.time - point.time;
      // Once the hull has stopped, its waves run on without it.
      previous = [x, y, Math.max(along, point.speed * age), point.speed, age];
      points.push(previous);
    }
    return points;
  }

  /** Adds the ribbon along a hull's track to the vertices and returns where it ends. */
  private ribbon(hull: WakeHull, cx: number, cy: number, vertex: number): number {
    const { length, beam, wake = 1, foam = 1 } = hull.shape;
    const points = this.track(hull);
    for (let i = 0; i < points.length; i++) {
      const [x, y, s, speed, age] = points[i];
      const newer = points[Math.max(i - 1, 0)], older = points[Math.min(i + 1, points.length - 1)];
      let tx = newer[0] - older[0], ty = newer[1] - older[1];
      const tl = Math.hypot(tx, ty);
      if (tl > 1e-3) [tx, ty] = [tx / tl, ty / tl];
      else [tx, ty] = [1, 0];
      // Inside a turn the ribbon must not cross itself.
      let port = Math.min(90, 0.5 * beam + 0.4 * Math.max(s + 0.45 * length, 0) + 7);
      let starboard = port;
      if (i > 0 && i < points.length - 1) {
        const ax = newer[0] - x, ay = newer[1] - y, bx = x - older[0], by = y - older[1];
        const turn = Math.atan2(bx * ay - by * ax, bx * ax + by * ay);
        const step = 0.5 * (Math.hypot(ax, ay) + Math.hypot(bx, by));
        const radius = Math.abs(turn) > 1e-3 ? Math.max(0.9 * step / Math.abs(turn), 0.8 * beam) : Infinity;
        if (turn > 0) port = Math.min(port, radius);
        else starboard = Math.min(starboard, radius);
      }
      for (const [side, width] of [[-1, port], [1, starboard]]) {
        const lat = side * width;
        this.vertices.set(
          [x - cx + ty * lat, y - cy - tx * lat, s, lat, side, speed, age, tx, ty, length, beam, wake, foam],
          vertex++ * VERTEX,
        );
      }
    }
    return vertex;
  }

  private writeUniform(camera: Vec3, middle: Vec3, level: number): void {
    const data = this.data;
    const { east, north } = this.anchor!;
    let n = 0;
    for (const hull of this.hulls) {
      const p = hull.position;
      if (!p || hull.lifted || hull.shape.cut === false) continue;
      const { length, beam, draught } = hull.shape;
      const up = hull.up;
      const along = dot(hull.forward, up);
      const forward = unit(
        [hull.forward[0] - along * up[0], hull.forward[1] - along * up[1], hull.forward[2] - along * up[2]],
        hull.forward,
      );
      const o = 12 + n++ * SHAPE;
      data.set([p[0] - camera[0], p[1] - camera[1], p[2] - camera[2], length], o);
      data.set([...forward, 0.5 * beam], o + 4);
      // Cut from somewhat below the water to about the deck: higher, one would look past the hull's
      // side through the missing water. Under the stern's overhang the water stays.
      data.set([...up, 0.07 * beam], o + 8);
      data.set([0.3 * beam, -Math.max(0.01, Math.min(0.4 * draught, 0.25 * beam)), 0, 0], o + 12);
      data.set(hull.outline, o + 16);
    }
    data.set([middle[0] - camera[0], middle[1] - camera[1], middle[2] - camera[2], n], 0);
    data.set([...east, 1 / SIDE], 4);
    data.set([...north, level], 8);
    this.device.queue.writeBuffer(this.uniform, 0, data, 0, 12 + n * SHAPE);
  }

  private compile(): Pipelines {
    const device = this.device;
    const module = device.createShaderModule({ label: "wake", code: bodyWgsl(this.body) + WAVES_MADE + wakeSource });
    const pipeline = (name: string, stride: number, stepMode: GPUVertexStepMode, formats: GPUVertexFormat[]) => {
      let offset = 0;
      return device.createRenderPipeline({
        layout: "auto",
        vertex: {
          module,
          entryPoint: `${name}_vs`,
          buffers: [{
            arrayStride: stride * 4,
            stepMode,
            attributes: formats.map((format, shaderLocation) => {
              const attribute = { format, offset, shaderLocation };
              offset += 4 * (format === "float32" ? 1 : Number(format.slice(-1)));
              return attribute;
            }),
          }],
        },
        fragment: {
          module,
          entryPoint: `${name}_fs`,
          targets: [{
            format: "rgba16float",
            blend: {
              color: { srcFactor: "one", dstFactor: "one" },
              alpha: { operation: "max", srcFactor: "one", dstFactor: "one" },
            },
          }],
        },
        primitive: { topology: "triangle-strip" },
      });
    };
    return {
      trail: pipeline("trail", VERTEX, "vertex", ["float32x2", "float32x4", "float32x4", "float32x3"]),
      quad: pipeline("hull", QUAD, "instance", ["float32x2", "float32x2", "float32x4", "float32x4"]),
      drop: pipeline("splash", DROP, "instance", ["float32x2", "float32x4", "float32"]),
      mips: device.createComputePipeline({
        layout: "auto",
        compute: { module: device.createShaderModule({ code: mipsSource }) },
      }),
    };
  }

  private allocate(pipelines: Pipelines): Window {
    const device = this.device;
    const map = device.createTexture({
      label: "wake",
      size: [SIZE, SIZE, 1],
      format: "rgba16float",
      mipLevelCount: LEVELS,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    const level = (mip: number) => map.createView({ dimension: "2d-array", baseMipLevel: mip, mipLevelCount: 1 });
    const buffer = (data: Float32Array) =>
      device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const window: Window = {
      map,
      target: map.createView({ baseMipLevel: 0, mipLevelCount: 1, dimension: "2d", baseArrayLayer: 0, arrayLayerCount: 1 }),
      mipGroups: Array.from({ length: LEVELS - 1 }, (_, mip) => device.createBindGroup({
        layout: pipelines.mips.getBindGroupLayout(0),
        entries: [level(mip), level(mip + 1)].map((resource, binding) => ({ binding, resource })),
      })),
      vertices: buffer(this.vertices),
      quads: buffer(this.quads),
      drops: buffer(this.drops),
    };
    this.window = window;
    this.changed();
    return window;
  }
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const altitude = (radius: number, p: Vec3) => Math.hypot(p[0], p[1], p[2]) - radius;
const cross = (a: Vec3, b: Vec3): [number, number, number] =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function copy(to: [number, number, number], from: Vec3): void {
  to[0] = from[0];
  to[1] = from[1];
  to[2] = from[2];
}

/** `v` at length 1, or `otherwise` if it has none. */
function unit(v: Vec3, otherwise: Vec3): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 1e-9 ? [v[0] / length, v[1] / length, v[2] / length] : [otherwise[0], otherwise[1], otherwise[2]];
}
