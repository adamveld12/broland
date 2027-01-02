/** Camera movement: flying, walking, collision and reference-frame switching. */
import { gravityOf, type Body, type Placed, type Star, type System } from "../bodies/body.ts";
import { levelHeight, upAt } from "../bodies/shape.ts";
import { bodyState, takeoverRadius } from "../bodies/system.ts";
import { DECK_STEP, LIGHT_SPEED, type FrameId, type HeightField, type Quat, type Vec3, type ViewState } from "../contracts";
import { smoothstep } from "../planet/biomes";
import { iceCarries } from "../rivers/ice";
import { CLEARANCE, groundRadius, sweepBall, sweepPlanet } from "./collide";
import { route, type Target } from "./follow";
import { Frames } from "./frames";
import { Input } from "./input";
import {
  add, addScaled, copy, cross, dot, length, normalize, quatConjugate, quatCopy, quatFromAxisAngle,
  quatFromBasis, quatFromUnitVectors, quatMul, quatNormalize, rotate, scale, set, sub,
  type MQuat, type MVec3,
} from "./math";
import { findSpawn, type SpawnFilter } from "./spawn";
import { Travel, type Pose } from "./travel";
import { Water } from "./water";

export * from "./math";
export * from "./frames";

const MAX_DT = 0.1;
/** A driven clock that moved further than this in one frame (s) has jumped. */
const DRIVE_JUMP = 1800;
const FOV_Y = Math.PI / 3;
const MOUSE_SENSITIVITY = 0.002;
const PITCH_LIMIT = 1.55;
const ROLL_RATE = 1.5;
const MAX_SPEED = 100 * LIGHT_SPEED;
const MIN_SPEED = 2;
const ACCEL_TIME = 0.2;
/** Share of the height flown in a second, at wheel 1; Shift flies this many times it, whatever the height. */
const CRUISE = 0.25;
const BOOST = 4;
/**
 * m/s flown however low it is, at wheel 1, and how many times that with Shift. It
 * comes in between these heights, metres, so that lift-off and landing stay slow.
 */
const LOW = 50;
const LOW_BOOST = 6;
const LOW_FROM = 2;
const LOW_FULL = 10;
/** The most of it in a second on a small moon, as a share of its radius. */
const LOW_SHARE = 0.01;
/** Time constant with which Shift and the wheel change the speed. */
const THROTTLE_TIME = 0.3;
/** Time constant with which the speed follows the height of the ground below, so that a ridge does not jerk it. */
const TERRAIN_TIME = 0.5;
const EYE_HEIGHT = 1.8;
const WALK_SPEED = 5;
const SPRINT_SPEED = 10;
const WALK_ACCEL_TIME = 0.1;
/** Water deeper than this is swum; the lower bound to stand up again keeps the edge from flickering. */
const SWIM_DEPTH = 1.2;
const STAND_DEPTH = 1.1;
const SWIM_SPEED = 2;
const SWIM_SPRINT_SPEED = 3.5;
/** Share of walking speed lost in water SWIM_DEPTH deep. */
const WADE_DRAG = 0.6;
/** Width over which the eye passes from standing on the seabed to floating. */
const FLOAT_BLEND = 0.2;
/** Flight speeds between which clearance goes from the wave at the camera to the highest possible wave. */
const WAVE_BOUND_FROM = 10;
const WAVE_BOUND_FULL = 50;
/** Metres above the waves up to which slow flight rises and falls with them, and from which it does not. */
const RIDE_FULL = 6;
const RIDE_NONE = 14;
const JUMP_SPEED = 4.5;
/** Seconds that a jump lasts at most: from a small moon, a leap at full speed would take most of an hour. */
const LONGEST_LEAP = 120;
const WALK_TOGGLE_HEIGHT = 50;
/** Below the first altitude the view levels fully; above the second not at all. */
const LEVEL_FULL = 2_000;
const LEVEL_NONE = 50_000;
/** Frame boundaries, entry and exit apart so that hovering cannot flicker. */
const SURFACE_ENTER = 90_000;
const SURFACE_EXIT = 110_000;
/** Metres kept from the star, and radii from the centre of a body whose ground is not there: near enough to see it as a ball only. */
const STAR_CLEARANCE = 1000;
const HELD_OFF = 5;
const FOLLOW_TURN_TIME = 0.8;
/** Slowest a followed route is flown, so that it can lift off from the ground. */
const FOLLOW_MIN_SPEED = 20;
/** Mouse travel in pixels, forgotten over FOLLOW_MOUSE_MEMORY, that ends following. */
const FOLLOW_MOUSE_LIMIT = 6;
const FOLLOW_MOUSE_MEMORY = 0.3;
const TARGETS: readonly Target[] = ["sun", "planet", "start"];
const ORIGIN: Vec3 = [0, 0, 0];
const wrap = (x: number, range: number): number => ((x % range) + range) % range;

/** Where the camera is and when, as it is saved. */
export interface CameraState {
  readonly frame: FrameId;
  readonly position: Vec3;
  readonly orientation: Quat;
  readonly walking: boolean;
  readonly time: number;
  readonly weatherTime: number;
}

