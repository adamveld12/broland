/**
 * What a sailing, driving or flight simulator needs from the world, at points it
 * names: the water, the ground and what it is made of, the wind and the air; and
 * the camera, which it may take. `window.broland.sim` is the one instance;
 * docs/reference/simulator-api.md explains it.
 *
 * SI units. Vectors are in surface axes: planet-centred, turning with the
 * planet, z along the spin axis. Heights are metres above sea level.
 *
 * The water is read from the GPU by the same code that draws it, arrives a frame
 * or two late, and is carried forward to the present with its velocity.
 */
import { bodyWgsl, type Body, type System } from "../bodies/body.ts";
import { levelHeight, upAt } from "../bodies/shape.ts";
import { Worlds, type BodyWorld, type State, type World } from "../bodies/worlds.ts";
import type { CollisionQueries } from "../collision/types.ts";
import { DECK_STEP, type Vec3, type ViewState } from "../contracts.ts";
import type { Navigator } from "../nav/index.ts";
import type { Ocean } from "../ocean/index.ts";
import type { SeaState } from "../ocean/state.ts";
import { FELT_BYTES, WAVES_MADE, type HullShape, type SplashShape, type WakeHull } from "../ocean/wake.ts";
import type { GroundField } from "../planet/terrain.ts";
import type { Building } from "../cities/index.ts";
import type { Tree } from "../plants/index.ts";
import type { Precipitation } from "../precipitation/index.ts";
import type { Rail } from "../roads/rails.ts";
import { MAX_SINK, type TrackStore } from "../tracks/tiles.ts";
import { lakeDepth } from "../rivers/flow.ts";
import { iceCover, iceStill } from "../rivers/ice.ts";
import type { Air } from "../sky/air.ts";
import type { Weather } from "../weather/index.ts";
import { newPlace, vapourPressure, type LocalAir, type Place } from "../weather/local.ts";
import type { Wind } from "../wind/index.ts";
import probeSource from "./probe.wgsl" with { type: "text" };
import { rutIn, surfaceAt, type Land, type landAt, type Surface } from "./surface.ts";
import { collisionApi } from "./collision.ts";
export type { CollisionApi, SphereQuery, SphereSweep } from "./collision.ts";
export type { BorderCollider, BuildingBlock, BuildingCollider, BuildingRef, Contact, Detail, Impact, TownArea } from "./collision.ts";

export type { BodyWorld, State, World } from "../bodies/worlds.ts";
export type { HullShape, SplashShape } from "../ocean/wake.ts";
export type { Building } from "../cities/index.ts";
export type { Tree } from "../plants/index.ts";
export type { Rail } from "../roads/rails.ts";
export type { GroundKind, Surface, SurfaceKind } from "./surface.ts";

export interface ProbeOptions {
  /** Feel the waves of hulls and splashes; false if left out. */
  readonly wakes?: boolean;
  /** A hull whose own waves are not felt: the one that the points belong to. */
  readonly except?: Hull;
}

/** A hull in the water: it makes a wake, and the sea stays out of it. */
export interface Hull {
  /**
   * The hull is now at `position`, the middle of its waterline, with its bow towards
   * `forward` and its deck towards `up`, the planet's vertical if left out. Call it
   * every step: the speed comes from the moves.
   */
  move(position: Point, forward: Vec3, up?: Vec3): void;
  /**
   * The hull has left the water: it cuts no hole and makes no more waves, while those of its
   * track run on and fade. The next `move` puts it back with a new track.
   */
  lift(): void;
  /** Takes the hull away, with its wake. */
  close(): void;
}

/** Latitude and longitude in degrees, height in metres above sea level, on the current body unless `body` names another. */
export interface Geographic {
  readonly lat: number;
  readonly lon: number;
  readonly height?: number;
  readonly body?: string;
}

/** A position in surface axes, metres from the centre of the current body, or a geographic one. */
export type Point = Vec3 | Geographic;

/** East, north and up at a place. */
export interface LocalFrame {
  readonly origin: Vec3;
  readonly east: Vec3;
  readonly north: Vec3;
  readonly up: Vec3;
  /** The position that lies these metres east, north and up of the origin, along the tangent plane. */
  point(east: number, north: number, up?: number): Vec3;
  /** A surface-axes vector, such as a wind, as east, north and up. */
  local(v: Vec3): Vec3;
}

