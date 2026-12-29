/**
 * One vehicle as a rigid body in surface axes: a spring and damper and a
 * slipping tire at every wheel, hard points that carry it when it rolls over,
 * tree trunks as solid cylinders, rails, fences and hedges as walls and houses as
 * upright boxes. Fixed substeps over ground read once a frame and carried on by
 * its slope.
 */
import type { BorderCollider, BuildingBlock, BuildingCollider, Point, Probe, Rail, Sample, SurfaceKind, Tree } from "../../src/sim/index.ts";
import type { Spec, Vec3 } from "./fleet.ts";
import { drive, powertrain, type Command, type Powertrain } from "./powertrain.ts";
import { add, clamp, cross, dot, flat, length, map3, R, scale, sub, unit } from "./vec.ts";

const G = 9.81;
const SUBSTEP = 1 / 240;
/** Share of a wheel's travel that its own load takes up. */
const SAG = 0.6;
/** How much of their load tires hold on each surface. */
const GRIP: Record<SurfaceKind, number> = { road: 1, rock: 0.9, dirt: 0.8, grass: 0.65, sand: 0.6, water: 0.4, snow: 0.35, ice: 0.12 };
/** Where tires leave no track. */
const HARD: ReadonlySet<SurfaceKind> = new Set(["road", "rock", "ice", "water"]);
/** Speed, m/s, under which a vehicle with no throttle parks, and how far a parked tire gives under its own load on a wall. */
const PARKED = 0.7;
const GIVE = 0.02;
/** Rolling resistance added to the tire's own where it sinks all the way, and the share of grip then lost. */
const SINK_DRAG = 0.12;
const SINK_SLIP = 0.35;
/** How fast a tire's grip builds with its slip angle: all of it is there at 1 / CORNERING radians. */
const CORNERING = 9;
/** How far up from the ground to the centre of mass a tire's sideways pull acts, as through the linkage of a suspension. */
const ROLL_CENTRE = 0.5;

export interface Input extends Command {
  /** -1 to 1, positive to the right. */
  steer: number;
}

/** What the world is to the vehicle: `press` stamps the track of a tire. */
export interface World {
  probe: Probe;
  trees(at: Vec3, radius: number): readonly Tree[];
  rails(at: Vec3, radius: number): readonly Rail[];
  borders(at: Vec3, radius: number): readonly BorderCollider[];
  buildings(at: Vec3, radius: number): readonly BuildingCollider[];
  press(from: Point, to: Point, width: number, load: number): void;
}

interface Wheel {
  /** Metres the spring is squeezed from where it stands on level ground; the least while in the air. */
  compression: number;
  /** Where the tire touched the ground last, null in the air or where it leaves no track. */
  track: Vec3 | null;
  /** Where a parked tire stuck to the ground, null while it rolls. */
  stuck: Vec3 | null;
}

export interface Vehicle {
  readonly spec: Spec;
  /** Centre of mass and its speed, surface axes. */
  position: Vec3;
  velocity: Vec3;
  /** The model's x, y and z axes: its nose is towards -back. */
  right: Vec3;
  up: Vec3;
  back: Vec3;
  /** Turning about those axes, rad/s. */
  spin: Vec3;
  /** Road wheel angle, radians, positive to the right, and how far the wheels have rolled. */
  steer: number;
  roll: number;
  braking: boolean;
  /** Tires stick to the ground: from standing still, or being put down, until the throttle. */
  parked: boolean;
  powertrain: Powertrain;
  wheels: Wheel[];
  /** Under the wheels. */
  surface: SurfaceKind;
  flooded: boolean;
  /** What gave the last blow, its speed, m/s, and seconds since. */
  blow: { from: "Tree" | "Rail" | "Fence" | "Hedge" | "Building"; speed: number; age: number };
}