/** A view from a position, along `forward`, surface frame; `up` is the planet's vertical if left out. */
export interface CameraPose {
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly up?: Vec3;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export class Navigator {
  // Of the body the camera is at.
  private placed!: Placed;
  private body!: Body;
  private frames!: Frames;
  /** Whole days of the year; the part of a day over counts as the last. */
  yearDays!: number;
  private gravity!: number;
  /** Radius within which it takes over. */
  private influence!: number;
  private water!: Water;
  private readonly input: Input;
  private readonly star: Star;
  /** Flies and orbits by itself; the shell tells it where to. */
  readonly travel: Travel;
  private readonly pose: Pose = { position: [0, 0, 0], velocity: [0, 0, 0], orientation: [0, 0, 0, 1] };
  private readonly groundAt = (dir: Vec3): number => groundRadius(this.body.radius, this.field, dir, this.water.still);
  /** What is walked on and flown over: the ground of the globe that is shown. */
  field!: HeightField;
  private suitable!: SpawnFilter;
  /** Shift and the wheel as the speed feels them, eased. */
  private boost = 0;
  private wheel = 1;
  /** Radius of the ground below as the speed feels it, eased; NaN takes it as it is. */
  private floor = NaN;
  private time = 0;
  /** Time that has run by, unlike `time` not moved by setting the clock: what the weather has lived through. */
  private weatherTime = 0;
  /** Counts the times the clock has been set. */
  jumps = 0;
  private readonly sunAt: MVec3 = [0, 0, 0];
  private frame: FrameId = "surface";
  // Camera state in the active frame.
  private readonly pos: MVec3 = [0, 0, 0];
  private readonly vel: MVec3 = [0, 0, 0];
  private readonly orient: MQuat = [0, 0, 0, 1];
  private walking = true;
  private grounded = true;
  private swim = false;
  /** Water depth under a walking player, 0 on land. */
  private depth = 0;
  /** `Rivers.iceAt`; nothing freezes until it is set. */
  iceAt: (dir: Vec3) => number = () => -Infinity;
  private followed: Target | null = null;
  /** Where someone else has put the camera: see `hold`. */
  private held: { position: MVec3; orientation: MQuat } | null = null;
  /** Whether the camera has been moved to a held pose before, so that the next move has a velocity. */
  private carried = false;
  private followAge = 0;
  private followMouse = 0;
  /** The spawn point on the ground of each body that has been asked for, surface frame. */
  private readonly starts = new Map<Body, Vec3>();
  private readonly goal: MVec3 = [0, 0, 0];
  private readonly heading: MVec3 = [0, 0, 0];

  private readonly prevPos: MVec3 = [0, 0, 0];
  private readonly up: MVec3 = [0, 0, 0];
  private readonly right: MVec3 = [0, 0, 0];
  private readonly camUp: MVec3 = [0, 0, 0];
  private readonly forward: MVec3 = [0, 0, 0];
  private readonly target: MVec3 = [0, 0, 0];
  private readonly a: MVec3 = [0, 0, 0];
  private readonly b: MVec3 = [0, 0, 0];
  private readonly c: MVec3 = [0, 0, 0];
  private readonly centre: MVec3 = [0, 0, 0];
  private readonly q: MQuat = [0, 0, 0, 1];

  private readonly surfacePos: MVec3 = [0, 0, 0];
  private readonly planetPos: MVec3 = [0, 0, 0];
  private readonly systemPos: MVec3 = [0, 0, 0];
  private readonly viewOrientation: MQuat = [0, 0, 0, 1];
  private readonly sunOffset: MVec3 = [0, 0, 0];
  private readonly state: Mutable<ViewState>;

  private opening: CameraState | null = null;

  /** It has no place until `begin`. */
  constructor(private readonly system: System, placed: Placed, canvas: HTMLCanvasElement) {
    this.star = system.star;
    this.adopt(placed);
    this.input = new Input(canvas);
    this.travel = new Travel(system);
    this.state = {
      time: 0,
      weatherTime: 0,
      frame: this.frame,
      surfacePos: this.surfacePos,
      planetPos: this.planetPos,
      systemPos: this.systemPos,
      orientation: this.viewOrientation,
      fovY: FOV_Y,
      sunOffset: this.sunOffset,
      speed: 0,
      altitudeSea: null,
      altitudeGround: null,
      walking: this.walking,
      swimming: false,
      boost: false,
    };
  }

  /** Stands the player on `field` at a suitable place to start. */
  begin(field: HeightField, suitable: SpawnFilter): void {
    this.field = field;
    this.suitable = suitable;
    this.stand(normalize(this.start));
    this.publish();
  }

  /**
   * Makes `placed` the body the camera is at, with `field` as its ground. The camera stays where it
   * is in the system, with its motion and its direction of view.
   */
  enter(placed: Placed, field: HeightField, suitable: SpawnFilter): void {
    const { frames: from, frame, pos, vel, orient, held, time } = this;
    from.convertVelocity(vel, pos, frame, "system", time, vel);
    from.convertPosition(pos, frame, "system", time, pos);
    from.convertOrientation(orient, frame, "system", time, orient);
    if (held) {
      from.convertPosition(held.position, "surface", "system", time, held.position);
      from.convertOrientation(held.orientation, "surface", "system", time, held.orientation);
    }
    this.adopt(placed);
    this.field = field;
    this.suitable = suitable;
    const { frames: to } = this;
    this.frame = held ? "surface" : "planet";
    to.convertVelocity(vel, pos, "system", this.frame, time, vel);
    to.convertPosition(pos, "system", this.frame, time, pos);
    to.convertOrientation(orient, "system", this.frame, time, orient);
    if (held) {
      to.convertPosition(held.position, "system", "surface", time, held.position);
      to.convertOrientation(held.orientation, "system", "surface", time, held.orientation);
    }
    this.floor = NaN;
    // The planet and start that were faced are not this body's.
    if (this.followed !== "sun") this.followed = null;
    this.publish();
  }

  private adopt(placed: Placed): void {
    const { body } = placed;
    this.placed = placed;
    this.body = body;
    this.water = new Water(body.sea);
    this.frames = new Frames(this.system, placed);
    this.yearDays = Math.floor(this.frames.year / body.day);
    this.gravity = gravityOf(body);
    this.influence = takeoverRadius(this.system, placed);
  }

  private get start(): Vec3 {
    let start = this.starts.get(this.body);
    if (!start) {
      const { body, field, water: { still } } = this;
      const dir = findSpawn(body, field, this.sunDirection(), still, this.suitable);
      start = scale(dir, groundRadius(body.radius, field, dir, still), dir);
      this.starts.set(this.body, start);
    }
    return start;
  }

  /** The same object, and the same arrays in it, are rewritten by every `update`. */
  get view(): ViewState {
    return this.state;
  }

  get swimming(): boolean {
    return this.swim;
  }

  set pointerLook(on: boolean) {
    this.input.pointerLook = on;
  }

  /** While the editor is open: whether the left button, down now, turns the view. */
  set leftTurns(on: boolean) {
    this.input.leftTurns = on;
  }

  /** Space, held to turn the view, stops climbing until it is pressed again. */
  releaseSpace(): void {
    this.input.release("Space");
  }

  /** Call once per frame before `update`: the wave height at the camera and the largest possible wave. */
  setWater(waveHeight: number, maxWave: number): void {
    this.water.level = waveHeight;
    this.water.max = maxWave;
  }

  update(dtReal: number, timeScale: number): ViewState {
    const dt = Math.min(Math.max(dtReal, 0), MAX_DT);
    const t0 = this.time;
    const t1 = t0 + dt * timeScale;
    this.water.step(dt);
    this.weatherTime += dt * timeScale;

    const toggled = this.input.takeToggle();
    if (this.held) {
      // Keys pressed meanwhile are dropped, not kept for later.
      this.input.takeFollow();
      this.travel.stop();
      this.carry(dt);
      this.time = t1;
      this.input.consume();
      this.publish();
      return this.state;
    }
    if (this.travel.active && this.travelled(toggled, dt, t0, t1)) {
      this.input.consume();
      this.publish();
      return this.state;
    }
    if (toggled) this.toggleWalk();
    this.selectTarget(dt);
    if (this.walking) {
      this.look(1, dt);
      this.walk(dt);
      this.time = t1;
    } else {
      this.fly(dt, t0, t1);
      this.time = t1;
      this.switchFrames();
      this.aim(dt);
    }
    this.input.consume();
    this.publish();
    return this.state;
  }

  /** One frame of travel; false when it has just handed the camera back, at `t0`, to be flown as usual. */
  private travelled(interrupt: boolean, dt: number, t0: number, t1: number): boolean {
    const { frames, frame, pos, vel, orient, pose } = this;
    frames.convertPosition(pos, frame, "system", t0, pose.position);
    frames.convertVelocity(vel, pos, frame, "system", t0, pose.velocity);
    frames.convertOrientation(orient, frame, "system", t0, pose.orientation);
    interrupt = this.input.takeFollow() !== 0 || interrupt;
    const outcome = this.travel.step(pose, t0, t1, dt, this.input, interrupt, this.groundAt);
    this.walking = false;
    this.swim = false;
    this.followed = null;
    this.floor = NaN;
    if (outcome !== "released") this.time = t1;
    this.frame = "system";
    copy(pose.position, pos);
    copy(pose.velocity, vel);
    quatCopy(pose.orientation, orient);
    this.switchFrames();
    if (outcome === "walking") {
      this.walking = true;
      this.grounded = false;
      set(0, 0, 0, vel);
    }
    return outcome !== "released";
  }

  /**
   * Takes the camera from the player and puts it at `pose` at the next update;
   * null gives it back, flying, where it then is.
   */
  hold(pose: CameraPose | null): void {
    if (!pose) {
      this.held = null;
      this.carried = false;
      this.rest();
      return;
    }
    const up = pose.up ?? upAt(this.body, pose.position);
    const forward = normalize(pose.forward);
    let right = cross(forward, up);
    // Looking straight along `up` leaves the roll open.
    if (length(right) < 1e-9) right = cross(forward, [0, 0, 1]);
    normalize(right, right);
    this.held = {
      position: copy(pose.position),
      orientation: quatFromBasis(right, cross(right, forward), scale(forward, -1)),
    };
  }

  /**
   * Moves the held camera, with the velocity of the move, so that the rest sees
   * flight and not a jump.
   */
  private carry(dt: number): void {
    const { position, orientation } = this.held!;
    this.frame = "surface";
    this.walking = false;
    this.swim = false;
    this.followed = null;
    if (this.carried && dt > 0) scale(sub(position, this.pos, this.vel), 1 / dt, this.vel);
    this.carried = true;
    copy(position, this.pos);
    quatCopy(orientation, this.orient);
  }

  /** Stands the player on the ground at a place in degrees, or at the start. */
  goTo(place: { readonly lat: number; readonly lon: number } | null): void {
    const dir = normalize(this.start);
    if (place) {
      const lat = (place.lat * Math.PI) / 180, lon = (place.lon * Math.PI) / 180;
      set(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat), dir);
    }
    this.frame = "surface";
    this.walking = true;
    this.water.rest();
    this.rest();
    this.stand(dir);
    this.publish();
  }

