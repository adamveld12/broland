/**
 * Flying to another body by itself, holding an orbit and coming down to land.
 * Everything is reckoned in system axes and from the bodies' centres at the time
 * asked for, so their motion is followed and the navigator may change bodies.
 */
import { GRAVITATION, type Body, type Placed, type System } from "../bodies/body.ts";
import { upAt, whereUp } from "../bodies/shape.ts";
import { bodyRotation, bodySpin, bodyState, upBeside } from "../bodies/system.ts";
import type { Vec3 } from "../contracts.ts";
import type { Input } from "./input.ts";
import {
  add, addScaled, copy, cross, dot, length, normalize, quatConjugate, quatFromAxisAngle, quatFromUnitVectors,
  quatMul, quatNormalize, rotate, scale, sub, type MQuat, type MVec3,
} from "./math.ts";

/** A camera in the system frame. */
export interface Pose {
  readonly position: MVec3;
  readonly velocity: MVec3;
  /** Turns camera axes into system axes. */
  readonly orientation: MQuat;
}

/** "released" hands the camera back where it is, "walking" puts it down on the ground. */
export type Outcome = "travelling" | "released" | "walking";

/** Real seconds: the least a flight takes, and for each time its height grows or shrinks e-fold. */
const FLIGHT_TIME = 25;
const FOLD_TIME = 0.95;
const LANDING_TIME = 25;
const ORBIT_EASE = 2;
const SAMPLES = 400;
/** Added to the height that the pace of a flight follows, so that it leaves the ground briskly. */
const PACE_FLOOR = 3000;
/** Angle from the straight way out within which a flight leaves and arrives. */
const CLEAR = Math.acos(0.2);
/** Radii from the centre of the star, or of another body, that a flight past it keeps at least. */
const STAR_BERTH = 32;
const BODY_BERTH = 3;
/** Angle from the sun towards where one comes from, so that the arrival shows a terminator. */
const PHASE = 0.6;
/** Angle from the sun within which the ground counts as sunlit enough to land on. */
const DAYLIGHT = Math.acos(0.35);
/** Places tried for dry ground, each further out, and the angle to the last. */
const LANDING_TRIES = 300;
const LANDING_SPREAD = 0.8;
const EYE_HEIGHT = 1.8;
const MOUSE_SENSITIVITY = 0.002;
/** Mouse travel in pixels, forgotten over MOUSE_MEMORY, that ends a flight. */
const MOUSE_LIMIT = 6;
const MOUSE_MEMORY = 0.3;
const MOVE_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyC", "Space"];

const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const Z: Vec3 = [0, 0, 1];
const AHEAD: Vec3 = [0, 0, -1];

const clamp = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
/** Starts and ends with neither speed nor acceleration. */
const ease = (t: number): number => t * t * t * (t * (6 * t - 15) + 10);
/** The share of a way flown at `t`: from one end each step is as many times longer, to the other as many times shorter, `folds` e-folds each. */
const sweep = (t: number, folds: number): number => {
  const at = (x: number): number => 1 / (1 + Math.exp(-folds * x));
  return (at(2 * smooth(0, 1, t) - 1) - at(-1)) / (at(1) - at(-1));
};

const turnAxis: MVec3 = [0, 0, 0];
const turnBy: MQuat = [0, 0, 0, 1];

/** Unit vector `a` turned towards `b` by at most `by` radians. */
function turnToward(a: Vec3, b: Vec3, by: number, out: MVec3): MVec3 {
  cross(a, b, turnAxis);
  const sine = length(turnAxis);
  const angle = Math.atan2(sine, dot(a, b));
  // Dead ahead or astern, any axis across will do.
  if (sine < 1e-9) cross(a, Math.abs(a[2]) < 0.9 ? Z : X, turnAxis);
  normalize(turnAxis, turnAxis);
  return rotate(quatFromAxisAngle(turnAxis, Math.min(by, angle), turnBy), a, out);
}

