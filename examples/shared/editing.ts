/**
 * The world editor over a game that has the camera. On opening, the camera
 * rises to a view for editing and is then the player's; on closing, it flies
 * back to where the game had it. The game stands still while `away`.
 */
import { PLANET, type Vec3, type ViewState } from "../../src/contracts.ts";
import type { Scene } from "../../src/scene.ts";
import type { Simulators } from "../../src/sim/index.ts";
import {
  addScaled, copy, cross, dot, length, normalize, quatCopy, quatFromBasis, quatNormalize, quatSet, rotate, scale, sub,
  type MQuat, type MVec3,
} from "../../src/nav/math.ts";

/** The view for editing: metres above what is looked at, and degrees below level. */
const HEIGHT = 150;
const DOWN = 40;
/** Seconds of a flight either way. */
const FLIGHT = 1;

interface Spot { readonly position: MVec3; readonly orientation: MQuat }

export interface EditingOptions {
  /** What to look at when the editor opens, a position in surface axes. */
  subject(): Vec3;
  /** The editor has opened and the game is to stand still. */
  opened?(): void;
}

export interface Editing {
  /** The editor is open or the camera is on its way back: move nothing and leave the camera alone. */
  readonly away: boolean;
}

/** Call before the game adds its own step listeners, which are then to do nothing while `away`. */
export function editing(
  broland: { readonly editing?: boolean; readonly sim: Simulators; readonly scene: Scene },
  { subject, opened }: EditingOptions,
): Editing {
  const { sim, scene } = broland;
  const spot = (): Spot => ({ position: [0, 0, 0], orientation: [0, 0, 0, 1] });
  const keep = (to: Spot, position: Vec3, orientation: ViewState["orientation"]): void => {
    copy(position, to.position);
    quatCopy(orientation, to.orientation);
  };
  /** The camera as last drawn, where the game left it, and the ends of the flight under way. */
  const seen = spot(), home = spot(), from = spot(), to = spot();
  const probe = sim.probe();
  scene.add((_, view) => keep(seen, view.surfacePos, view.orientation));

  let state: "game" | "rising" | "free" | "returning" = "game";
  let began = 0;
  let arrived = false;

  const fly = (next: "rising" | "returning"): void => {
    keep(from, seen.position, seen.orientation);
    state = next;
    began = performance.now();
    arrived = false;
  };

  /** Up and back from the subject, facing the way the camera faces now. */
  const editView = (): void => {
    const target = subject();
    const up = normalize(target);
    const ahead = rotate(seen.orientation, [0, 0, -1]);
    normalize(addScaled(ahead, up, -dot(ahead, up), ahead), ahead);
    const tangent = Math.tan((DOWN * Math.PI) / 180);
    addScaled(addScaled(target, up, HEIGHT, to.position), ahead, -HEIGHT / tangent, to.position);
    // Clear of a hill behind the subject.
    const { ground } = probe.sample([to.position])[0];
    const low = PLANET.radius + ground + HEIGHT / 3 - length(to.position);
    if (low > 0) addScaled(to.position, up, low, to.position);
    const forward = normalize(sub(target, to.position));
    const right = normalize(cross(forward, up));
    quatFromBasis(right, cross(right, forward), scale(forward, -1), to.orientation);
  };

  const position: MVec3 = [0, 0, 0];
  const orientation: MQuat = [0, 0, 0, 1];
  /** The camera `t` of the way from `from` to `to`, round the planet and not through it. */
  const between = (t: number): void => {
    const a = from.position, b = to.position;
    const s = t * t * (3 - 2 * t);
    const inner = length(a), outer = length(b);
    const hump = 4 * s * (1 - s) * Math.min(30_000, length(sub(b, a, position)) / 8);
    for (let i = 0; i < 3; i++) position[i] = (a[i] / inner) * (1 - s) + (b[i] / outer) * s;
    scale(normalize(position, position), inner + (outer - inner) * s + hump, position);
    const p = from.orientation, q = to.orientation;
    const sign = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0 ? -1 : 1;
    const mix = (i: number): number => p[i] * (1 - s) + q[i] * sign * s;
    quatNormalize(quatSet(mix(0), mix(1), mix(2), mix(3), orientation), orientation);
    sim.look({ position, forward: rotate(orientation, [0, 0, -1]), up: rotate(orientation, [0, 1, 0]) });
  };

  sim.onStep(() => {
    const open = broland.editing === true;
    if (open && (state === "game" || state === "returning")) {
      if (state === "game") {
        keep(home, seen.position, seen.orientation);
        opened?.();
      }
      fly("rising");
      editView();
    } else if (!open && (state === "rising" || state === "free")) {
      fly("returning");
      keep(to, home.position, home.orientation);
    }
    if (state !== "rising" && state !== "returning") return;
    // The last pose of a flight has been shown for a frame before the camera is let go.
    if (arrived) {
      if (state === "rising") {
        sim.look(null);
        state = "free";
      } else state = "game";
      return;
    }
    const t = Math.min(1, (performance.now() - began) / (FLIGHT * 1000));
    arrived = t === 1;
    between(t);
  });

  return {
    get away() {
      return broland.editing === true || state !== "game";
    },
  };
}