  /** Turns a standing player's view level, towards `heading` degrees clockwise from north. */
  faceHeading(heading: number): void {
    const up = upAt(this.body, this.pos);
    const east = normalize(cross([0, 0, 1], up)), north = cross(up, east);
    const angle = (heading * Math.PI) / 180;
    this.face(addScaled(scale(north, Math.cos(angle)), east, Math.sin(angle)));
  }

  /** Local solar time, hours, below the camera; from the system frame, at the start point. */
  get localTime(): number {
    const sun = this.frames.convertPosition(ORIGIN, "system", "surface", this.time, this.sunAt);
    const p = this.frame === "system" ? this.start : this.surfacePos;
    return wrap(12 + ((Math.atan2(p[1], p[0]) - Math.atan2(sun[1], sun[0])) * 12) / Math.PI, 24);
  }

  /** Days since the start of the year, a whole number: the one nearest the local noon, so it holds all day. */
  get dayOfYear(): number {
    const { day } = this.body;
    const noon = this.time + (12 - this.localTime) * (day / 24);
    return Math.min(this.yearDays - 1, Math.floor(wrap(noon + day / 2, this.frames.year) / day));
  }

  /** Moves the clock within the current local day. */
  setLocalTime(hours: number): void {
    this.setTime(this.time + (hours - this.localTime) * (this.body.day / 24));
    this.settle(hours);
  }