const angleBetween = (a: Vec3, b: Vec3): number => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
/** `a` brought to within `most` radians of `b`. */
const within = (a: Vec3, b: Vec3, most: number, out: MVec3): MVec3 => turnToward(a, b, Math.max(0, angleBetween(a, b) - most), out);
const slerp = (a: Vec3, b: Vec3, share: number, out: MVec3): MVec3 => turnToward(a, b, angleBetween(a, b) * share, out);

export class Travel {
  /** The camera as last published, for whatever marks the bodies on the screen. */
  readonly position: MVec3 = [0, 0, 0];
  readonly orientation: MQuat = [0, 0, 0, 1];
  time = 0;
  /** The body the navigator is at: only its ground is known, so only there can one land. */
  private here!: Body;

  private state: "flight" | "orbit" | "landing" | null = null;
  private starting = false;
  /** Flown to, orbited or landed on. */
  private body!: Placed;
  private age = 0;
  private mouse = 0;

  // A flight: from where around which body, and the directions it was laid out with.
  private from!: Placed;
  private readonly u0: MVec3 = [0, 0, 0];
  private r0 = 0;
  private readonly line0: MVec3 = [0, 0, 0];
  private readonly sun0: MVec3 = [0, 0, 0];
  private readonly exit0: MVec3 = [0, 0, 0];
  private readonly entry0: MVec3 = [0, 0, 0];
  private readonly arrival0: MVec3 = [0, 0, 0];
  /** What it may have to go round, undefined for the star, and to which side. */
  private readonly passed: { readonly placed: Placed | undefined; readonly berth: number; readonly side: MVec3 }[] = [];
  /** How long the flight is up to each sample, in the pace it is flown at. */
  private readonly pace = new Float64Array(SAMPLES + 1);

  /** An orbit: centre to camera and the orbit's normal. */
  private readonly radial: MVec3 = [0, 0, 0];
  private readonly normal: MVec3 = [0, 0, 0];

  // A landing, in the body's surface axes.
  private readonly d0: MVec3 = [0, 0, 0];
  private readonly d1: MVec3 = [0, 0, 0];
  private h0 = 0;

  private readonly centre: MVec3 = [0, 0, 0];
  private readonly drift: MVec3 = [0, 0, 0];
  private readonly goal: MVec3 = [0, 0, 0];
  private readonly target: MVec3 = [0, 0, 0];
  private readonly n: MVec3 = [0, 0, 0];
  private readonly forward: MVec3 = [0, 0, 0];
  private readonly reference: MVec3 = [0, 0, 0];
  private readonly a: MVec3 = [0, 0, 0];
  private readonly b: MVec3 = [0, 0, 0];
  private readonly c: MVec3 = [0, 0, 0];
  private readonly other: MVec3 = [0, 0, 0];
  private readonly bow: MVec3 = [0, 0, 0];
  private readonly gap: MVec3 = [0, 0, 0];
  private readonly q: MQuat = [0, 0, 0, 1];
  private readonly lineTurn: MQuat = [0, 0, 0, 1];
  private readonly sunTurn: MQuat = [0, 0, 0, 1];

  constructor(private readonly system: System) {}

  get active(): boolean {
    return this.state !== null;
  }

  get orbiting(): boolean {
    return this.state === "orbit";
  }

  /** Whether the camera is near enough to a body, and clear of its ground, to circle it. */
  get canOrbit(): boolean {
    const placed = this.nearest(this.position, this.time);
    const { radius, maxHeight } = placed.body;
    const height = this.height(placed, this.position, this.time);
    return height > maxHeight + 1000 && height < 10 * radius;
  }

  get canLand(): boolean {
    return this.state === "orbit" && this.body.body === this.here;
  }

  see(position: Vec3, time: number, here: Body): void {
    copy(position, this.position);
    this.time = time;
    this.here = here;
  }

  fly(target: Placed): void {
    this.state = "flight";
    this.body = target;
    this.starting = true;
  }

  toggleOrbit(): void {
    if (this.state === "orbit") this.stop();
    else if (this.canOrbit) {
      this.state = "orbit";
      this.body = this.nearest(this.position, this.time);
      this.starting = true;
    }
  }