/** The height and fore-and-aft place of the centre of mass in the model. */
export const centre = (spec: Spec): Vec3 =>
  [0, spec.boxes[0].center[1], spec.wheels.reduce((sum, w) => sum + w.center[2], 0) / spec.wheels.length];

/** A place in the model, as a place in surface axes. */
export function placed(v: Vehicle, [x, y, z]: Vec3): Vec3 {
  const [, cy, cz] = centre(v.spec);
  return add(add(add(v.position, v.right, x), v.up, y - cy), v.back, z - cz);
}

const altitude = (p: Vec3): number => length(p) - R;
const horizontalFrame = (up: Vec3): [Vec3, Vec3] => {
  const east = unit([-up[1], up[0], 0]);
  return [east, cross(up, east)];
};

/** Stands the vehicle on the ground at `at`, square to the slope, its nose `heading` radians east of north. */
export function place(spec: Spec, world: World, at: Vec3, heading: number, gearbox = powertrain(spec)): Vehicle {
  const vertical = unit(at);
  const [east, north] = horizontalFrame(vertical);
  const forward = add(scale(north, Math.cos(heading)), east, Math.sin(heading));
  const vehicle: Vehicle = {
    spec,
    position: scale(vertical, R + altitude(at)),
    velocity: [0, 0, 0],
    right: cross(forward, vertical),
    up: vertical,
    back: scale(forward, -1),
    spin: [0, 0, 0],
    steer: 0,
    roll: 0,
    braking: false,
    parked: true,
    powertrain: gearbox,
    wheels: spec.wheels.map(() => ({ compression: 0, track: null, stuck: null })),
    surface: "grass",
    flooded: false,
    blow: { from: "Tree", speed: 0, age: Infinity },
  };
  // Over every wheel, so that none starts under a bank.
  const points = spec.wheels.map((w) => placed(vehicle, [w.center[0], 2 * spec.radius, w.center[2]]));
  const land = ground(points, world.probe.sample(points), vertical);
  const foot = scale(vertical, R + altitude(at));
  const height = Math.max(...points.map((_, i) => land.height(i, foot)));
  vehicle.up = land.normal;
  vehicle.back = unit(flat(vehicle.back, vehicle.up));
  vehicle.right = cross(vehicle.up, vehicle.back);
  vehicle.position = add(scale(vertical, R + height), vehicle.up, centre(spec)[1] + 0.05);
  return vehicle;
}

/** Heading of the nose, radians east of north. */
export function heading(v: Vehicle): number {
  const [east, north] = horizontalFrame(unit(v.position));
  return Math.atan2(-dot(v.back, east), -dot(v.back, north));
}

/** Speed along the nose, m/s. */
export const speed = (v: Vehicle): number => -dot(v.velocity, v.back);

export const rolledOver = (v: Vehicle): boolean => dot(v.up, unit(v.position)) < 0.25;

/** Points of the body that touch the ground: the corners of its boxes, then the outer side of each tire. */
function hardPoints(spec: Spec): { at: Vec3; wheel: number | null }[] {
  const corners = spec.boxes.flatMap(({ center, size }) =>
    Array.from({ length: 8 }, (_, i) => ({
      at: map3(center, (c, axis) => c + ((i >> axis) & 1 ? 0.5 : -0.5) * size[axis]),
      wheel: null as number | null,
    })));
  return [...corners, ...spec.wheels.map(({ center }, wheel) => ({
    at: [center[0] + Math.sign(center[0]) * spec.width / 2, center[1], center[2]] as Vec3,
    wheel,
  }))];
}

/** The boxes that trees, rails, fences and houses meet: the body's, and one over the wheels. */
function solids(spec: Spec): Spec["boxes"] {
  const x = Math.max(...spec.wheels.map((w) => Math.abs(w.center[0]))) * 2 + spec.width;
  const z = spec.wheels.map((w) => w.center[2]);
  const [first, last] = [Math.min(...z), Math.max(...z)];
  return [...spec.boxes, {
    center: [0, spec.radius * 1.2, (first + last) / 2],
    size: [x, spec.radius * 1.4, last - first + 1.6 * spec.radius],
  }];
}