  /** Moves the clock to another day of the year, keeping the local time. */
  setDayOfYear(day: number): void {
    const hours = this.localTime;
    this.setTime(this.time + (Math.floor(day) - this.dayOfYear) * this.body.day);
    this.settle(hours);
    // The orbit has moved the sun by hours, which can end on the day beside.
    const off = Math.floor(day) - this.dayOfYear;
    if (off === 0) return;
    this.setTime(this.time + Math.sign(Math.abs(off) > 1 ? -off : off) * this.body.day);
    this.settle(hours);
  }

  saveState(): CameraState {
    const { frame, walking, time, weatherTime } = this;
    return { frame, position: [...this.pos], orientation: [...this.orient], walking, time, weatherTime };
  }

  /** Throws, changing nothing, if the state is not one `saveState` made. */
  loadState(state: CameraState): void {
    const numbers = (a: unknown, n: number): boolean => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
    if (!state || !["surface", "planet", "system"].includes(state.frame) || !numbers(state.position, 3)
      || !numbers(state.orientation, 4) || typeof state.walking !== "boolean"
      || !numbers([state.time, state.weatherTime], 2)) throw new Error("bad camera state");
    this.water.rest();
    this.frame = state.frame;
    copy(state.position, this.pos);
    quatCopy(state.orientation, this.orient);
    this.walking = state.walking;
    this.time = state.time;
    this.weatherTime = state.weatherTime;
    this.rest();
    this.publish();
  }

  /** Turns the view to look along `forward`, surface axes, with the head upright. */
  face(forward: Vec3): void {
    const right = normalize(cross(forward, upAt(this.body, this.pos)));
    quatFromBasis(right, cross(right, forward), scale(forward, -1), this.orient);
    this.publish();
  }

  /** Makes the camera and the clock as they are now what `reset` returns to. */
  keepStart(): void {
    this.opening = this.saveState();
  }

  /** Whether the camera stands where the kept start is. */
  get atStart(): boolean {
    return !!this.opening && length(sub(this.pos, this.opening.position, this.a)) < 1;
  }

  /** The kept start, or else the first moment at the start point. */
  reset(): void {
    this.time = 0;
    this.weatherTime = 0;
    this.goTo(null);
    if (this.opening) this.loadState(this.opening);
  }

  /** Takes up what the orbit adds to a change of the clock, a few minutes a day. */
  private settle(hours: number): void {
    for (let i = 0; i < 3; i++) this.setTime(this.time + (wrap(hours - this.localTime + 12, 24) - 12) * (this.body.day / 24));
  }

  /**
   * A jump of the clock. On the surface and in the planet frame the camera stays
   * over the same ground. In the system frame it stays put relative to the line
   * from the sun to the planet, so that it can end up neither far from the
   * planet nor inside the sun.
   */
  setTime(time: number): void {
    this.turnClock(time);
    this.jumps++;
    this.publish();
  }