export interface Step {
  /** The body that the simulator's points and vectors belong to. */
  readonly body: BodyWorld;
  /** Only in the step of a change of body, the old one: take craft across with `convert`. */
  readonly bodyChanged: BodyWorld | undefined;
  /** Seconds of the clock that moves the bodies, which the clock sliders set. */
  readonly time: number;
  /** Seconds the waves have advanced since the last step: real time, at most 0.1, and 0 while paused. */
  readonly dt: number;
  /** Seconds the waves have run. Integrate motion with `dt`, not with the weather's time. */
  readonly waveTime: number;
  /** Seconds of weather, the planet's time, which may run many times faster than the waves. */
  readonly weatherTime: number;
  readonly weatherDt: number;
  /** The planet's clock is stopped, and the waves with it. */
  readonly paused: boolean;
  /** The clock was set, or the camera moved far at once: the sea and weather are no continuation of the last step's. */
  readonly jumped: boolean;
}

export interface Water {
  /** Height of the surface here. */
  height: number;
  /** Unit normal of the surface. */
  normal: [number, number, number];
  /** Velocity of the water at the surface, m/s. */
  velocity: [number, number, number];
  /** How fast the surface rises at this fixed place, m/s. */
  rise: number;
}

/** Where a simulator puts the camera. */
export interface Pose {
  readonly position: Point;
  /** Direction of view, surface axes; any length. */
  readonly forward: Vec3;
  /** What is up in the picture; the planet's vertical if left out. */
  readonly up?: Vec3;
}

export interface Sample {
  /** False for the first few steps of a point, until its water has been read. */
  ready: boolean;
  /** Null over dry land, and while not `ready`. */
  water: Water | null;
  /** Height of the ground or sea bed, roads, river beds, painting and ruts included. */
  ground: number;
  /** Metres that the ground is pressed down here by `Simulators.press`. */
  track: number;
  /** How soft the ground is, 0 firm to 1 where a wheel sinks deepest. */
  soft: number;
  /** What the ground is, or what lies on it. */
  surface: Surface;
  /** Still-water depth, 0 on dry land. */
  depth: number;
  /** Share of a river or lake under ice here, 0 to 1; 0 elsewhere. */
  ice: number;
  /** Wind with gusts, m/s. */
  wind: [number, number, number];
  /** kg/m³ and Pa; 0 without air. */
  airDensity: number;
  pressure: number;
  /** Of the air, kelvin. */
  temperature: number;
  /** Relative, 0 to 1. */
  humidity: number;
  /** Falling at the camera, mm of water an hour, and the share of it that is snow. */
  rain: number;
  snow: number;
}

/** A set of points that is read every step. Get one from `Simulators.probe`. */
export interface Probe {
  /**
   * The world at `points` now. Keep each index for the same point from step to
   * step. The array and its objects are rewritten by the next call.
   */
  sample(points: readonly Point[]): readonly Sample[];
  close(): void;
}

/** Points that all probes may hold together. */
const MAX_POINTS = 128;
const POINT_FLOATS = 16;
const RESULT_FLOATS = 8;
const READBACKS = 4;
/** A point, or the camera, that moved further than this between steps (m) has no history. */
const FAR = 100;
/** Seconds of waves past which a reading is too old to carry forward. */
const STALE = 0.5;
/** A weather clock that moved further than this in one step (s) has jumped. */
const TIME_JUMP = 1800;
/** Metres a point moves before the ground is looked up again: too little for a wheel to feel. */
const GROUND_STEP = 0.01;
/** Metres a point moves before what the land is made of is looked up again, and over which its slope is taken. */
const LAND_STEP = 1;
const GAS = 287.05;
const DEG = Math.PI / 180;
const ORIGIN: Vec3 = [0, 0, 0];

/** What the GPU said of one point, and what is remembered of it. */
interface Slot {
  /** Where it was asked for last, where the GPU is to read it next, and where the reading below was made. */
  readonly asked: Float64Array;
  readonly next: Float64Array;
  readonly at: Float64Array;
  /** Waves' time of the reading, -Infinity before the first. */
  time: number;
  height: number;
  rise: number;
  readonly normal: [number, number, number];
  readonly velocity: [number, number, number];
  /** When it was last dispatched, from where the camera, and at which place among the points. */
  dispatched: number;
  index: number;
  readonly camera: Float64Array;
  /** Cached lookups, and where they were made. */
  ground: number;
  deck: number;
  inland: number;
  /** On a lake or river, the share of its waves that ice leaves; on a lake, the depth by which the wind's die out. */
  waves: number;
  waveDepth: number;
  road: number;
  shore: number;
  pond: number;
  loose: number;
  readonly groundAt: Float64Array;
  readonly land: Land;
  readonly landAt: Float64Array;
  readonly place: Place;
}

const newSlot = (): Slot => ({
  asked: new Float64Array(3), next: new Float64Array(3), at: new Float64Array(3), time: -Infinity, height: 0, rise: 0, index: -1,
  normal: [0, 0, 0], velocity: [0, 0, 0], dispatched: -Infinity, camera: new Float64Array(3),
  ground: 0, deck: -Infinity, inland: 0, waves: 0, waveDepth: 0, road: Infinity, shore: Infinity, pond: 0, loose: 0, groundAt: new Float64Array([NaN, 0, 0]),
  land: { kind: "grass", flat: 1, snowfield: false, soil: 0, thaw: 1 }, landAt: new Float64Array([NaN, 0, 0]), place: newPlace(),
});