/** Ground under a sample point, level with its neighbours by the slope of the lot. */
interface Ground {
  height(sample: number, at: Vec3): number;
  normal: Vec3;
}

function ground(points: readonly Vec3[], samples: readonly Sample[], vertical: Vec3, wheels = points.length): Ground {
  const [east, north] = horizontalFrame(vertical);
  const xs = points.map((p) => dot(sub(p, points[0]), east));
  const ys = points.map((p) => dot(sub(p, points[0]), north));
  // The slope is the wheels' alone: the body's corners reach past a rail to the drop behind it.
  const mean = (list: readonly number[]) => list.slice(0, wheels).reduce((a, b) => a + b, 0) / wheels;
  const [mx, my, mh] = [mean(xs), mean(ys), mean(samples.map((s) => s.ground))];
  let xx = 0, xy = 0, yy = 0, xh = 0, yh = 0;
  for (let i = 0; i < wheels; i++) {
    const x = xs[i] - mx, y = ys[i] - my, h = samples[i].ground - mh;
    xx += x * x;
    xy += x * y;
    yy += y * y;
    xh += x * h;
    yh += y * h;
  }
  const det = xx * yy - xy * xy;
  // A step or a deck's edge is no slope to lean on.
  const gx = det > 1e-6 ? clamp((xh * yy - yh * xy) / det, -1.5, 1.5) : 0;
  const gy = det > 1e-6 ? clamp((yh * xx - xh * xy) / det, -1.5, 1.5) : 0;
  return {
    height: (i, at) => {
      const d = sub(at, points[i]);
      return samples[i].ground + gx * dot(d, east) + gy * dot(d, north);
    },
    normal: unit(add(add(vertical, east, -gx), north, -gy)),
  };
}

/** Moments of inertia about the model's axes, of a box as long and wide as the body. */
function inertia(spec: Spec): Vec3 {
  const length = spec.boxes[0].size[2];
  const width = Math.max(...spec.wheels.map((w) => Math.abs(w.center[0]))) * 2;
  const top = Math.max(...spec.boxes.map((b) => b.center[1] + b.size[1] / 2));
  const k = spec.mass / 12;
  return [k * (top * top + length * length), k * (width * width + length * length), k * (width * width + top * top)];
}

const inBody = (v: Vehicle, a: Vec3): Vec3 => [dot(a, v.right), dot(a, v.up), dot(a, v.back)];
const inSurface = (v: Vehicle, [x, y, z]: Vec3): Vec3 => add(add(scale(v.right, x), v.up, y), v.back, z);
/** The speed of the body at `arm` from the centre of mass. */
const velocityAt = (v: Vehicle, arm: Vec3): Vec3 => add(v.velocity, cross(inSurface(v, v.spin), arm));

/** A blow from a trunk on the body, which is then moved clear of it. */
function strike(v: Vehicle, moments: Vec3, tree: Tree, box: Spec["boxes"][number], h: number): void {
  const vertical = unit(v.position);
  const middle = placed(v, box.center);
  const axis = add(tree.point, vertical, clamp(dot(sub(middle, tree.point), vertical), 0, tree.height));
  const local = inBody(v, sub(axis, middle));
  const near = map3(local, (c, i) => clamp(c, -box.size[i] / 2, box.size[i] / 2));
  const contact = add(middle, inSurface(v, near));
  const apart = sub(contact, axis);
  const inside = near.every((c, i) => c === local[i]);
  if (!inside && length(apart) >= tree.trunk) return;
  let normal = unit(flat(inside ? scale(v.velocity, -1) : apart, vertical));
  if (!length(normal)) normal = unit(flat(sub(v.position, tree.point), vertical));
  const depth = inside ? length(v.velocity) * h + 0.02 : tree.trunk - length(apart);
  rebound(v, moments, contact, normal, depth, "Tree");
}