  /**
   * The clock as a game drives it, each frame, in place of `update`'s time scale.
   * A small step is time gone by and no jump: the weather's clock goes with it,
   * so that the two keep their distance.
   */
  driveTime(time: number): void {
    const step = time - this.time;
    if (Math.abs(step) > DRIVE_JUMP) this.jumps++;
    else this.weatherTime += step;
    if (step !== 0) this.turnClock(time);
    this.publish();
  }

  private turnClock(time: number): void {
    const { q, pos, vel, orient } = this;
    if (this.frame !== "surface") {
      if (this.frame === "planet") {
        quatMul(this.frames.surfaceRotation(time), quatConjugate(this.frames.surfaceRotation(this.time, q), q), q);
      } else {
        quatFromAxisAngle([0, 0, 1], ((time - this.time) / this.frames.year) * 2 * Math.PI, q);
      }
      rotate(q, pos, pos);
      rotate(q, vel, vel);
      quatMul(q, orient, orient);
    }
    this.time = time;
  }

  private rest(): void {
    this.grounded = true;
    this.swim = false;
    this.depth = 0;
    this.followed = null;
    this.floor = NaN;
    set(0, 0, 0, this.vel);
    this.travel.stop();
  }

  /** Unit direction from the planet to the sun, surface frame. */
  private sunDirection(): MVec3 {
    return normalize(this.frames.convertPosition([0, 0, 0], "system", "surface", this.time));
  }

  /** Puts the camera at eye height above the ground in direction `dir`. */
  private stand(dir: Vec3): void {
    const sun = this.sunDirection();
    scale(dir, groundRadius(this.body.radius, this.field, dir, this.water.still) + EYE_HEIGHT, this.pos);
    const up = upAt(this.body, this.pos);

    // Face the horizon, 60 degrees off the sun so the ground is side-lit.
    const toSun = normalize(addScaled(sun, up, -dot(sun, up)));
    if (length(toSun) === 0) normalize(cross(up, [0, 0, 1]), toSun);
    const forward = rotate(quatFromAxisAngle(up, Math.PI / 3), toSun);
    const right = cross(forward, up);
    quatFromBasis(right, up, scale(forward, -1), this.orient);
  }

  /** Planet centre to camera, in the active frame's axes. */
  private fromPlanet(out: MVec3): MVec3 {
    if (this.frame !== "system") return copy(this.pos, out);
    return sub(this.pos, this.frames.planetPosition(this.time, out), out);
  }

  private altitudeGround(): number {
    const rel = this.frames.convertPosition(this.pos, this.frame, "surface", this.time, this.c);
    return length(rel) - groundRadius(this.body.radius, this.field, rel, this.water.mean);
  }

  private turn(axis: MVec3, angle: number): void {
    if (angle === 0) return;
    quatMul(quatFromAxisAngle(axis, angle, this.q), this.orient, this.orient);
    quatNormalize(this.orient, this.orient);
  }

  private basis(): void {
    rotate(this.orient, [1, 0, 0], this.right);
    rotate(this.orient, [0, 1, 0], this.camUp);
    rotate(this.orient, [0, 0, -1], this.forward);
  }

  /** Mouse look and roll. `level` in [0, 1] is how strongly the planet's vertical rules. */
  private look(level: number, dt: number): void {
    const { up, input } = this;
    // In the other frames it is so high that the shape of a small moon no longer counts.
    if (this.frame === "surface") upAt(this.body, this.pos, up);
    else normalize(this.fromPlanet(up), up);
    this.basis();

    const yawAxis = normalize(addScaled(scale(this.camUp, 1 - level, this.a), up, level, this.a), this.a);
    this.turn(yawAxis, -input.mouseX * MOUSE_SENSITIVITY);

    this.basis();
    let pitch = -input.mouseY * MOUSE_SENSITIVITY;
    if (level > 0.5) {
      const current = Math.asin(Math.max(-1, Math.min(1, dot(this.forward, up))));
      pitch = Math.max(Math.min(-PITCH_LIMIT - current, 0), Math.min(Math.max(PITCH_LIMIT - current, 0), pitch));
    }
    this.turn(this.right, pitch);

    this.basis();
    if (!this.walking) this.turn(this.forward, input.axis("KeyE", "KeyQ") * ROLL_RATE * dt);

    if (level > 0) {
      this.basis();
      // Roll only, so levelling never moves what the player is looking at.
      const x = dot(up, this.right);
      const y = dot(up, this.camUp);
      const weight = Math.hypot(x, y);
      const rate = this.walking ? 10 : 2 * level;
      this.turn(this.forward, Math.atan2(x, y) * weight * (1 - Math.exp(-rate * dt)));
    }
    this.basis();
  }