class PointProbe implements Probe {
  readonly slots: Slot[] = [];
  readonly samples: Sample[] = [];
  /** Asked for since the last dispatch. */
  pending = false;

  constructor(private readonly owner: Simulators, readonly options: ProbeOptions) {}

  sample(points: readonly Point[]): readonly Sample[] {
    this.owner.fill(this, points);
    return this.samples;
  }

  close(): void {
    this.owner.release(this);
  }
}

/** What the simulators read of the world the camera is at. */
export interface Surroundings {
  /** What is made on it goes when the world does. */
  readonly device: GPUDevice;
  readonly body: Body;
  readonly ocean: Pick<Ocean, "wgsl" | "layout" | "bindGroup" | "state" | "wake">;
  readonly wind: Pick<Wind, "at">;
  readonly weather: Pick<Weather, "time">;
  readonly air: Pick<Air, "settings">;
  readonly field: GroundField;
  readonly localAir: Pick<LocalAir, "at">;
  readonly precipitation: Pick<Precipitation, "here">;
  /** The ruts in the snow, which src/tracks/window.ts shows. */
  readonly tracks: TrackStore;
  readonly landAt: typeof landAt;
  iceAt(dir: Vec3): number;
  /** Metres from `dir` to the shore of the lake it is on; 0 off the lakes. */
  shoreAt(dir: Vec3): number;
  treesAt(at: Vec3, radius: number): Tree[];
  railsAt(at: Vec3, radius: number): Rail[];
  readonly collision: CollisionQueries | null;
  cityBuildingsAt(at: Vec3, radius: number): Building[];
}

interface Gpu {
  readonly pipeline: GPUComputePipeline;
  readonly group: GPUBindGroup;
  readonly empty: GPUBindGroup;
  readonly wakeGroup: GPUBindGroup;
  readonly points: GPUBuffer;
  readonly states: GPUBuffer;
  readonly results: GPUBuffer;
  readonly free: GPUBuffer[];
  /** The tracks and splashes, group 1. */
  readonly wakes: GPUBuffer;
}

interface Flight {
  readonly buffer: GPUBuffer;
  /** Where the buffer goes once read. */
  readonly free: GPUBuffer[];
  readonly time: number;
  readonly step: number;
  /** In dispatch order, with each slot's span. */
  readonly slots: readonly Slot[];
  readonly spans: readonly number[];
  readonly places: Float64Array;
}

export class Simulators {
  /** Set before the first step. */
  private at!: Surroundings;
  /** Town areas, building bounds and exact geometric sphere contacts, independent of the camera. */
  readonly collision = collisionApi(() => this.at.collision, (at) => this.position(at));
  private readonly hulls = new Map<Hull, { readonly shape: HullShape; made: WakeHull }>();
  private readonly listeners = new Set<(step: Step) => void>();
  private readonly probes: PointProbe[] = [];
  private gpu: Gpu | null = null;
  private copied: Flight | null = null;
  /** The slot that each GPU history entry belongs to. */
  private readonly owners: (Slot | null)[] = new Array(MAX_POINTS).fill(null);
  private readonly points = new Float32Array(MAX_POINTS * POINT_FLOATS);
  private waveTime = 0;
  private steps = 0;
  /** Steps between a dispatch and its reading's arrival, as last seen. */
  private delay = 2;
  private lastWeather = NaN;
  private lastJumps = 0;
  private readonly lastCamera = new Float64Array(3);
  private camera: Vec3 = [1, 0, 0];
  private readonly worlds: Worlds;
  /** The body the engine is at, and the one the last step told of. */
  private current!: BodyWorld;
  private told: BodyWorld | undefined;
  private clock = 0;
  /** Height of still water, below everything where there is no sea. */
  private still = 0;

  /** It has no world until `enter`. */
  constructor(system: System, private readonly navigator: Pick<Navigator, "hold">) {
    this.worlds = new Worlds(system);
  }

  /** The body you are at. Everything here answers for it. */
  get body(): BodyWorld {
    return this.current;
  }

  /** Every body of the system, the star first. */
  get bodies(): readonly World[] {
    return this.worlds.all;
  }

  /** Seconds of the clock that moves the bodies: the time for `at`. */
  get time(): number {
    return this.clock;
  }