  land(): void {
    if (!this.canLand) return;
    this.state = "landing";
    this.starting = true;
  }

  stop(): void {
    this.state = null;
  }

  /**
   * Moves `pose`, which is at `t0`, to where the camera is at `t1`; `dt` is in
   * real seconds. `interrupt` or a movement key releases it where it is, at `t0`.
   * `ground` is the radius of the navigator's body's ground along a direction.
   */
  step(pose: Pose, t0: number, t1: number, dt: number, input: Input, interrupt: boolean, ground: (dir: Vec3) => number): Outcome {
    if (this.starting) {
      this.starting = false;
      this.age = 0;
      this.mouse = 0;
      if (this.state === "flight") this.layOut(pose, t0);
      else if (this.state === "orbit") this.enterOrbit(pose.position, t0);
      else this.layLanding(pose, t0, ground);
    }
    this.mouse = this.mouse * Math.exp(-dt / MOUSE_MEMORY) + Math.hypot(input.mouseX, input.mouseY);
    if (interrupt || MOVE_KEYS.some((key) => input.down(key)) || (this.state !== "orbit" && this.mouse > MOUSE_LIMIT)) {
      this.release(pose, t0);
      return "released";
    }
    this.age += dt;
    const nearest = this.nearest(pose.position, t0);
    bodyState(this.system, nearest, t0, this.centre, this.drift);
    sub(pose.position, this.centre, this.other);

    let outcome: Outcome = "travelling";
    if (this.state === "flight") this.flyOn(pose, t0, t1, dt);
    else if (this.state === "orbit") this.circle(pose, t0, t1, input);
    else outcome = this.descend(pose, t1, dt, ground);

    // The speed past the nearest body, on top of that body's own.
    bodyState(this.system, nearest, t1, this.centre, this.drift);
    sub(pose.position, this.centre, this.a);
    if (dt > 0) addScaled(this.drift, sub(this.a, this.other, this.a), 1 / dt, pose.velocity);
    return outcome;
  }

  /** The body that is nearest by its own size. */
  nearest(point: Vec3, time: number): Placed {
    let found = this.system.bodies[0]!;
    let least = Infinity;
    for (const placed of this.system.bodies) {
      const height = this.height(placed, point, time) / placed.body.radius;
      if (height < least) {
        least = height;
        found = placed;
      }
    }
    return found;
  }

  private height(placed: Placed, point: Vec3, time: number): number {
    bodyState(this.system, placed, time, this.c, this.drift);
    return length(sub(point, this.c, this.c)) - placed.body.radius;
  }

  private centreOf(placed: Placed, time: number, out: MVec3): MVec3 {
    bodyState(this.system, placed, time, out, this.drift);
    return out;
  }

  /** A gentle hand-over: no faster than the height in a second, which the flight then brakes. */
  private release(pose: Pose, time: number): void {
    this.state = null;
    const placed = this.nearest(pose.position, time);
    const most = Math.max(0, this.height(placed, pose.position, time));
    bodyState(this.system, placed, time, this.centre, this.drift);
    sub(pose.velocity, this.drift, this.a);
    const speed = length(this.a);
    if (speed > most) addScaled(this.drift, this.a, most / speed, pose.velocity);
  }

