/**
 * The other players' planes: where each is now, from the states that came, their
 * names over the view, and the list of the nearest. See docs/design/bushwhacker.md.
 */
import type { Vec3, ViewState } from "../../../src/contracts.ts";
import type { Scene } from "../../../src/scene.ts";
import { MarkLayer } from "../../../src/shell/markers.ts";
import { fleet } from "./fleet.ts";
import type { PlaneId } from "./flight.ts";

/** Milliseconds: a tick of the sender's clock, which its sequence counts, and how far in the past planes are shown. */
export const TICK = 100;
const DELAY = 250;
/** Milliseconds of silence after which what came before says nothing about what comes now. */
const GAP = 5000;
/** How much the estimate of a clock may rise, and how fast the clock in use follows it: milliseconds a millisecond. */
const DRIFT = 0.001, SLEW = 0.05;
/** Ticks a plane is carried on past its last state. */
const AHEAD = 15;
/** Metres a second above which a move is a jump, not a flight. */
const JUMP = 1000;
const KEPT = 16;
/** Metres: how far planes have names, and are drawn. */
const NAMED = 150_000, DRAWN = 5_000;
const MARKS = 10, MOST_DRAWN = 64;

/** East, north and up at a place, as unit vectors in surface axes. */
export function local([x, y, z]: Vec3): [east: Vec3, north: Vec3, up: Vec3] {
  const length = Math.hypot(x, y, z), flat = Math.hypot(x, y);
  const ux = x / length, uy = y / length, uz = z / length;
  const ex = -y / flat, ey = x / flat;
  return [[ex, ey, 0], [-uz * ey, uz * ex, flat / length], [ux, uy, uz]];
}

/**
 * The model's axes, x right, y up and z aft, in surface axes, of an attitude at a
 * place: yaw clockwise from north, pitch nose up, roll right wing down; as the kit's `axes`.
 */
export function attitude(position: Vec3, roll: number, pitch: number, yaw: number, out: number[][]): void {
  const [east, north, up] = local(position);
  const a = Math.sin(yaw), b = Math.cos(yaw), c = Math.cos(pitch), d = Math.sin(pitch), u = Math.cos(roll), v = Math.sin(roll);
  // East, north and up of right, up and back.
  const rows = [
    [b * u + a * d * v, -a * u + b * d * v, -c * v],
    [b * v - a * d * u, -a * v - b * d * u, c * u],
    [-a * c, -b * c, -d],
  ];
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) out[i][k] = rows[i][0] * east[k] + rows[i][1] * north[k] + rows[i][2] * up[k];
}

/** A state as it came: `tick` is the sequence without its wrapping. */
interface Snapshot {
  tick: number;
  x: number; y: number; z: number;
  roll: number; pitch: number; yaw: number;
  speed: number;
  bits: number;
}

const turn = (from: number, to: number, k: number): number => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;

/** Another player's plane. */
export class Other {
  private readonly states: Snapshot[] = [];
  private arrived = 0;
  /** The sender's clock against this one: the estimate, and the one in use. */
  private offset = 0;
  private clock = 0;
  private shownAt = 0;

  /** Where it is shown, after `show`: surface axes, the model's axes, m/s and the packet's bits. */
  readonly position: [number, number, number] = [0, 0, 0];
  readonly axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  speed = 0;
  bits = 0;
  /** Metres from the camera. */
  distance = 0;

  constructor(public name: string, public plane: PlaneId) {}

  /** Whether a state has come. */
  get seen(): boolean {
    return this.states.length > 0;
  }

  /** Takes a record's 23 bytes of state, at `at` in `data`, that came at `now`. */
  receive(data: DataView, at: number, now: number): void {
    if (now - this.arrived > GAP) this.states.length = 0;
    const last = this.states.at(-1);
    let tick = data.getUint16(at, true);
    if (last) {
      // The signed difference of 16 bits.
      const step = ((tick - last.tick) << 16) >> 16;
      if (step <= 0) return;
      tick = last.tick + step;
    }
    const offset = now - tick * TICK;
    this.offset = last ? Math.min(this.offset + (now - this.arrived) * DRIFT, offset) : offset;
    if (!last) this.clock = offset;
    this.arrived = now;
    const s = this.states.length < KEPT ? ({} as Snapshot) : this.states.shift()!;
    s.tick = tick;
    s.x = data.getInt32(at + 2, true) / 100;
    s.y = data.getInt32(at + 6, true) / 100;
    s.z = data.getInt32(at + 10, true) / 100;
    s.roll = (data.getInt16(at + 14, true) * Math.PI) / 32768;
    s.pitch = (data.getInt16(at + 16, true) * Math.PI) / 32768;
    s.yaw = (data.getInt16(at + 18, true) * Math.PI) / 32768;
    s.speed = data.getUint16(at + 20, true) / 10;
    s.bits = data.getUint8(at + 22);
    this.states.push(s);
  }

