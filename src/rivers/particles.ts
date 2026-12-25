/**
 * Particles that carry the wave sprites: a Poisson-disk distribution in screen
 * space, advected in world space (Yu et al. 2009, section 5.1, algorithm 2),
 * filled by the boundary sampling of Dunbar and Humphreys 2006.
 *
 * World positions of new particles come from view rays against the water
 * surface, instead of the paper's read back of a rendered position buffer.
 */
import { PLANET, type ViewState } from "../contracts.ts";
import { rotate, type MVec3 } from "../nav/math.ts";
import type { Flow } from "./flow.ts";

/** T of equations 6 and 7, seconds. */
const FADE = 0.6;
/** Sprites per indirection cell; cells are half a Poisson radius wide. */
export const PER_CELL = 12;
/** Floats per sprite: screen 2, weight, u, camera-relative position 3, v. */
export const SPRITE = 8;
export const MAX_SPRITES = 4096;
/** Velocity and inside tests are refreshed for one particle in this many each frame. */
const REFRESH = 32;
/** Each old particle looks for a hole beside it once in this many frames. */
const GROW = 8;
/** New particles per frame, so that a new view fills over several frames. */
const SPAWNS = 160;
/** No sprites where a pixel covers more water than this, metres: waves there are only roughness. */
const MAX_PIXEL = 0.5;
/** An active particle gives way only this far inside `d`, so a slow camera does not churn them. */
const CROWDED = 0.75;

interface Particle {
  x: number;
  y: number;
  /** On water, with a sprite, advected. Otherwise fixed to the screen. */
  inside: boolean;
  active: boolean;
  dead: boolean;
  born: number;
  stopped: number;
  /** Which frames this particle is refreshed in; its index in the list shifts. */
  readonly turn: number;
  /** Metres on the sea-level sphere, height above it, velocity. */
  readonly p: Float64Array;
  z: number;
  readonly v: Float64Array;
  /** Which part of the reference textures this sprite shows. */
  u: number;
  w: number;
}

export class Particles {
  readonly sprites = new Float32Array(MAX_SPRITES * SPRITE);
  cells = new Uint32Array(PER_CELL);
  columns = 1;
  rows = 1;
  /** Poisson radius and sprite radius, pixels. */
  radius = 32;
  count = 0;

  private list: Particle[] = [];
  private frame = 0;
  private now = 0;
  private spawned = 0;
  /** Camera of this frame. */
  private readonly eye: MVec3 = [0, 0, 0];
  private readonly right: MVec3 = [1, 0, 0];
  private readonly up: MVec3 = [0, 1, 0];
  private readonly forward: MVec3 = [0, 0, -1];
  private focal = 1;
  private width = 1;
  private height = 1;
  /** Active particles by screen cell of side d, as linked lists. */
  private head = new Int32Array(0);
  private readonly next = new Int32Array(MAX_SPRITES * 2);
  private readonly members: Particle[] = [];
  /** Ids in each indirection cell. */
  private used = new Uint8Array(0);
  private readonly covered = new Float64Array(128);
  private gridColumns = 0;
  private gridRows = 0;

  clear(): void {
    this.list.length = 0;
    this.count = 0;
    this.cells.fill(0);
  }

  /** `dt` moves the water and is 0 while paused; fades follow `now`, in seconds. */
  update(view: ViewState, width: number, height: number, flow: Flow, dt: number, now: number): void {
    this.now = now;
    this.width = width;
    this.height = height;
    this.radius = Math.max(8, height / 24);
    this.focal = height / 2 / Math.tan(view.fovY / 2);
    rotate(view.orientation, [1, 0, 0], this.right);
    rotate(view.orientation, [0, 1, 0], this.up);
    rotate(view.orientation, [0, 0, -1], this.forward);
    for (let i = 0; i < 3; i++) this.eye[i] = view.surfacePos[i];
    this.frame++;

    this.advect(flow, dt);
    this.thin();
    this.fill(flow);
    this.write();
  }