  /**
   * Out from the body left until the other is in sight past it, straight across,
   * and round that to its sunlit side.
   */
  private layOut(pose: Pose, time: number): void {
    const to = this.body;
    const from = (this.from = this.nearest(pose.position, time));
    sub(pose.position, this.centreOf(from, time, this.a), this.u0);
    this.r0 = length(this.u0);
    normalize(this.u0, this.u0);
    this.centreOf(to, time, this.b);
    normalize(scale(this.b, -1, this.sun0), this.sun0);
    if (from === to) turnToward(this.sun0, this.u0, PHASE, this.arrival0);
    else {
      normalize(sub(this.b, this.a, this.line0), this.line0);
      const back = scale(this.line0, -1, this.c);
      turnToward(this.sun0, back, PHASE, this.arrival0);
      within(this.arrival0, back, CLEAR, this.entry0);
      // A planet is as wide as the way there from its moons is long, so not towards its centre.
      addScaled(this.b, this.entry0, this.arrivalHeight(length(sub(this.b, this.a, this.c))), this.c);
      within(this.u0, normalize(sub(this.c, this.a, this.c), this.c), CLEAR, this.exit0);
      this.passed.length = 0;
      for (const placed of [undefined, ...this.system.bodies]) {
        if (placed === from || placed === to) continue;
        const berth = placed ? BODY_BERTH * placed.body.radius : STAR_BERTH * this.system.star.radius;
        const side: MVec3 = [0, 0, 0];
        const north = Math.abs(this.line0[2]) < 0.9 ? Z : X;
        normalize(addScaled(north, this.line0, -dot(north, this.line0), side), side);
        this.nearestOnLine(this.a, this.b, placed, time);
        // Over it or under it, whichever is nearer.
        if (dot(this.gap, side) < 0) scale(side, -1, side);
        this.passed.push({ placed, berth, side });
      }
    }

    const { pace } = this;
    const last = this.pathAt(0, time, this.goal);
    for (let i = 1; i <= SAMPLES; i++) {
      const point = this.pathAt(i / SAMPLES, time, this.target);
      let height = length(point) - this.system.star.radius;
      for (const placed of this.system.bodies) height = Math.min(height, this.height(placed, point, time));
      pace[i] = pace[i - 1]! + length(sub(point, last, this.c)) / (Math.max(0, height) + PACE_FLOOR);
      copy(point, last);
    }
  }

  /** Where on the line between two centres it comes nearest to a body or the star, as a share of the line; `gap` is then from that to there. */
  private nearestOnLine(start: Vec3, end: Vec3, placed: Placed | undefined, time: number): number {
    const { c, gap } = this;
    if (placed) this.centreOf(placed, time, gap);
    else gap.fill(0);
    sub(start, gap, gap);
    sub(end, start, c);
    const share = clamp(-dot(gap, c) / dot(c, c));
    addScaled(gap, c, share, gap);
    return share;
  }

  /** From the target's centre, where a flight from `apart` metres off starts to go round it. */
  private arrivalHeight(apart: number): number {
    const near = 2 * this.body.body.radius;
    return Math.max(near, Math.min(2 * near, 0.8 * apart));
  }

  /** The point at `s` in [0, 1] along the flight, with the bodies where they are at `time`. */
  private pathAt(s: number, time: number, out: MVec3): MVec3 {
    const { from, body: to, a, b, c } = this;
    const start = this.centreOf(from, time, a);
    const end = this.centreOf(to, time, b);
    quatFromUnitVectors(this.sun0, normalize(scale(end, -1, c), c), this.sunTurn);
    const arrival = rotate(this.sunTurn, this.arrival0, this.n);
    const near = 2 * to.body.radius;
    if (from === to) {
      const rise = this.r0 < near ? Math.min(1, s / 0.5) ** 4 : smooth(0, 1, s);
      slerp(this.u0, arrival, smooth(0.15, 1, s), c);
      return addScaled(end, c, this.r0 + (near - this.r0) * rise, out);
    }
    quatFromUnitVectors(this.line0, normalize(sub(end, start, c), c), this.lineTurn);
    // Where the line from one to the other runs through something, a bow past it.
    const apart = length(sub(end, start, c));
    const share = sweep((s - 0.4) / 0.35, Math.log(apart / to.body.radius));
    const { bow } = this;
    bow.fill(0);
    for (const { placed, berth, side } of this.passed) {
      const nearest = this.nearestOnLine(start, end, placed, time);
      const off = 2 * berth * (1 - smooth(berth, 2 * berth, length(this.gap)));
      if (off > 0 && nearest > 0 && nearest < 1) addScaled(bow, side, off * smooth(share < nearest ? 0 : 1, nearest, share), bow);
    }
    // Around the body left: out, and no further round than it takes to see past it.
    const high = Math.max(this.r0, 3 * from.body.radius);
    slerp(this.u0, rotate(this.lineTurn, this.exit0, c), smooth(0.15, 0.4, s), c);
    addScaled(start, c, this.r0 + (high - this.r0) * Math.min(1, s / 0.55) ** 4, a);
    // Around the one arrived at: in from this side, then round to the sunlit one.
    slerp(rotate(this.lineTurn, this.entry0, c), arrival, smooth(0.75, 1, s), c);
    addScaled(end, c, near + (this.arrivalHeight(apart) - near) * clamp((1 - s) / 0.4) ** 4, b);
    return add(addScaled(a, sub(b, a, c), share, out), bow, out);
  }