/** Half a box's size as seen along `d`. */
const halfAlong = (v: Vehicle, { size }: Spec["boxes"][number], d: Vec3): number =>
  [v.right, v.up, v.back].reduce((sum, axis, i) => sum + Math.abs(dot(axis, d)) * size[i] / 2, 0);

/** The side or corner of a box furthest against `normal`; a side that lies square to it touches at its middle. */
const touching = (v: Vehicle, { size }: Spec["boxes"][number], middle: Vec3, normal: Vec3): Vec3 =>
  [v.right, v.up, v.back].reduce((p, axis, i) => add(p, axis, -clamp(5 * dot(axis, normal), -1, 1) * size[i] / 2), middle);

/** A blow from the walls of a house: the body leaves by the shortest way out, level with the ground. */
function crash(v: Vehicle, moments: Vec3, block: BuildingBlock, box: Spec["boxes"][number], h: number): void {
  const vertical = unit(v.position);
  const middle = placed(v, box.center);
  const from = sub(middle, block.foot);
  const rise = altitude(middle) - altitude(block.foot), tall = halfAlong(v, box, vertical);
  if (rise - tall > block.height || rise + tall < 0) return;
  let depth = Infinity, normal: Vec3 = vertical, corner = false;
  // Two boxes are apart if a side of either has all of the other in front of it.
  for (const [i, axis] of [block.right, block.front, v.right, v.up, v.back].entries()) {
    const level = flat(axis, vertical);
    // One that points up or down has no side to leave by.
    if (length(level) < 0.1) continue;
    const way = unit(level), apart = dot(from, way);
    const overlap = halfAlong(v, box, way) - Math.abs(apart)
      + Math.abs(dot(block.right, way)) * block.halfWidth + Math.abs(dot(block.front, way)) * block.halfDepth;
    if (overlap <= 0) return;
    if (overlap >= depth) continue;
    depth = overlap;
    normal = apart < 0 ? scale(way, -1) : way;
    corner = i > 1;
  }
  // A side of the body met a corner of the house, or the other way round.
  const contact = corner
    ? add(add(add(block.foot, vertical, rise),
      block.right, clamp(5 * dot(block.right, normal), -1, 1) * block.halfWidth),
      block.front, clamp(5 * dot(block.front, normal), -1, 1) * block.halfDepth)
    : touching(v, box, middle, normal);
  rebound(v, moments, contact, normal, Math.min(depth, length(v.velocity) * h + 0.02), "Building");
}

/**
 * A blow from a rail, fence or hedge, a wall with no far side: the body goes back to the
 * side its centre of mass is on, which no substep is long enough to carry across.
 */
function scrape(v: Vehicle, moments: Vec3, rail: Rail, thickness: number, name: Vehicle["blow"]["from"], box: Spec["boxes"][number], h: number): void {
  const vertical = unit(v.position);
  const middle = placed(v, box.center);
  const run = flat(sub(rail.b, rail.a), vertical);
  const long = length(run);
  const along = unit(run);
  let normal = unit(cross(vertical, along));
  if (dot(sub(v.position, rail.a), normal) < 0) normal = scale(normal, -1);
  const half = (d: Vec3): number => halfAlong(v, box, d);
  const from = sub(middle, rail.a);
  const depth = half(normal) + thickness / 2 - dot(from, normal);
  const at = dot(from, along);
  const rise = altitude(middle) - altitude(rail.a);
  if (depth <= 0 || at + half(along) < 0 || at - half(along) > long) return;
  // A road that passes under a deck passes under its rails.
  if (rise - half(vertical) > rail.height || rise + half(vertical) < -0.3) return;
  // A rail's end struck from the side would otherwise move the body its whole width at once.
  rebound(v, moments, touching(v, box, middle, normal), normal, Math.min(depth, length(v.velocity) * h + 0.02), name);
}