  private advect(flow: Flow, dt: number): void {
    const margin = this.radius;
    const list = this.list;
    let kept = 0;
    for (let i = 0; i < list.length; i++) {
      const q = list[i];
      const refresh = (q.turn + this.frame) % REFRESH === 0;
      if (q.inside) {
        const p = q.p;
        p[0] += q.v[0] * dt;
        p[1] += q.v[1] * dt;
        p[2] += q.v[2] * dt;
        if (!this.project(q)) continue;
        if (refresh) {
          const water = flow.sample(p[0], p[1], p[2]);
          if (water.depth > 0) {
            // Straight steps drift off the sphere.
            const k = PLANET.radius / Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
            p[0] *= k;
            p[1] *= k;
            p[2] *= k;
            q.z = water.z;
            flow.velocity(p[0], p[1], p[2], q.v);
          } else {
            this.stop(q);
          }
        }
        if (!q.active && this.now - q.stopped >= FADE) continue;
      } else {
        if (!q.active) continue;
        // The view may have turned water under a particle that sits on the screen.
        if ((q.turn + this.frame) % REFRESH === 0 && this.cast(q.x, q.y, flow)) continue;
      }
      if (q.x < -margin || q.y < -margin || q.x > this.width + margin || q.y > this.height + margin) continue;
      list[kept++] = q;
    }
    list.length = kept;
  }

  /** Screen position of a particle's world position; false behind the camera. */
  private project(q: Particle): boolean {
    const k = 1 + q.z / PLANET.radius;
    const x = q.p[0] * k - this.eye[0], y = q.p[1] * k - this.eye[1], z = q.p[2] * k - this.eye[2];
    const { right, up, forward } = this;
    const depth = x * forward[0] + y * forward[1] + z * forward[2];
    if (depth < 0.1) return false;
    q.x = this.width / 2 + (this.focal * (x * right[0] + y * right[1] + z * right[2])) / depth;
    q.y = this.height / 2 - (this.focal * (x * up[0] + y * up[1] + z * up[2])) / depth;
    return true;
  }

  private stop(q: Particle): void {
    // Stopping twice would restart the fade.
    if (!q.active) return;
    q.active = false;
    q.stopped = this.now;
  }

  /** Steps 4 and 5 of algorithm 2. Older particles win. */
  private thin(): void {
    const d = this.radius;
    this.gridColumns = Math.ceil(this.width / d) + 6;
    this.gridRows = Math.ceil(this.height / d) + 6;
    if (this.head.length !== this.gridColumns * this.gridRows) this.head = new Int32Array(this.gridColumns * this.gridRows);
    this.empty();
    for (const q of this.list) {
      if (!q.active) continue;
      if (this.near(q.x, q.y, CROWDED * d, false)) this.stop(q);
      else this.insert(q);
    }
    // In turns: done every frame, the same outside particles would be cast again and again.
    for (const q of this.list) {
      if ((q.turn + this.frame) % (REFRESH / 2) !== 0 || !q.active || q.inside || !this.near(q.x, q.y, 2 * d, true)) continue;
      q.active = false;
      q.dead = true;
    }
    let kept = 0;
    for (const q of this.list) if (!q.dead) this.list[kept++] = q;
    this.list.length = kept;
    this.empty();
    for (const q of this.list) if (q.active) this.insert(q);
  }

  private empty(): void {
    this.head.fill(-1);
    this.members.length = 0;
  }

  /** Grid column or row of a screen coordinate, with 3 spare cells on each side. */
  private slot(coordinate: number, count: number): number {
    return Math.max(0, Math.min(count - 1, Math.floor(coordinate / this.radius) + 3));
  }

  private insert(q: Particle): void {
    const cell = this.slot(q.y, this.gridRows) * this.gridColumns + this.slot(q.x, this.gridColumns);
    const i = this.members.push(q) - 1;
    this.next[i] = this.head[cell];
    this.head[cell] = i;
  }

  /** Whether an active particle (an inside one, if asked) lies within `limit` pixels. */
  private near(x: number, y: number, limit: number, inside: boolean): boolean {
    const reach = Math.ceil(limit / this.radius);
    const cx = this.slot(x, this.gridColumns), cy = this.slot(y, this.gridRows);
    for (let j = Math.max(0, cy - reach); j <= Math.min(this.gridRows - 1, cy + reach); j++) {
      for (let i = Math.max(0, cx - reach); i <= Math.min(this.gridColumns - 1, cx + reach); i++) {
        for (let k = this.head[j * this.gridColumns + i]; k >= 0; k = this.next[k]) {
          const q = this.members[k];
          if ((inside && !q.inside) || (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y) >= limit * limit) continue;
          return true;
        }
      }
    }
    return false;
  }