  private flyOn(pose: Pose, t0: number, t1: number, dt: number): void {
    const { from, body: to, pace, u0, a, b, n, goal } = this;
    const x = Math.min(1, this.age / Math.max(FLIGHT_TIME, FOLD_TIME * pace[SAMPLES]!));
    const wanted = ease(x) * pace[SAMPLES]!;
    let low = 0, high = SAMPLES;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (pace[mid]! < wanted) low = mid;
      else high = mid;
    }
    const s = (low + clamp((wanted - pace[low]!) / (pace[high]! - pace[low]!))) / SAMPLES;

    // Low down the start turns with the ground under it.
    const spin = bodySpin(this.system, from, a);
    const rate = length(spin);
    rotate(quatFromAxisAngle(normalize(spin, b), rate * (t1 - t0) * (1 - smooth(0, 0.15, s)), this.q), u0, u0);
    this.pathAt(s, t1, pose.position);

    // Face the target, but never into the ground that is being left.
    normalize(sub(this.centreOf(to, t1, a), pose.position, a), goal);
    sub(pose.position, this.centreOf(from, t1, b), n);
    const distance = length(n);
    const up = upBeside(this.system, from, n, t1, this.gap);
    normalize(n, n);
    const dip = Math.acos(Math.min(1, from.body.radius / distance)) - 0.15;
    const lowest = -(dip + (Math.PI / 2 - dip) * smooth(0.3, 0.8, s));
    if (Math.asin(Math.max(-1, Math.min(1, dot(goal, n)))) < lowest) {
      const level = addScaled(goal, n, -dot(goal, n), a);
      if (length(level) < 1e-6) addScaled(rotate(pose.orientation, Y, a), n, -dot(a, n), level);
      addScaled(scale(normalize(level, level), Math.cos(lowest), goal), n, Math.sin(lowest), goal);
    }
    // Upright: the ground level when leaving, the target's north at the end.
    rotate(bodyRotation(this.system, to, t1, this.q), Z, b);
    const k = smooth(0.2, 0.7, s);
    addScaled(scale(up, 1 - k, this.reference), b, k, this.reference);
    this.steer(pose.orientation, goal, this.reference, 2.5 * smooth(0, 3, this.age), dt);

