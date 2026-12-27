/**
 * The change of world in flight: makes the globe of the body ahead beside the one
 * that is shown, changes over once it is ready, and frees what is left behind. At
 * most two exist at once.
 */
import type { Placed } from "./bodies/body.ts";
import { levelHeight } from "./bodies/shape.ts";
import { bodyAt, bodyRotation, bodyState, takeoverRadius } from "./bodies/system.ts";
import type { ViewState } from "./contracts.ts";
import { makeAside, timed, type Globe, type Shared, type Tick } from "./globe.ts";
import { addScaled, dot, length, normalize, quatConjugate, quatMul, rotate, scale, sub, type MQuat, type MVec3 } from "./nav/math.ts";

/** Real seconds ahead that the way is looked along for the next body. */
const HORIZON = 30;
/** Frames in a row that the way must lead there, as a jump of the camera looks like great speed. */
const SURE_FRAMES = 5;
/** Milliseconds that the way may lead elsewhere before the globe made for it is given up. */
const PATIENCE = 10_000;
/** Frames in a row its ground must be complete, as one step's result can start another. */
const QUIET_FRAMES = 10;
/** Milliseconds after which it shows anyway, should something never settle. */
const LIMIT = 20_000;
/** Milliseconds that all systems must stay settled after a change before their times are logged. */
const STEADY = 5_000;
/** Milliseconds after a change at which the times are logged regardless. */
const WATCH = 30_000;

/** When each system of a new world last went from loading to settled. */
interface Settling {
  readonly globe: Globe;
  readonly began: number;
  /** 0 until it is shown. */
  entered: number;
  readonly since: Map<string, number>;
}

interface Aside {
  readonly placed: Placed;
  /** Null while it is being made. */
  globe: Globe | null;
  ready: boolean;
  quiet: number;
  waited: number;
  /** Milliseconds that the way has led elsewhere. */
  idle: number;
  /** When the making began and ended, and when it was ready to show. */
  readonly began: number;
  madeAt: number;
  readyAt: number;
  /** What each stage of the making took, for the log. */
  readonly times: string[];
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Seconds until a point at `offset` from the middle of a ball crosses its surface inwards, or outwards from inside; Infinity for never. */
function crossingTime(offset: MVec3, velocity: MVec3, radius: number): number {
  const a = dot(velocity, velocity);
  if (a === 0) return Infinity;
  const b = dot(offset, velocity), c = dot(offset, offset) - radius * radius;
  const root = Math.sqrt(b * b - a * c);
  const time = (c < 0 ? root - b : -b - root) / a;
  // NaN when it misses.
  return time >= 0 ? time : Infinity;
}

export class Crossing {
  private aside: Aside | null = null;
  /** The world that was left, until it is saved and freed. */
  private leaving: Globe | null = null;
  /** Worlds that could not be saved, by body. */
  private readonly unsaved = new Map<string, Blob>();
  private settling: Settling | null = null;
  private seen: Placed | undefined;
  private sure = 0;
  /** From the body the camera is at to the camera, in the system's axes, at the last frame. */
  private readonly last: MVec3 = [NaN, NaN, NaN];
  private readonly view: Mutable<ViewState>;

  private readonly here: MVec3 = [0, 0, 0];
  private readonly hereVelocity: MVec3 = [0, 0, 0];
  private readonly there: MVec3 = [0, 0, 0];
  private readonly thereVelocity: MVec3 = [0, 0, 0];
  private readonly offset: MVec3 = [0, 0, 0];
  private readonly velocity: MVec3 = [0, 0, 0];
  private readonly relative: MVec3 = [0, 0, 0];
  private readonly back: MQuat = [0, 0, 0, 1];
  private readonly turn: MQuat = [0, 0, 0, 1];
  private readonly surfacePos: MVec3 = [0, 0, 0];
  private readonly planetPos: MVec3 = [0, 0, 0];
  private readonly orientation: MQuat = [0, 0, 0, 1];
  private readonly sunOffset: MVec3 = [0, 0, 0];

  /** `change` shows the next globe in place of the last, whose closing it returns. */
  constructor(private readonly shared: Shared, public globe: Globe, private readonly change: (next: Globe, last: Globe) => Promise<void>) {
    const { surfacePos, planetPos, orientation, sunOffset } = this;
    this.view = { ...shared.navigator.view, frame: "planet", walking: false, swimming: false, surfacePos, planetPos, orientation, sunOffset };
  }