  /** Step 6 of algorithm 2: new particles on the boundary of the existing ones. */
  private fill(flow: Flow): void {
    const d = this.radius;
    const queue = this.list.filter((q) => q.active && (q.turn + this.frame) % GROW === 0);
    const full = Math.min(MAX_SPRITES, this.list.length + SPAWNS);
    // Seeds for parts of the screen with nothing to grow from.
    for (let y = d; y < this.height + d && this.list.length < full; y += 3 * d) {
      for (let x = d; x < this.width + d && this.list.length < full; x += 3 * d) {
        const sx = Math.min(this.width - 1, x + (Math.random() - 0.5) * d);
        const sy = Math.min(this.height - 1, y + (Math.random() - 0.5) * d);
        if (!this.near(sx, sy, 1.5 * d, false)) queue.push(this.spawn(sx, sy, flow));
      }
    }
    const blocked: number[] = [];
    for (let head = 0; head < queue.length && this.list.length < full; head++) {
      const q = queue[head];
      this.freeArcs(q, blocked);
      // `blocked` now holds the free intervals of the circle of radius d about q.
      while (blocked.length && this.list.length < full) {
        const at = blocked.length - 2;
        const from = blocked[at], to = blocked[at + 1];
        const angle = from + Math.random() * (to - from);
        const x = q.x + Math.cos(angle) * d * 1.001, y = q.y + Math.sin(angle) * d * 1.001;
        blocked.length = at;
        if (x < 0 || y < 0 || x >= this.width || y >= this.height || this.near(x, y, d, false)) continue;
        queue.push(this.spawn(x, y, flow));
        // What is left of this interval once the new disk covers its part.
        const half = Math.PI / 3;
        if (angle - half - from > 0.05) blocked.push(from, angle - half);
        if (to - angle - half > 0.05) blocked.push(angle + half, to);
      }
    }
  }

  /** Angles of the circle of radius d about q that no neighbour's disk covers. */
  private freeArcs(q: Particle, out: number[]): void {
    const d = this.radius;
    // Covered intervals as from, to pairs, kept sorted by `from`.
    const covered = this.covered;
    let n = 0;
    const cover = (from: number, to: number): void => {
      let i = n;
      for (; i > 0 && covered[i - 2] > from; i -= 2) {
        covered[i] = covered[i - 2];
        covered[i + 1] = covered[i - 1];
      }
      covered[i] = from;
      covered[i + 1] = to;
      n += 2;
    };
    const cx = this.slot(q.x, this.gridColumns), cy = this.slot(q.y, this.gridRows);
    for (let j = Math.max(0, cy - 2); j <= Math.min(this.gridRows - 1, cy + 2); j++) {
      for (let i = Math.max(0, cx - 2); i <= Math.min(this.gridColumns - 1, cx + 2); i++) {
        for (let k = this.head[j * this.gridColumns + i]; k >= 0 && n + 4 <= covered.length; k = this.next[k]) {
          const other = this.members[k];
          const dx = other.x - q.x, dy = other.y - q.y;
          const square = dx * dx + dy * dy;
          if (other === q || square >= 4 * d * d) continue;
          const half = Math.acos(Math.sqrt(square) / (2 * d));
          let from = Math.atan2(dy, dx) - half;
          if (from < 0) from += 2 * Math.PI;
          const to = from + 2 * half;
          cover(from, Math.min(to, 2 * Math.PI));
          if (to > 2 * Math.PI) cover(0, to - 2 * Math.PI);
        }
      }
    }
    out.length = 0;
    let end = 0;
    for (let i = 0; i < n; i += 2) {
      if (covered[i] > end) out.push(end, covered[i]);
      end = Math.max(end, covered[i + 1]);
    }
    if (end < 2 * Math.PI) out.push(end, 2 * Math.PI);
  }

  private spawn(x: number, y: number, flow: Flow): Particle {
    const q: Particle = this.cast(x, y, flow) ?? {
      x, y, inside: false, active: true, dead: false, born: this.now, stopped: 0, turn: this.spawned++,
      p: NOWHERE, z: 0, v: NOWHERE, u: 0, w: 0,
    };
    this.list.push(q);
    this.insert(q);
    return q;
  }