    if (x >= 1) {
      this.state = "orbit";
      this.age = 0;
      this.enterOrbit(pose.position, t1);
    }
  }

  /** Turns the view towards `goal`, and rolls its up towards `up`. */
  private steer(orientation: MQuat, goal: Vec3, up: Vec3, rate: number, dt: number): void {
    const { forward, a, b, q } = this;
    const share = 1 - Math.exp(-rate * dt);
    rotate(orientation, AHEAD, forward);
    turnToward(forward, goal, angleBetween(forward, goal) * share, a);
    quatMul(quatFromUnitVectors(forward, a, q), orientation, orientation);
    rotate(orientation, X, b);
    const x = dot(up, b);
    const y = dot(up, rotate(orientation, Y, b));
    quatMul(quatFromAxisAngle(a, Math.atan2(x, y) * Math.hypot(x, y) * share, q), orientation, orientation);
    quatNormalize(orientation, orientation);
  }

  /** Eastward over the point below, or any way over a pole. */
  private enterOrbit(position: Vec3, time: number): void {
    const { radial, normal, a, b } = this;
    sub(position, this.centreOf(this.body, time, a), radial);
    cross(rotate(bodyRotation(this.system, this.body, time, this.q), Z, a), radial, b);
    if (length(b) < 1e-3 * length(radial)) cross(radial, X, b);
    normalize(cross(radial, b, normal), normal);
  }

  private circle(pose: Pose, t0: number, t1: number, input: Input): void {
    const { radial, q, a } = this;
    const rate = Math.sqrt((GRAVITATION * this.body.body.mass) / length(radial) ** 3);
    quatFromAxisAngle(this.normal, rate * (t1 - t0) * smooth(0, ORBIT_EASE, this.age), q);
    rotate(q, radial, radial);
    add(this.centreOf(this.body, t1, a), radial, pose.position);
    // The view goes round with the orbit, and the mouse looks about on top of that.
    const { orientation } = pose;
    quatMul(q, orientation, orientation);
    quatMul(orientation, quatFromAxisAngle(Y, -input.mouseX * MOUSE_SENSITIVITY, q), orientation);
    quatMul(orientation, quatFromAxisAngle(X, -input.mouseY * MOUSE_SENSITIVITY, q), orientation);
    quatNormalize(orientation, orientation);
  }

  private layLanding(pose: Pose, time: number, ground: (dir: Vec3) => number): void {
    const { d0, d1, a, b, q } = this;
    quatConjugate(bodyRotation(this.system, this.body, time, q), q);
    const centre = this.centreOf(this.body, time, a);
    rotate(q, sub(pose.position, centre, b), d0);
    const distance = length(d0);
    normalize(d0, d0);
    const sun = rotate(q, normalize(scale(centre, -1, b), b), b);
    // Lit is where the sun stands high over level ground.
    const below = whereUp(this.body.body, within(upAt(this.body.body, d0, this.goal), sun, DAYLIGHT, this.goal), this.goal);
    copy(below, d1);
    const { radius, sea } = this.body.body;
    // Out along a spiral until it is dry; at sea if nothing near is.
    const side = normalize(cross(below, Math.abs(below[2]) < 0.9 ? Z : X, this.c), this.c);
    const across = cross(below, side, this.other);
    for (let i = 1; sea && ground(d1) < radius + 2 && i < LANDING_TRIES; i++) {
      const out = LANDING_SPREAD * Math.sqrt(i / LANDING_TRIES);
      addScaled(addScaled(below, side, out * Math.cos(i * 2.4), this.n), across, out * Math.sin(i * 2.4), this.n);
      if (dot(normalize(this.n, this.n), sun) > Math.cos(DAYLIGHT)) copy(this.n, d1);
    }
    this.h0 = distance - ground(d1);
  }

  /** Over the spot while high, then straight down, levelling the view on the way. */
  private descend(pose: Pose, time: number, dt: number, ground: (dir: Vec3) => number): Outcome {
    const { d0, d1, n, a, b, goal, q } = this;
    const x = Math.min(1, this.age / LANDING_TIME);
    bodyRotation(this.system, this.body, time, q);
    const dir = slerp(d0, d1, smooth(0, 0.35, x), a);
    const distance = ground(d1) + EYE_HEIGHT * (this.h0 / EYE_HEIGHT) ** (1 - ease(x));
    rotate(q, dir, n);
    addScaled(this.centreOf(this.body, time, b), n, distance, pose.position);
    upBeside(this.system, this.body, sub(pose.position, b, n), time, n);

    // Which way the view is headed: its forward when level, its up when looking down.
    add(rotate(pose.orientation, AHEAD, a), rotate(pose.orientation, Y, b), a);
    normalize(addScaled(a, n, -dot(a, n), a), a);
    const pitch = -1.2 * (1 - smooth(0.3, 0.95, x));
    addScaled(scale(a, Math.cos(pitch), goal), n, Math.sin(pitch), goal);
    this.steer(pose.orientation, goal, n, 4 * smooth(0, 2, this.age), dt);
    if (x < 1) return "travelling";
    this.state = null;
    return "walking";
  }
}