  private selectTarget(dt: number): void {
    const { input } = this;
    const key = input.takeFollow();
    if (this.walking) {
      this.followed = null;
      return;
    }
    if (key) {
      const target = TARGETS[key - 1]!;
      this.followed = this.followed === target ? null : target;
      this.followAge = 0;
      this.followMouse = 0;
    }
    if (!this.followed) return;
    this.followMouse = this.followMouse * Math.exp(-dt / FOLLOW_MOUSE_MEMORY) + Math.hypot(input.mouseX, input.mouseY);
    if (this.followMouse > FOLLOW_MOUSE_LIMIT) this.followed = null;
    // Small jitter must not move a locked view.
    else input.consume();
  }

  /** Offset from the camera to the followed point, in the active frame. */
  private toTarget(target: Target, out: MVec3): MVec3 {
    const from: FrameId = target === "sun" ? "system" : target === "planet" ? "planet" : "surface";
    this.frames.convertPosition(target === "start" ? this.start : ORIGIN, from, this.frame, this.time, out);
    return sub(out, this.pos, out);
  }

  /** Turns the view to the followed target, arriving after FOLLOW_TURN_TIME and then exact. */
  private aim(dt: number): void {
    if (!this.followed) return;
    const goal = normalize(this.toTarget(this.followed, this.goal), this.goal);
    const before = Math.min(1, this.followAge / FOLLOW_TURN_TIME);
    this.followAge += dt;
    const after = Math.min(1, this.followAge / FOLLOW_TURN_TIME);
    const eased = before * before * (3 - 2 * before);
    const share = after >= 1 ? 1 : (after * after * (3 - 2 * after) - eased) / (1 - eased);

    this.basis();
    const axis = cross(this.forward, goal, this.a);
    const sine = length(axis);
    const angle = Math.atan2(sine, dot(this.forward, goal));
    // Facing exactly away leaves no preferred axis; turn sideways.
    this.turn(sine > 1e-12 ? scale(axis, 1 / sine, axis) : this.camUp, angle * share);
  }

  private fly(dt: number, t0: number, t1: number): void {
    const { input, pos, vel, up, target, prevPos } = this;
    const ground = this.altitudeGround();
    const toSun = length(this.frames.convertPosition(pos, this.frame, "system", t0, this.a)) - this.star.radius;
    // The height is exact, but the ground it is measured from moves smoothly.
    const radius = length(this.fromPlanet(this.a));
    const below = radius - ground;
    this.floor = Number.isNaN(this.floor) ? below : this.floor + (below - this.floor) * (1 - Math.exp(-dt / TERRAIN_TIME));
    const distance = Math.max(0, Math.min(radius - this.floor, toSun));
    const x = Math.max(0, Math.min(1, (LEVEL_NONE - ground) / (LEVEL_NONE - LEVEL_FULL)));
    const level = x * x * (3 - 2 * x);
    this.look(level, dt);

    const vertical = normalize(addScaled(scale(this.camUp, 1 - level, this.a), up, level, this.a), this.a);
    const thrust = input.axis("KeyW", "KeyS");
    scale(this.forward, this.followed ? 0 : thrust, target);
    addScaled(target, this.right, input.axis("KeyD", "KeyA"), target);
    addScaled(target, vertical, input.axis("Space", "KeyC"), target);

    const ease = 1 - Math.exp(-dt / THROTTLE_TIME);
    this.boost += (Number(input.boost) - this.boost) * ease;
    this.wheel *= (input.multiplier / this.wheel) ** ease;
    const factor = BOOST ** this.boost;
    // The most a second is the whole height, times Shift's factor.
    const throttle = Math.min(1, this.wheel * CRUISE ** (1 - this.boost)) * factor;
    // A followed route has its own least speed.
    const low = this.followed ? 0
      : Math.min(LOW, LOW_SHARE * this.body.radius) * smoothstep(LOW_FROM, LOW_FULL, distance) * LOW_BOOST ** this.boost * this.wheel;
    const limit = Math.max(low, factor * Math.min(MAX_SPEED, Math.max(this.followed ? FOLLOW_MIN_SPEED : MIN_SPEED, distance)));
    const slowest = Math.max(low, factor * MIN_SPEED * Math.min(1, this.wheel));
    const speed = Math.max(slowest, Math.min(factor * MAX_SPEED, distance * throttle));
    scale(normalize(target, target), speed, target);
    if (this.followed && thrust !== 0) this.thrustToTarget(this.followed, thrust, speed, throttle);

    addScaled(vel, sub(target, vel, this.b), 1 - Math.exp(-dt / ACCEL_TIME), vel);
    const now = length(vel);
    if (now > limit) scale(vel, limit / now, vel);

    copy(pos, prevPos);
    addScaled(pos, vel, dt, pos);
    if (this.frame === "surface" && this.water.risen !== 0) {
      const above = radius - this.body.radius - this.water.eye;
      const share = (1 - smoothstep(RIDE_FULL, RIDE_NONE, above)) * (1 - smoothstep(WAVE_BOUND_FROM, WAVE_BOUND_FULL, length(vel)));
      addScaled(pos, up, this.water.risen * share, pos);
    }
    this.collide(t0, t1);
  }