  /** Puts the plane where it was a moment before `now`, by its sender's clock. */
  show(now: number): void {
    const { states } = this;
    if (!states.length) return;
    // A better estimate of the clock is taken up slowly, so that the plane does not jump or go back.
    const most = (now - this.shownAt) * SLEW, off = this.offset - this.clock;
    this.clock += Math.abs(off) > 1000 ? off : Math.max(-most, Math.min(most, off));
    this.shownAt = now;
    const tick = (now - DELAY - this.clock) / TICK;
    // The two states about that time, or the last two.
    let i = states.length - 1;
    while (i > 0 && states[i - 1].tick > tick) i--;
    const b = states[i], a = states[i - 1] ?? b;
    let k = a === b ? 1 : Math.max(0, (Math.min(tick, b.tick + AHEAD) - a.tick) / (b.tick - a.tick));
    if (a !== b && Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > (JUMP * (b.tick - a.tick) * TICK) / 1000) k = 1;
    const p = this.position;
    p[0] = a.x + (b.x - a.x) * k;
    p[1] = a.y + (b.y - a.y) * k;
    p[2] = a.z + (b.z - a.z) * k;
    attitude(p, turn(a.roll, b.roll, k), turn(a.pitch, b.pitch, k), turn(a.yaw, b.yaw, k), this.axes);
    this.speed = b.speed;
    this.bits = k < 1 ? a.bits : b.bits;
  }
}

export interface Nearby { name: string; plane: PlaneId; distance: number }

const NOBODY: ReadonlyMap<number, Other> = new Map();

/** Draws the other planes and their names. */
export function otherPlanes(scene: Scene, ui: HTMLElement, radius: number) {
  const planes = fleet(scene);
  const layer = new MarkLayer(ui);
  // The game hides the engine's marks, not these.
  layer.element.classList.add("others");
  const marks = Array.from({ length: MARKS }, () => ({ marker: layer.add(""), name: "" }));
  let others = NOBODY;
  /** Those with a state, nearest first; kept between frames. */
  const near: Other[] = [];
  const drawn: Other[] = [];
  let texts = 0;

  /** Whether the planet lies between the camera and a place `dx, dy, dz` from it. */
  function hidden(view: ViewState, at: Vec3, dx: number, dy: number, dz: number): boolean {
    const s = view.surfacePos;
    const length2 = dx * dx + dy * dy + dz * dz;
    const t = Math.max(0, Math.min(1, -(s[0] * dx + s[1] * dy + s[2] * dz) / length2));
    return Math.hypot(s[0] + t * dx, s[1] + t * dy, s[2] + t * dz) < Math.min(radius, Math.hypot(...at)) - 10;
  }

  return {
    /** Call each frame in the scene's pass; `from` is the server's others, or nothing when alone. */
    draw(pass: GPURenderPassEncoder, view: ViewState, from: ReadonlyMap<number, Other> | undefined): void {
      others = from ?? NOBODY;
      const now = performance.now();
      const s = view.surfacePos;
      near.length = drawn.length = 0;
      for (const other of others.values()) {
        if (!other.seen) continue;
        other.show(now);
        const p = other.position;
        other.distance = Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]);
        near.push(other);
      }
      near.sort((a, b) => a.distance - b.distance);
      for (let i = 0; i < near.length && i < MOST_DRAWN && near[i].distance < DRAWN; i++) drawn.push(near[i]);
      planes.draw(pass, view, drawn, now);

      for (let i = 0; i < MARKS; i++) {
        const mark = marks[i], { marker } = mark, other = near[i];
        marker.visible = false;
        if (!other || other.distance > NAMED) continue;
        const p = other.position;
        const dx = p[0] - s[0], dy = p[1] - s[1], dz = p[2] - s[2];
        layer.place(marker, view.orientation, view.fovY, dx, dy, dz);
        marker.visible = marker.point.onScreen;
        if (!marker.visible) continue;
        marker.dimmed = hidden(view, p, dx, dy, dz);
        if (mark.name !== other.name) marker.rename((mark.name = other.name));
      }
      const textDue = now - texts >= 100;
      if (textDue) texts = now;
      layer.draw(textDue);
    },
    /** The nearest to `from` within 150 km, for a list. */
    nearest(from: Vec3, count = MARKS): Nearby[] {
      return [...others.values()]
        .filter((other) => other.seen)
        .map(({ name, plane, position }) => ({ name, plane, distance: Math.hypot(position[0] - from[0], position[1] - from[1], position[2] - from[2]) }))
        .filter((other) => other.distance <= NAMED)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, count);
    },
  };
}