  /** GPU memory of the worlds that are not shown. */
  get bytes(): number {
    return (this.aside?.globe?.stats.gpuBytes ?? 0) + (this.leaving?.stats.gpuBytes ?? 0);
  }

  /** Call between frames; `elapsed` is the milliseconds since the last. It may change `globe`. */
  update(elapsed: number, timeScale: number): void {
    const { system, navigator: { view } } = this.shared;
    const at = this.globe.placed;
    const body = bodyAt(system, view.systemPos, view.time, at) ?? at;
    const next = body === at ? this.ahead(view, elapsed / 1000, timeScale) : body;
    this.sure = next === this.seen ? this.sure + 1 : 0;
    this.seen = next;

    const { aside } = this;
    if (aside?.globe) {
      if (body === aside.placed && aside.ready) {
        this.enter(aside.globe);
        return;
      }
      aside.idle = next === aside.placed || this.near(view, aside.placed) ? 0 : aside.idle + elapsed;
      if (aside.idle > PATIENCE || (next && next !== aside.placed)) {
        if (this.settling?.globe === aside.globe) this.settling = null;
        aside.globe.destroy();
        this.aside = null;
      }
    }
    if (next && !this.aside && !this.leaving && this.sure >= SURE_FRAMES) this.make(next);
  }

  /** Loads what the next world shows from here. Call after the shown globe's own `prepare`. */
  prepare(encoder: GPUCommandEncoder, tick: Tick): void {
    this.watch();
    const { aside } = this;
    if (!aside?.globe) return;
    const { globe } = aside;
    this.look(globe);
    globe.follow(this.view);
    globe.prepare(encoder, this.view, tick);
    aside.quiet = globe.enterable ? aside.quiet + 1 : 0;
    aside.waited += tick.elapsed;
    if (!aside.ready && (aside.quiet >= QUIET_FRAMES || aside.waited > LIMIT)) {
      aside.ready = true;
      aside.readyAt = performance.now();
    }
  }

  /** After the submit, as the shown globe's own. */
  collect(): void {
    this.aside?.globe?.collect();
  }

  private make(placed: Placed): void {
    const aside: Aside = { placed, globe: null, ready: false, quiet: 0, waited: 0, idle: 0, began: performance.now(), madeAt: 0, readyAt: 0, times: [] };
    this.aside = aside;
    const making = async (): Promise<void> => {
      const globe = await makeAside(this.shared, placed, aside.times);
      const unsaved = this.unsaved.get(placed.body.name);
      await timed(aside.times, "restore", Promise.resolve(unsaved ? globe.world?.resume(unsaved) : globe.world?.restore(false)));
      aside.madeAt = performance.now();
      aside.globe = globe;
      this.settling = { globe, began: aside.began, entered: 0, since: new Map() };
    };
    // One that cannot be made is not tried again: the camera is held outside of it.
    making().catch(console.error);
  }

  /** Follows the systems of the world being made, then shown, and logs once when each settled. */
  private watch(): void {
    const { settling } = this;
    if (!settling) return;
    const { globe, began, entered, since } = settling;
    const now = performance.now();
    const systems = Object.entries(globe.systems);
    // One that has nothing to do yet counts as settled, so only the last time counts.
    for (const [name, settled] of systems) {
      if (!settled) since.delete(name);
      else if (!since.has(name)) since.set(name, now);
    }
    if (!entered) return;
    const steady = since.size === systems.length && now - Math.max(entered, ...since.values()) > STEADY;
    if (!steady && now - entered < WATCH) return;
    this.settling = null;
    if (systems.length === 0) return;
    const times = systems.map(([name]) => {
      const at = since.get(name);
      return `${name}=${at === undefined ? "never" : (at - began).toFixed(0)}`;
    });
    console.info(`[crossing] ${globe.placed.body.name} settled ${times.join(" ")} entered=${(entered - began).toFixed(0)}`);
  }