  /**
   * For the engine, when it changes worlds: from now on the camera and all vectors are in that
   * body's axes. Listeners, probes and hulls stay; a hull is nowhere until its next move.
   */
  enter(at: Surroundings): void {
    this.at = at;
    this.current = this.worlds.body(at.body.name);
    this.told ??= this.current;
    this.still = at.body.sea ? 0 : -Infinity;
    this.gpu = null;
    this.owners.fill(null);
    for (const probe of this.probes) {
      probe.slots.length = 0;
      probe.pending = false;
    }
    for (const hull of this.hulls.values()) hull.made = at.ocean.wake.hull(hull.shape);
  }

  /**
   * m/s² felt at `point`, in the surface axes of the current body: the pull of all masses, less
   * what the body's own centre falls by. The turning of the axes is not in it.
   */
  gravity(point: Point, time = this.clock): [number, number, number] {
    const at = "lat" in point && point.body !== undefined && point.body !== this.current.name
      ? this.worlds.convert(geographic(this.worlds.body(point.body).radius, point), ORIGIN, point.body, this.current, time).position
      : this.position(point);
    return this.worlds.gravity(at, this.current.name, time);
  }

  /** A craft's position and velocity in the surface axes of `from`, in those of `to`; the star stands for the system's axes. */
  convert(position: Vec3, velocity: Vec3, from: World | string, to: World | string, time = this.clock): State {
    return this.worlds.convert(position, velocity, from, to, time);
  }

  /**
   * Takes the camera and puts it at `pose` until called with null. Call it every
   * step, which shows it in that frame: the engine's keys and mouse no longer move it.
   */
  look(pose: Pose | null): void {
    this.navigator.hold(pose && { position: this.position(pose.position), forward: pose.forward, up: pose.up });
  }

  /** Call when the ground has changed, so that points that stand still look again. */
  invalidate(): void {
    for (const { slots } of this.probes) {
      for (const slot of slots) {
        slot.groundAt[0] = slot.landAt[0] = NaN;
      }
    }
  }

  /** Puts a hull in the water; it is nowhere until its first move. */
  hull(shape: HullShape): Hull {
    const own = { shape, made: this.at.ocean.wake.hull(shape) };
    const hull: Hull = {
      move: (at, forward, up) => own.made.move(this.position(at), forward, up),
      lift: () => own.made.lift(),
      close: () => {
        this.hulls.delete(hull);
        this.at.ocean.wake.remove(own.made);
      },
    };
    this.hulls.set(hull, own);
    return hull;
  }

  /** Throws up the water at a place on the sea: rings of waves run out from it and die. */
  splash(at: Point, shape: SplashShape): void {
    this.at.ocean.wake.splash(this.position(at), shape);
  }

  /** The sea around the camera, on which all the waves rest; null before the first frame and far above it. */
  get sea(): SeaState | null {
    return this.at.ocean.state;
  }