/** Moves the body `depth` metres out along `normal`, and takes the speed with which it closed. */
function rebound(v: Vehicle, moments: Vec3, contact: Vec3, normal: Vec3, depth: number, from: Vehicle["blow"]["from"]): void {
  const vertical = unit(v.position);
  v.position = add(v.position, normal, depth);
  // Mostly level with the centre of mass: the whole frame takes the blow, and it does not throw the vehicle.
  const arm = add(sub(contact, v.position), vertical, 0.9 * dot(sub(v.position, contact), vertical));
  const velocity = velocityAt(v, arm);
  const closing = -dot(velocity, normal);
  if (closing <= 0) return;
  const turn = (impulse: Vec3): Vec3 => map3(inBody(v, cross(arm, impulse)), (c, i) => c / moments[i]);
  const give = 1 / v.spec.mass + dot(cross(inSurface(v, turn(normal)), arm), normal);
  const j = (1.15 * closing) / give;
  // Bark and steel drag along the side they meet.
  const sliding = flat(velocity, normal);
  const impulse = add(scale(normal, j), sliding, -Math.min((0.25 * j) / (length(sliding) || 1), 0.3 * v.spec.mass));
  v.velocity = add(v.velocity, impulse, 1 / v.spec.mass);
  v.spin = add(v.spin, turn(impulse));
  if (closing > 1) v.blow = { from, speed: Math.max(closing, v.blow.age < 1 ? v.blow.speed : 0), age: 0 };
}