  private enter(next: Globe): void {
    if (this.settling?.globe === next) this.settling.entered = performance.now();
    const last = this.globe;
    const { began, madeAt, readyAt, times } = this.aside!;
    console.info(
      `[crossing] ${last.placed.body.name}->${next.placed.body.name} ${times.join(" ")} ` +
      `ready=${(readyAt - madeAt).toFixed(0)} readyAt=${(readyAt - began).toFixed(0)} total=${(performance.now() - began).toFixed(0)}`,
    );
    this.aside = null;
    this.leaving = last;
    this.globe = next;
    this.last.fill(NaN);
    const free = async (closing: Promise<void>): Promise<void> => {
      await closing;
      const { world, placed: { body: { name } } } = last;
      if (world?.status.dirty) this.unsaved.set(name, await world.export());
      else this.unsaved.delete(name);
      // Not in the frame that already has the change to bear.
      await new Promise(requestAnimationFrame);
      last.destroy();
      this.leaving = null;
    };
    free(this.change(next, last)).catch(console.error);
  }

  /** The body that the camera's way leads to within the horizon. */
  private ahead({ systemPos, time }: ViewState, seconds: number, timeScale: number): Placed | undefined {
    const { shared: { system }, globe: { placed: at }, here, hereVelocity, there, thereVelocity, offset, velocity, relative, last } = this;
    bodyState(system, at, time, here, hereVelocity);
    sub(systemPos, here, offset);
    scale(sub(offset, last, velocity), 1 / seconds, velocity);
    for (let i = 0; i < 3; i++) last[i] = offset[i];
    // On its way down to this body it goes to no other.
    if (!Number.isFinite(velocity[0]) || crossingTime(offset, velocity, at.body.radius) < Infinity) return undefined;

    const out = dot(offset, velocity) > 0 ? crossingTime(offset, velocity, takeoverRadius(system, at)) : Infinity;
    let found: Placed | undefined, first = HORIZON, smallest = Infinity;
    for (const placed of system.bodies) {
      if (placed === at) continue;
      const reach = takeoverRadius(system, placed);
      bodyState(system, placed, time, there, thereVelocity);
      sub(systemPos, there, offset);
      // Within another's reach already, it takes over where this one's ends.
      const inside = length(offset) < reach;
      addScaled(velocity, sub(thereVelocity, hereVelocity, relative), -timeScale, relative);
      const arrival = inside ? out : crossingTime(offset, relative, reach);
      if (arrival < first || (arrival === first && reach < smallest)) {
        found = placed;
        first = arrival;
        smallest = reach;
      }
    }
    return found;
  }

  /** Whether the camera is about where one of the two takes over from the other, so that it may turn back any moment. */
  private near({ systemPos, time }: ViewState, other: Placed): boolean {
    const { system } = this.shared;
    const at = this.globe.placed;
    const inner = takeoverRadius(system, at) < takeoverRadius(system, other) ? at : other;
    bodyState(system, inner, time, this.there, this.thereVelocity);
    const share = length(sub(systemPos, this.there, this.offset)) / takeoverRadius(system, inner);
    return share > 0.5 && share < 2;
  }

  /** Writes the camera as seen from the globe's body into `view`. */
  private look({ placed, field }: Globe): void {
    const { shared: { system, navigator }, globe, view, there, back, turn } = this;
    const from = navigator.view;
    const { body } = placed;
    view.time = from.time;
    view.weatherTime = from.weatherTime;
    view.systemPos = from.systemPos;
    view.speed = from.speed;
    view.boost = from.boost;
    bodyState(system, placed, from.time, there, this.thereVelocity);
    quatConjugate(bodyRotation(system, placed, from.time, back), back);
    rotate(back, sub(from.systemPos, there, this.planetPos), this.surfacePos);
    quatMul(back, bodyRotation(system, globe.placed, from.time, turn), turn);
    quatMul(turn, from.orientation, this.orientation);
    rotate(turn, from.sunOffset, this.sunOffset);
    const altitude = length(this.surfacePos) - body.radius;
    const inside = altitude + body.radius < takeoverRadius(system, placed);
    const dir = normalize(this.surfacePos, there);
    view.altitudeSea = inside ? altitude - levelHeight(body, dir) : null;
    view.altitudeGround = inside ? altitude - Math.max(field.heightAt(dir), body.sea ? 0 : -Infinity) : null;
  }
}