  /** Adds forward or backward motion along the way to the target, easing to rest on arrival. */
  private thrustToTarget(followed: Target, thrust: number, speed: number, throttle: number): void {
    const { frame, heading } = this;
    const here = this.frames.convertPosition(this.pos, frame, "surface", this.time, this.c);
    const point = followed === "sun" ? this.frames.convertPosition(ORIGIN, "system", "surface", this.time, this.goal) : this.start;
    const remaining = route(this.body, this.star, this.field, followed, point, here, heading, this.water.max);
    if (frame !== "surface") rotate(this.frames.surfaceRotation(this.time, this.q), heading, heading);
    const free = Math.max(FOLLOW_MIN_SPEED * Math.min(1, this.wheel), speed);
    // Arrival is not quickened by Shift: closing faster than the height a second would overshoot.
    const forward = thrust > 0 ? Math.min(free, Math.max(0, remaining) * Math.min(1, throttle)) : -free;
    addScaled(this.target, heading, forward, this.target);
  }

  private collide(t0: number, t1: number): void {
    const { frame, pos, prevPos, a, b, c } = this;

    // Both ends relative to the planet at their own times, so its motion is swept too.
    const from = frame === "surface" ? prevPos : this.frames.convertPosition(this.frames.convertPosition(prevPos, frame, "planet", t0, a), "planet", "surface", t1, a);
    const to = this.frames.convertPosition(pos, frame, "surface", t1, b);
    // The wave height is local and late, so fast flight keeps above any wave instead.
    const fast = Math.max(0, Math.min(1, (length(this.vel) - WAVE_BOUND_FROM) / (WAVE_BOUND_FULL - WAVE_BOUND_FROM)));
    if (sweepPlanet(this.body, this.field, from, to, c, this.water.bound(fast))) {
      this.frames.convertPosition(c, "surface", frame, t1, pos);
      upAt(this.body, c, c);
      if (frame !== "surface") rotate(this.frames.surfaceRotation(t1, this.q), c, c);
      this.stopAgainst(c);
    }

    this.keepOff(undefined, this.star.radius + STAR_CLEARANCE, t0, t1);
    for (const other of this.system.bodies) {
      if (other === this.placed) continue;
      bodyState(this.system, other, t1, a, c);
      // A moon can be nearer to its planet than that.
      const apart = length(sub(a, this.frames.planetPosition(t1, b), b));
      this.keepOff(other, Math.min(HELD_OFF * other.body.radius, apart / 2), t0, t1);
    }
  }

  /** Stops the camera `limit` metres from the centre of another body, or without one of the star. */
  private keepOff(other: Placed | undefined, limit: number, t0: number, t1: number): void {
    const { frame, pos, prevPos, a, b, c, centre } = this;
    this.frames.convertPosition(prevPos, frame, "system", t0, a);
    this.frames.convertPosition(pos, frame, "system", t1, b);
    set(0, 0, 0, centre);
    if (other) {
      bodyState(this.system, other, t0, centre, c);
      sub(a, centre, a);
      bodyState(this.system, other, t1, centre, c);
      sub(b, centre, b);
    }
    if (!sweepBall(limit, a, b, c)) return;
    this.frames.convertPosition(add(c, centre, a), "system", frame, t1, pos);
    const normal = normalize(c, c);
    if (frame === "surface") rotate(quatConjugate(this.frames.surfaceRotation(t1, this.q), this.q), normal, normal);
    this.stopAgainst(normal);
  }

  /** Removes the velocity into a surface with outward `normal`, in the active frame's axes. */
  private stopAgainst(normal: MVec3): void {
    const into = dot(this.vel, normal);
    if (into < 0) addScaled(this.vel, normal, -into, this.vel);
  }

  private toggleWalk(): void {
    if (this.walking) {
      this.walking = false;
      this.swim = false;
      this.floor = NaN;
      return;
    }
    if (this.frame !== "surface" || this.altitudeGround() >= WALK_TOGGLE_HEIGHT) return;
    this.walking = true;
    this.grounded = false;
    this.followed = null;
    // A small moon would take minutes to draw one down.
    if (this.body.axes) {
      const up = upAt(this.body, this.pos, this.up);
      addScaled(this.vel, up, Math.min(0, -WALK_SPEED - dot(this.vel, up)), this.vel);
    }
  }