/** Moves the vehicle `dt` seconds. */
export function step(v: Vehicle, world: World, input: Input, dt: number): void {
  if (dt <= 0) return;
  const { spec, powertrain: box } = v;
  const count = Math.ceil(dt / SUBSTEP);
  const h = dt / count;
  const [, , axle] = centre(spec);
  const hard = hardPoints(spec);
  const boxes = solids(spec);
  const moments = inertia(spec);
  const n = spec.wheels.length;
  const driven = spec.wheels.map((w) => spec.drive !== "RWD" || w.center[2] > axle);
  const driving = driven.filter(Boolean).length;
  const load = (spec.mass * G) / n;
  const sag = SAG * spec.travel;
  const stiffness = load / sag;
  const damping = 0.9 * Math.sqrt((stiffness * spec.mass) / n);
  const reach = Math.max(...boxes.map((b) => Math.hypot(...b.center) + Math.hypot(...b.size) / 2));

  // Read the ground where the points will be half way through the step, at the height of the hubs: decks are found from above.
  const lead = scale(v.velocity, dt / 2);
  const feet = spec.wheels.map((w) => add(placed(v, [w.center[0], spec.radius, w.center[2]]), lead));
  const corners = hard.filter((p) => p.wheel === null).map((p) => add(placed(v, p.at), lead));
  const points = [...feet, ...corners];
  const samples = world.probe.sample(points);
  const land = ground(points, samples, unit(v.position), n);
  const about = 12 + length(v.velocity) * dt;
  const trees = world.trees(v.position, about);
  const rails = world.rails(v.position, about);
  const borders = world.borders(v.position, about);
  const blocks = world.buildings(v.position, about).flatMap((building) => building.blocks);
  const rolling = spec.engine.rolling;
  const loads = new Array<number>(n).fill(0);
  let deepest = 0;

  for (let step = 0; step < count; step++) {
    const vertical = unit(v.position);
    const rho = clamp(samples[0].airDensity || 1.225, 0.5, 1.6);
    let force = add(scale(vertical, -G * spec.mass), v.velocity, -0.5 * rho * spec.engine.cdA * length(v.velocity));
    let torque: Vec3 = [0, 0, 0];
    const push = (f: Vec3, arm: Vec3): void => {
      force = add(force, f);
      torque = add(torque, cross(arm, f));
    };
    const forwardSpeed = speed(v);
    const { thrust, braking } = drive(spec, box, input, forwardSpeed, v.flooded, h);
    v.braking = braking;
    const throttle = input.power !== 0 && !input.brake && box.fuelL > 0;
    v.parked = !throttle && (v.parked || length(v.velocity) < PARKED);
    const lock = (spec.maxSteer * Math.PI) / 180;
    const base = Math.max(...spec.wheels.map((w) => w.center[2])) - Math.min(...spec.wheels.map((w) => w.center[2]));
    // Less lock at speed, so that the keys do not throw it over: the angle of the turn asked for, plus most of the
    // slip angle that makes a tire work, without which speed leaves a fraction of a degree. It is measured from
    // where the rear is going, so that the wheels steer into a slide.
    const turning = Math.atan((9 * base) / Math.max(1, forwardSpeed * forwardSpeed)) + 0.8 / CORNERING;
    const rear = scale(v.back, Math.max(...spec.wheels.map((w) => w.center[2])) - axle);
    const slide = forwardSpeed > 1 ? Math.atan(dot(velocityAt(v, rear), v.right) / Math.max(3, forwardSpeed)) : 0;
    const target = clamp(slide + clamp(input.steer, -1, 1) * turning, -lock, lock);
    v.steer += clamp(target - v.steer, -h * lock * 2.5, h * lock * 2.5);

    deepest = 0;
    spec.wheels.forEach((wheel, i) => {
      const at = placed(v, [wheel.center[0], 0, wheel.center[2]]);
      const state = v.wheels[i];
      const depth = Math.min(spec.radius, (land.height(i, at) - altitude(at)) * dot(land.normal, vertical));
      const lean = dot(v.up, land.normal);
      const compression = lean > 0.35 ? depth / lean : -Infinity;
      const sample = samples[i];
      const water = sample.water ? sample.water.height - altitude(at) : 0;
      deepest = Math.max(deepest, water);
      state.compression = Math.max(-sag, Math.min(spec.travel, compression));
      const contact = add(at, land.normal, Math.max(0, depth));
      const arm = sub(contact, v.position);
      const velocity = velocityAt(v, arm);
      if (water > 0) push(scale(velocity, (-Math.min(water, 3 * spec.radius) * 0.98 * spec.mass) / n), arm);
      if (compression <= -sag) {
        loads[i] = 0;
        state.track = null;
        state.stuck = null;
        return;
      }
      const bump = Math.max(0, compression - spec.travel) * stiffness * 8;
      const normal = Math.max(0, stiffness * (compression + sag) + bump - damping * dot(velocity, land.normal));
      loads[i] = normal;

      const angle = v.steer * wheel.steer;
      const heading = add(scale(v.back, -Math.cos(angle)), v.right, Math.sin(angle));
      const ahead = unit(flat(heading, land.normal));
      const side = cross(ahead, land.normal);
      const rollingSpeed = dot(velocity, ahead);
      const slip = dot(velocity, side);
      const { kind, wetness } = sample.surface;
      const mu = GRIP[kind] * (1 - 0.2 * wetness) * (1 - SINK_SLIP * sample.soft);
      const sideways = mu * (0.75 + 0.25 * spec.engine.gripG) * normal;
      // Friction that only opposes speed would let a parked vehicle creep down a slope: each
      // tire is tied to its spot instead, which is dragged along when the pull is more than it holds.
      if (v.parked) {
        state.stuck ??= contact;
        const stretch = flat(sub(contact, state.stuck), land.normal);
        const stick = load / GIVE;
        let hold = add(scale(stretch, -stick), flat(velocity, land.normal), -1.4 * Math.sqrt((stick * spec.mass) / n));
        const pull = length(hold);
        if (pull > sideways) {
          hold = scale(hold, sideways / pull);
          state.stuck = add(state.stuck, stretch, 1 - sideways / pull);
        }
        push(add(scale(land.normal, normal), hold), arm);
        return;
      }
      state.stuck = null;
      // Along: the engine, then whatever stops a wheel, never past standing still.
      const resist = (rolling + SINK_DRAG * sample.soft) * normal + (braking ? spec.engine.brakeG * mu * normal : 0);
      let along = (driven[i] ? thrust / driving : 0) - clamp(rollingSpeed * (spec.mass / n) * 80, -resist, resist);
      // Grip builds with the slip angle; at a crawl with the slip itself.
      let across = -clamp((slip / Math.max(Math.abs(rollingSpeed), 1.5)) * CORNERING, -1, 1) * sideways;
      // One patch of rubber holds both: past its limit they share it.
      const use = Math.hypot(along / (mu * Math.max(spec.engine.gripG, spec.engine.brakeG) * normal || 1), across / (sideways || 1));
      if (use > 1) {
        along /= use;
        across /= use;
      }
      push(add(scale(land.normal, normal), ahead, along), arm);
      push(scale(side, across), add(arm, v.up, -ROLL_CENTRE * dot(arm, v.up)));
      v.roll -= (rollingSpeed * h) / spec.radius / n;
    });

    hard.forEach(({ at: local, wheel }, i) => {
      const at = placed(v, local);
      const sample = wheel ?? n + i;
      const depth = (land.height(sample, at) - altitude(at)) * dot(land.normal, vertical);
      if (depth <= 0) return;
      const arm = sub(at, v.position);
      const velocity = velocityAt(v, arm);
      const normal = Math.max(0, spec.mass * (350 * Math.min(depth, 0.2) - 8 * dot(velocity, land.normal)));
      const sliding = flat(velocity, land.normal);
      const drag = Math.min(0.6 * normal, length(sliding) * spec.mass * 2);
      push(add(scale(land.normal, normal), unit(sliding), -drag), arm);
    });

    v.velocity = add(v.velocity, force, h / spec.mass);
    const moment = inBody(v, torque);
    const momentum = map3(v.spin, (w, i) => w * moments[i]);
    const gyro = cross(v.spin, momentum);
    v.spin = map3(v.spin, (w, i) => (w + ((moment[i] - gyro[i]) / moments[i]) * h) * (1 - 0.3 * h));
    const turn = inSurface(v, v.spin);
    v.position = add(v.position, v.velocity, h);
    v.back = unit(add(v.back, cross(turn, v.back), h));
    v.up = unit(flat(add(v.up, cross(turn, v.up), h), v.back));
    v.right = cross(v.up, v.back);

    for (const tree of trees) {
      if (length(flat(sub(tree.point, v.position), vertical)) > reach + tree.trunk) continue;
      for (const solid of boxes) strike(v, moments, tree, solid, h);
    }
    for (const rail of rails) {
      for (const solid of boxes) scrape(v, moments, rail, 0, "Rail", solid, h);
    }
    for (const border of borders) {
      for (const solid of boxes) scrape(v, moments, border, border.thickness, border.kind === "fence" ? "Fence" : "Hedge", solid, h);
    }
    for (const block of blocks) {
      for (const solid of boxes) crash(v, moments, block, solid, h);
    }
  }

  v.flooded = deepest > spec.radius * 1.8;
  v.surface = samples[0].surface.kind;
  v.blow.age += dt;
  spec.wheels.forEach((wheel, i) => {
    const state = v.wheels[i];
    if (!loads[i] || HARD.has(samples[i].surface.kind)) {
      state.track = null;
      return;
    }
    const at = placed(v, [wheel.center[0], 0, wheel.center[2]]);
    const touch = scale(unit(at), R + land.height(i, at));
    if (state.track && length(sub(touch, state.track)) < 0.05) return;
    if (state.track) world.press(state.track, touch, spec.width, clamp(loads[i] / load, 0, 1));
    state.track = touch;
  });
}