  /** The inside particle where the view ray through a pixel meets water, if it does. */
  private cast(x: number, y: number, flow: Flow): Particle | null {
    const { eye, right, up, forward, focal } = this;
    const a = (x - this.width / 2) / focal, b = (this.height / 2 - y) / focal;
    let dx = forward[0] + a * right[0] + b * up[0];
    let dy = forward[1] + a * right[1] + b * up[1];
    let dz = forward[2] + a * right[2] + b * up[2];
    const length = Math.hypot(dx, dy, dz);
    dx /= length;
    dy /= length;
    dz /= length;
    const radius = Math.hypot(eye[0], eye[1], eye[2]);
    const half = eye[0] * dx + eye[1] * dy + eye[2] * dz;

    // Rivers slope, so the surface is found by the secant method on the height
    // of the ray above the water nearest to it.
    let t0 = 0, f0 = radius - PLANET.radius - flow.sample(eye[0], eye[1], eye[2]).z;
    if (f0 <= 0) return null;
    let t = Math.min(4 * f0, 100);
    for (let i = 0; i < 6; i++) {
      const px = eye[0] + dx * t, py = eye[1] + dy * t, pz = eye[2] + dz * t;
      // Height of the ray, without subtracting two large numbers from each other.
      const height = radius - PLANET.radius + (t * (2 * half + t)) / (Math.hypot(px, py, pz) + radius);
      const water = flow.sample(px, py, pz);
      const f = height - water.z;
      if (Math.abs(f) < 0.02 + 0.002 * t) {
        if (water.depth <= 0) return null;
        const k = PLANET.radius / Math.hypot(px, py, pz);
        const q: Particle = {
          x, y, inside: true, active: true, dead: false, born: this.now, stopped: 0, turn: this.spawned++,
          p: Float64Array.of(px * k, py * k, pz * k), z: water.z, v: new Float64Array(3), u: Math.random(), w: Math.random(),
        };
        flow.velocity(q.p[0], q.p[1], q.p[2], q.v);
        return q;
      }
      // Not closing on the water: the ray leaves upwards.
      const rate = (f - f0) / (t - t0);
      if (rate >= 0) return null;
      t0 = t;
      f0 = f;
      t = Math.min(t - f / rate, MAX_PIXEL * focal);
      if (t <= 0 || t === t0) return null;
    }
    return null;
  }

  /** Sprite buffer and the screen-space indirection grid (section 5.2). */
  private write(): void {
    const cell = this.radius / 2;
    this.columns = Math.ceil(this.width / cell);
    this.rows = Math.ceil(this.height / cell);
    const size = this.columns * this.rows * PER_CELL;
    if (this.cells.length !== size) {
      this.cells = new Uint32Array(size);
      this.used = new Uint8Array(size / PER_CELL);
    } else {
      this.cells.fill(0);
      this.used.fill(0);
    }
    const { sprites, cells, used, eye, radius: r } = this;
    let n = 0;
    for (const q of this.list) {
      if (!q.inside) continue;
      // Equations 5 to 7.
      let weight = Math.min(((q.active ? this.now : q.stopped) - q.born) / FADE, 1);
      if (!q.active) weight *= Math.max(q.stopped - this.now + FADE, 0) / FADE;
      const k = 1 + q.z / PLANET.radius;
      const o = n * SPRITE;
      sprites[o] = q.x;
      sprites[o + 1] = q.y;
      sprites[o + 2] = weight;
      sprites[o + 3] = q.u;
      sprites[o + 4] = q.p[0] * k - eye[0];
      sprites[o + 5] = q.p[1] * k - eye[1];
      sprites[o + 6] = q.p[2] * k - eye[2];
      sprites[o + 7] = q.w;
      n++;
      const left = Math.max(0, Math.floor((q.x - r) / cell)), right = Math.min(this.columns - 1, Math.floor((q.x + r) / cell));
      const top = Math.max(0, Math.floor((q.y - r) / cell)), bottom = Math.min(this.rows - 1, Math.floor((q.y + r) / cell));
      for (let j = top; j <= bottom; j++) {
        for (let i = left; i <= right; i++) {
          // Cells the disk does not reach would waste their few places.
          const nx = Math.max(i * cell - q.x, 0, q.x - (i + 1) * cell), ny = Math.max(j * cell - q.y, 0, q.y - (j + 1) * cell);
          if (nx * nx + ny * ny >= r * r) continue;
          const at = j * this.columns + i;
          if (used[at] < PER_CELL) cells[at * PER_CELL + used[at]++] = n;
        }
      }
    }
    this.count = n;
  }
}

/** Shared by outside particles, which have no world position. */
const NOWHERE = new Float64Array(3);