  private walk(dt: number): void {
    const { input, pos, vel, up, target } = this;
    let vertical = dot(vel, up);
    const horizontal = addScaled(vel, up, -vertical, this.a);

    const flat = normalize(addScaled(this.forward, up, -dot(this.forward, up), this.b), this.b);
    const side = cross(flat, up, this.c);
    scale(flat, input.axis("KeyW", "KeyS"), target);
    addScaled(target, side, input.axis("KeyD", "KeyA"), target);
    const wade = Math.min(1, this.depth / SWIM_DEPTH);
    const drag = this.grounded ? WADE_DRAG * wade * wade * (3 - 2 * wade) : 0;
    const pace = this.swim
      ? input.boost ? SWIM_SPRINT_SPEED : SWIM_SPEED
      : (input.boost ? SPRINT_SPEED : WALK_SPEED) * (1 - drag);
    scale(normalize(target, target), pace, target);
    addScaled(horizontal, sub(target, horizontal, this.b), 1 - Math.exp(-dt / WALK_ACCEL_TIME), horizontal);

    if (this.grounded && !this.swim && input.down("Space")) {
      vertical = Math.min(JUMP_SPEED, (this.gravity * LONGEST_LEAP) / 2);
      this.grounded = false;
    }
    if (this.grounded) vertical = 0;
    else vertical -= this.gravity * dt;

    // On a slant to the way from the centre where the body is no ball.
    const outward = normalize(pos, this.goal);
    const radius = length(pos) + (vertical * dot(up, outward) + dot(horizontal, outward)) * dt;
    addScaled(addScaled(pos, horizontal, dt, pos), up, vertical * dt, pos);
    const dir = normalize(pos, this.b);
    let terrain = this.field.heightAt(dir);
    // A river or lake replaces the sea's surface where it lies above it.
    let inland = this.field.waterAt?.(dir) ?? -Infinity;
    // Thick ice is ground.
    if (inland > Math.max(terrain, 0) && iceCarries(this.iceAt(dir))) {
      terrain = inland;
      inland = -Infinity;
    }
    // Feet at or above a bridge deck, or a step below, stand on it.
    const deck = this.field.deckAt?.(dir) ?? -Infinity;
    if (deck > -Infinity && radius - this.body.radius - EYE_HEIGHT >= deck - DECK_STEP) {
      terrain = deck;
      inland = -Infinity;
    }
    this.depth = Math.max(0, Math.max(inland, this.water.still) - terrain);
    // Stand on the ground or float, whichever holds the eye higher, without a corner between them.
    const standing = terrain + EYE_HEIGHT;
    const afloat = inland > this.water.mean ? inland + this.water.eye - this.water.level : this.water.eye;
    const overlap = Math.max(0, FLOAT_BLEND - Math.abs(standing - afloat));
    const floor = this.body.radius + Math.max(standing, afloat) + (overlap * overlap) / (4 * FLOAT_BLEND);
    // Follow the ground downhill unless it drops away faster than a steep slope; on a small moon always, or each bump would be a leap.
    const reach = !this.grounded ? 0 : this.body.axes ? Infinity : length(horizontal) * dt * 1.5 + 0.2;
    let r = radius;
    this.grounded = vertical <= 0 && (this.swim || radius - reach <= floor);
    if (this.grounded) {
      r = floor;
      vertical = 0;
    } else {
      r = Math.max(r, this.body.radius + Math.max(terrain + CLEARANCE, afloat));
    }
    this.swim = this.grounded && this.depth > (this.swim ? STAND_DEPTH : SWIM_DEPTH);
    scale(dir, r, pos);

    // Carry the view and velocity around the planet's curve.
    const next = upAt(this.body, pos, this.b);
    quatFromUnitVectors(up, next, this.q);
    quatNormalize(quatMul(this.q, this.orient, this.orient), this.orient);
    addScaled(rotate(this.q, horizontal, horizontal), next, vertical, vel);
    copy(next, up);
  }

  private switchFrames(): void {
    // Twice, so a long step can cross from the system frame straight to the surface.
    for (let i = 0; i < 2; i++) {
      const radius = length(this.fromPlanet(this.a));
      const altitude = radius - this.body.radius;
      let next = this.frame;
      if (this.frame === "surface") {
        if (altitude > SURFACE_EXIT) next = "planet";
      } else if (this.frame === "planet") {
        if (altitude < SURFACE_ENTER) next = "surface";
        // Around a moon's reach lies its planet's, whose world takes over.
        else if (radius > this.influence * 1.02 && this.placed.parent === undefined) next = "system";
      } else if (radius < this.influence * 0.98) next = "planet";
      if (next === this.frame) return;

      const { frame, pos, vel, orient, time } = this;
      this.frames.convertVelocity(vel, pos, frame, next, time, vel);
      this.frames.convertPosition(pos, frame, next, time, pos);
      this.frames.convertOrientation(orient, frame, next, time, orient);
      this.frame = next;
    }
  }

  private publish(): void {
    const { state, frame, pos, time } = this;
    this.frames.convertPosition(pos, frame, "surface", time, this.surfacePos);
    this.frames.convertPosition(pos, frame, "planet", time, this.planetPos);
    add(this.planetPos, this.frames.planetPosition(time, this.systemPos), this.systemPos);
    this.frames.convertOrientation(this.orient, frame, "surface", time, this.viewOrientation);
    this.frames.convertOrientation(this.orient, frame, "system", time, this.travel.orientation);
    this.travel.see(this.systemPos, time, this.body);
    quatConjugate(this.frames.surfaceRotation(time, this.q), this.q);
    rotate(this.q, set(-this.systemPos[0], -this.systemPos[1], -this.systemPos[2], this.sunOffset), this.sunOffset);

    const radius = length(this.surfacePos);
    const inside = radius < this.influence;
    state.time = time;
    state.weatherTime = this.weatherTime;
    state.frame = frame;
    state.speed = length(this.vel);
    state.altitudeSea = inside ? radius - this.body.radius - levelHeight(this.body, normalize(this.surfacePos, this.a)) : null;
    state.altitudeGround = inside ? radius - groundRadius(this.body.radius, this.field, this.surfacePos, this.water.mean) : null;
    state.boost = this.input.boost && !this.held;
    state.walking = this.walking;
    state.swimming = this.swimming;
  }
}