  /** Calls `listener` once a frame, with the waves of that frame ready to be sampled. Returns how to stop. */
  onStep(listener: (step: Step) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  probe(options: ProbeOptions = {}): Probe {
    const probe = new PointProbe(this, options);
    this.probes.push(probe);
    return probe;
  }

  /** Samples once, when the water has been read; without points, on the sea under the camera. */
  read(points: readonly Point[] = [this.frame().origin]): Promise<readonly Sample[]> {
    const probe = this.probe();
    const { promise, resolve, reject } = Promise.withResolvers<readonly Sample[]>();
    let tries = 0;
    const stop = this.onStep(() => {
      try {
        const samples = probe.sample(points);
        if (samples.some((s) => !s.ready) && ++tries < 60) return;
        resolve(samples);
      } catch (error) {
        reject(error);
      }
      stop();
      probe.close();
    });
    return promise;
  }

  /**
   * The trees, as drawn, whose trunk comes within `radius` metres of `at` along the
   * ground; none where the plants have not been built.
   */
  trees(at: Point, radius: number): Tree[] {
    return this.at.treesAt(this.position(at), radius);
  }

  /**
   * The guardrails, as drawn, bridges' included, that come within `radius` metres
   * of `at` along the ground; none where no rail is built, which is far from the camera.
   */
  rails(at: Point, radius: number): Rail[] {
    return this.at.railsAt(this.position(at), radius);
  }

  /**
   * The buildings, as drawn, whose walls come within `radius` metres of `at` along
   * the ground; none where they have not been put up, which is far from the camera.
   */
  cityBuildings(at: Point, radius: number): Building[] {
    return this.at.cityBuildingsAt(this.position(at), radius);
  }

  /**
   * A tyre or runner `width` metres wide rolled from `from` to `to`, bearing
   * `load`, 0 to 1 of the deepest rut the surface takes. Road, rock, ice and
   * water take none.
   */
  press(from: Point, to: Point, width: number, load: number): void {
    const a = this.position(from), b = this.position(to);
    const middle: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const radius = Math.hypot(...middle);
    const dir: Vec3 = [middle[0] / radius, middle[1] / radius, middle[2] / radius];
    const { field } = this.at;
    const ground = field.heightAt(dir);
    const pond = field.pond, loose = Math.max(field.sand, field.wash);
    // Ruts are in the terrain, not on the decks above it. `radius` is from the planet's centre.
    const deck = field.deckAt(dir);
    if (deck > -Infinity && radius - this.current.radius >= deck - DECK_STEP) return;
    const inland = field.waterAt(dir);
    const { road, water } = field.edges(dir);
    const land = this.at.landAt(this.current.radius, dir, ground, this.rise(dir, ground), loose, field.paint?.at(dir) ?? null,
      { kind: "grass", flat: 1, snowfield: false, soil: 0, thaw: 1 });
    const here = this.at.precipitation.here;
    const surface = surfaceAt(land, {
      // Thaw ponds in a snow field are frozen under the snow.
      road, water, flooded: ground < this.still || inland > ground || (pond > 0.5 && !land.snowfield),
      ice: inland > Math.max(ground, 0) ? this.at.iceAt(dir) : -Infinity,
      snow: here?.depth ?? 0, wetness: here?.wetness ?? 0,
    }, { kind: "grass", under: "grass", snow: 0, wetness: 0 });
    const rut = rutIn(land, surface);
    this.at.tracks.stamp(a, b, width, Math.min(1, Math.max(0, load)) * rut.sink, rut.material);
  }

  /** East, north and up at a place; without one, at sea level or on the smooth shape under the camera. */
  frame(at?: Point): LocalFrame {
    const origin: Vec3 = at ? this.position(at) : scaled(this.camera, this.current.radius + levelHeight(this.current, scaled(this.camera, 1)));
    const up = upAt(this.current, origin);
    const flat = Math.hypot(up[0], up[1]);
    const east: Vec3 = flat > 1e-9 ? [-up[1] / flat, up[0] / flat, 0] : [0, 1, 0];
    const north: Vec3 = [
      up[1] * east[2] - up[2] * east[1],
      up[2] * east[0] - up[0] * east[2],
      up[0] * east[1] - up[1] * east[0],
    ];
    return {
      origin, east, north, up,
      point: (e, n, u = 0) => [
        origin[0] + e * east[0] + n * north[0] + u * up[0],
        origin[1] + e * east[1] + n * north[1] + u * up[1],
        origin[2] + e * east[2] + n * north[2] + u * up[2],
      ],
      local: (v) => [dot(v, east), dot(v, north), dot(v, up)],
    };
  }

  /**
   * Call once a frame before the camera moves, so that a pose the simulators'
   * steps give is shown with what they have moved. `dt` is the waves' step and
   * `jumps` counts the times the clock has been set.
   */
  update(view: ViewState, dt: number, jumps: number): void {
    this.camera = view.surfacePos;
    this.clock = view.time;
    this.waveTime += dt;
    this.steps++;
    if (this.listeners.size > 0) this.step(dt, jumps);
  }

  /** Call after the frame's commands are submitted. */
  collect(): void {
    const flight = this.copied;
    if (!flight) return;
    this.copied = null;
    flight.buffer.mapAsync(GPUMapMode.READ, 0, flight.slots.length * RESULT_FLOATS * 4).then(
      () => {
        this.receive(flight, new Float32Array(flight.buffer.getMappedRange(0, flight.slots.length * RESULT_FLOATS * 4)));
        flight.buffer.unmap();
        flight.free.push(flight.buffer);
      },
      // Mapping fails when its world is freed, or the device is lost, which is reported elsewhere.
      () => {},
    );
  }

  private step(dt: number, jumps: number): void {
    const bodyChanged = this.told === this.current ? undefined : this.told;
    this.told = this.current;
    const weatherTime = this.at.weather.time;
    // Each world's weather has a clock of its own.
    const weatherDt = Number.isNaN(this.lastWeather) || bodyChanged ? 0 : weatherTime - this.lastWeather;
    const camera = this.camera;
    const moved = Number.isNaN(this.lastWeather)
      ? 0
      : Math.hypot(camera[0] - this.lastCamera[0], camera[1] - this.lastCamera[1], camera[2] - this.lastCamera[2]);
    const step: Step = {
      body: this.current, bodyChanged, time: this.clock,
      dt, waveTime: this.waveTime, weatherTime, weatherDt,
      paused: dt === 0,
      jumped: jumps !== this.lastJumps || Math.abs(weatherDt) > TIME_JUMP || (!bodyChanged && moved > FAR * 10),
    };
    this.lastWeather = weatherTime;
    this.lastJumps = jumps;
    this.lastCamera.set(camera);
    for (const listener of this.listeners) {
      try {
        listener(step);
      } catch (error) {
        // A simulator's mistake stops that simulator, not the world.
        this.listeners.delete(listener);
        console.error(error);
      }
    }
  }

  /** Writes `probe.samples` for `points`, and notes them for the GPU. */
  fill(probe: PointProbe, points: readonly Point[]): void {
    const others = this.probes.reduce((sum, p) => (p === probe ? sum : sum + p.slots.length), 0);
    if (!this.probes.includes(probe)) throw new Error("the probe is closed");
    if (others + points.length > MAX_POINTS) throw new Error(`probes hold at most ${MAX_POINTS} points together`);
    const { slots, samples } = probe;
    slots.length = samples.length = points.length;
    // Only water is read from the GPU.
    probe.pending = points.length > 0 && this.still === 0;
    const { field, wind, air, localAir, tracks, precipitation } = this.at;
    const here = precipitation.here;
    for (let i = 0; i < points.length; i++) {
      const slot = (slots[i] ??= newSlot());
      const sample = (samples[i] ??= {
        ready: false, water: null, ground: 0, track: 0, soft: 0, surface: { kind: "grass", under: "grass", snow: 0, wetness: 0 },
        depth: 0, ice: 0, wind: [0, 0, 0], airDensity: 0, pressure: 0, temperature: 0, humidity: 0, rain: 0, snow: 0,
      });
      const p = this.position(points[i]);
      const radius = Math.hypot(p[0], p[1], p[2]);
      const dir: Vec3 = [p[0] / radius, p[1] / radius, p[2] / radius];
      const altitude = radius - this.current.radius;

      if (!(distance(dir, slot.groundAt) * this.current.radius < GROUND_STEP)) {
        slot.groundAt.set(dir);
        slot.ground = field.heightAt(dir);
        slot.pond = field.pond;
        slot.loose = Math.max(field.sand, field.wash);
        slot.inland = field.waterAt(dir);
        slot.deck = field.deckAt(dir);
        ({ road: slot.road, water: slot.shore } = field.edges(dir));
      }
      if (!(distance(dir, slot.landAt) * this.current.radius < LAND_STEP)) {
        slot.landAt.set(dir);
        this.at.landAt(this.current.radius, dir, slot.ground, this.rise(dir, slot.ground), slot.loose, field.paint?.at(dir) ?? null, slot.land);
      }

      // Read where the point will be by the time the answer arrives.
      const lead = distance(p, slot.asked) < FAR && slot.dispatched > -Infinity ? this.delay : 0;
      for (let c = 0; c < 3; c++) {
        slot.next[c] = p[c] + (p[c] - slot.asked[c]) * lead;
        slot.asked[c] = p[c];
      }

      // At or above a bridge deck, or a step below, a point stands on it: dry road.
      const onDeck = slot.deck > -Infinity && altitude >= slot.deck - DECK_STEP;
      sample.track = onDeck ? 0 : tracks.sinkAt(dir);
      sample.ground = onDeck ? slot.deck : slot.ground - sample.track;
      const inland = !onDeck && slot.inland > Math.max(slot.ground, 0);
      const ice = inland ? this.at.iceAt(dir) : -Infinity;
      // As drawn: a lake has the waves of the wind, a river is level.
      slot.waveDepth = inland ? lakeDepth(this.at.shoreAt(dir)) : 0;
      slot.waves = inland ? iceStill(ice) : 0;
      if (onDeck) {
        sample.water = null;
        sample.ready = true;
        sample.depth = 0;
      } else this.fillWater(slot, sample, p, dir, probe.options.wakes === true);
      sample.ice = iceCover(ice);
      surfaceAt(slot.land, {
        road: onDeck ? -1 : slot.road, water: onDeck ? Infinity : slot.shore,
        flooded: !onDeck && (sample.depth > 0 || (slot.pond > 0.5 && !slot.land.snowfield)), ice,
        snow: here?.depth ?? 0, wetness: here?.wetness ?? 0,
      }, sample.surface);
      sample.soft = rutIn(slot.land, sample.surface).sink / MAX_SINK;
      wind.at(dir, altitude, undefined, sample.wind);
      const { density, falloff } = air.settings;
      const { temperature, dewPoint, humidity } = localAir.at(dir, altitude, slot.place);
      sample.temperature = 273.15 + temperature;
      sample.humidity = humidity;
      const { pressure, gas } = this.at.body.arid?.climate ?? { pressure: 101_325 * density, gas: GAS };
      // Without a sea there is air below 0 too.
      sample.pressure = pressure * Math.exp(-(this.still === 0 ? Math.max(0, altitude) : altitude) / (falloff * 1000));
      // Vapour is lighter than the air it displaces.
      sample.airDensity = Math.max(0, sample.pressure - 0.378 * density * vapourPressure(dewPoint)) / (gas * sample.temperature);
      sample.rain = here?.rate ?? 0;
      sample.snow = here?.snow ?? 0;
    }
  }

  private position(point: Point): Vec3 {
    if (!("lat" in point)) return point;
    if (point.body !== undefined && point.body !== this.current.name) {
      throw new Error(`ground, water and weather can be had only at ${this.current.name}, not at ${point.body}: another body gives orbit and gravity only`);
    }
    return geographic(this.current.radius, point);
  }

  /** Slope of the ground against level at a direction where it is `height`, rise over run. */
  private rise(dir: Vec3, height: number): number {
    const { east, north } = this.frame(scaled(dir, this.current.radius));
    const k = LAND_STEP / this.current.radius;
    const above = height - levelHeight(this.current, dir);
    const beside = (v: Vec3): number => {
      const at = scaled([dir[0] + k * v[0], dir[1] + k * v[1], dir[2] + k * v[2]], 1);
      return this.at.field.heightAt(at) - levelHeight(this.current, at) - above;
    };
    return Math.hypot(beside(east), beside(north)) / LAND_STEP;
  }

  release(probe: PointProbe): void {
    const at = this.probes.indexOf(probe);
    if (at >= 0) this.probes.splice(at, 1);
  }

  private fillWater(slot: Slot, sample: Sample, p: Vec3, up: Vec3, wakes: boolean): void {
    const inland = slot.inland > Math.max(slot.ground, 0);
    sample.depth = Math.max(0, (inland ? slot.inland : this.still) - slot.ground);
    const age = this.waveTime - slot.time;
    // Rivers and frozen water are level but for wakes, so only they are worth a reading there.
    // Until a lake has been read it is level too.
    const read = (!inland || (slot.waves > 0 && (slot.waveDepth > 0 || wakes))) && sample.depth > 0 && age <= STALE
      && distance(p, slot.at) < FAR / 10;
    sample.ready = inland || sample.depth === 0 || read;
    if (!inland && !read) {
      sample.water = null;
      return;
    }
    const water = (sample.water ??= { height: 0, normal: [0, 0, 0], velocity: [0, 0, 0], rise: 0 });
    if (!read) {
      water.height = slot.inland;
      water.rise = 0;
      for (let c = 0; c < 3; c++) {
        water.normal[c] = up[c];
        water.velocity[c] = 0;
      }
      return;
    }
    water.rise = slot.rise;
    const n = slot.normal;
    const aside = n[0] * (p[0] - slot.at[0]) + n[1] * (p[1] - slot.at[1]) + n[2] * (p[2] - slot.at[2]);
    const level = dot(n, up);
    // The tangent plane at the reading, less the drop of the point's own height along the vertical.
    const lifted = dot(up, p) - dot(up, slot.at);
    water.height = (inland ? slot.inland : 0) + slot.height + age * slot.rise - aside / level + lifted;
    for (let c = 0; c < 3; c++) {
      water.normal[c] = n[c];
      water.velocity[c] = slot.velocity[c];
    }
  }

  /** Call after the ocean's update: reads the water at the points sampled this frame. */
  dispatch(encoder: GPUCommandEncoder): void {
    if (!this.probes.some((p) => p.pending)) return;
    const gpu = (this.gpu ??= this.build());
    const readback = gpu.free.pop();
    if (!readback) return;
    const data = this.points;
    const slots: Slot[] = [];
    const spans: number[] = [];
    const camera = this.camera;
    const { device, ocean } = this.at;
    let felt = false;
    // Every probe's points, also of one not asked this frame, so that each keeps its place among
    // them, and with it its history on the GPU.
    for (const probe of this.probes) {
      probe.pending = false;
      const { wakes, except } = probe.options;
      // 0: no wakes; 1: all of them; 2 and up: all but those of the hull so many places on.
      const own = except && this.hulls.get(except);
      const feels = wakes ? 2 + (own ? ocean.wake.indexOf(own.made) : -1) : 0;
      felt ||= feels > 0;
      for (const slot of probe.slots) {
        const i = slots.length;
        const radius = Math.hypot(slot.next[0], slot.next[1], slot.next[2]);
        const x = slot.next[0] / radius, y = slot.next[1] / radius, z = slot.next[2] / radius;
        const span = this.waveTime - slot.dispatched;
        const shift = [camera[0] - slot.camera[0], camera[1] - slot.camera[1], camera[2] - slot.camera[2]];
        const kept = this.owners[i] === slot && slot.index === i && span <= STALE && Math.hypot(...shift) < FAR;
        this.owners[i] = slot;
        slot.index = i;
        slot.dispatched = this.waveTime;
        slot.camera.set(camera);
        const inland = slot.inland > Math.max(slot.ground, 0);
        const level = inland ? slot.inland : 0;
        const depth = inland ? 0 : Math.max(0, -slot.ground);
        const surface = this.current.radius + level;
        data.set(
          [x * surface - camera[0], y * surface - camera[1], z * surface - camera[2], depth, x, y, z, kept ? span : -1,
            ...shift, feels, level, inland ? slot.inland - slot.ground : 0, inland ? slot.waves : 0, inland ? slot.waveDepth : 0],
          i * POINT_FLOATS,
        );
        slots.push(slot);
        spans.push(kept ? span : -1);
      }
    }
    device.queue.writeBuffer(gpu.points, 0, data, 0, slots.length * POINT_FLOATS);
    if (felt) ocean.wake.feel(camera, gpu.wakes);
    const pass = encoder.beginComputePass();
    pass.setPipeline(gpu.pipeline);
    pass.setBindGroup(0, gpu.group);
    pass.setBindGroup(1, gpu.wakeGroup);
    pass.setBindGroup(2, gpu.empty);
    pass.setBindGroup(3, ocean.bindGroup);
    pass.dispatchWorkgroups(slots.length);
    pass.end();
    encoder.copyBufferToBuffer(gpu.results, 0, readback, 0, slots.length * RESULT_FLOATS * 4);
    const places = new Float64Array(slots.length * 3);
    slots.forEach((slot, i) => places.set(slot.next, 3 * i));
    this.copied = { buffer: readback, free: gpu.free, time: this.waveTime, step: this.steps, slots, spans, places };
  }

  private receive({ time, step, slots, spans, places }: Flight, results: Float32Array): void {
    this.delay = Math.max(1, this.steps - step);
    slots.forEach((slot, i) => {
      const span = spans[i];
      // Without a history there is no velocity yet.
      if (span < 0) return;
      const at = i * RESULT_FLOATS;
      const nx = results[at + 4], ny = results[at + 5], nz = results[at + 6];
      const vx = results[at], vy = results[at + 1], vz = results[at + 2];
      const [px, py, pz] = [places[3 * i], places[3 * i + 1], places[3 * i + 2]];
      const l = Math.hypot(px, py, pz);
      // A surface carried along by its water rises here at the velocity's share across it.
      const rise = span > 0 ? ((vx * nx + vy * ny + vz * nz) * l) / (nx * px + ny * py + nz * pz) : 0;
      for (let c = 0; c < 3; c++) {
        slot.velocity[c] = results[at + c];
        slot.normal[c] = results[at + 4 + c];
        slot.at[c] = places[3 * i + c];
      }
      slot.rise = rise;
      slot.height = results[at + 3];
      slot.time = time;
    });
  }

  private build(): Gpu {
    const { device, ocean } = this.at;
    const buffer = (floats: number, usage: number) => device.createBuffer({ size: MAX_POINTS * floats * 4, usage });
    const points = buffer(POINT_FLOATS, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const states = buffer(8, GPUBufferUsage.STORAGE);
    const results = buffer(RESULT_FLOATS, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const layout = device.createBindGroupLayout({
      entries: (["read-only-storage", "storage", "storage"] as const).map((type, binding) => ({
        binding, visibility: GPUShaderStage.COMPUTE, buffer: { type },
      })),
    });
    const empty = device.createBindGroupLayout({ entries: [] });
    const felt = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } }],
    });
    const wakes = device.createBuffer({ size: FELT_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    return {
      pipeline: device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout, felt, empty, ocean.layout] }),
        compute: { module: device.createShaderModule({ label: "sim", code: bodyWgsl(this.current) + ocean.wgsl + WAVES_MADE + probeSource }) },
      }),
      wakes,
      wakeGroup: device.createBindGroup({ layout: felt, entries: [{ binding: 0, resource: { buffer: wakes } }] }),
      group: device.createBindGroup({
        layout,
        entries: [points, states, results].map((b, binding) => ({ binding, resource: { buffer: b } })),
      }),
      empty: device.createBindGroup({ layout: empty, entries: [] }),
      points,
      states,
      results,
      free: Array.from({ length: READBACKS }, () => buffer(RESULT_FLOATS, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST)),
    };
  }
}

const dot = (a: Vec3, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const distance = (a: Vec3, b: Float64Array) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** `v` at length `length`. */
function scaled(v: Vec3, length: number): Vec3 {
  const k = length / Math.hypot(v[0], v[1], v[2]);
  return [v[0] * k, v[1] * k, v[2] * k];
}

function geographic(sea: number, point: Geographic): Vec3 {
  const lat = point.lat * DEG, lon = point.lon * DEG, radius = sea + (point.height ?? 0);
  return [radius * Math.cos(lat) * Math.cos(lon), radius * Math.cos(lat) * Math.sin(lon), radius * Math.sin(lat)];
}
