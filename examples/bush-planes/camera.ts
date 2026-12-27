/** The four views of the plane, taken with `sim.look`: chase, tail, pilot and side. */
import type { Eye } from "./cockpit.ts";
import type { Vec3 } from "../../src/contracts.ts";
import type { Probe, Simulators } from "../../src/sim/index.ts";
import type { Pose } from "./flight.ts";
import { Zoom } from "../shared/zoom.ts";

export const VIEWS = ["Chase", "Tail", "Pilot", "Side"] as const;

/** Least metres of the eye above the ground or water. */
const CLEAR = 1.5;
const add = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};

export class Camera {
  view = 0;
  /** How far out the chase, tail and side eyes are; the pilot's stays put. */
  readonly zoom = new Zoom();
  /** How far a drag has turned the view, radians. */
  yaw = 0;
  pitch = 0;
  /** The pilot's seat, of the plane being flown. */
  eye: Eye = { at: [0, 0.7, 0.3], tilt: 0 };
  private readonly ground: Probe;
  /** The eye from the plane, smoothed; null to jump there. */
  private offset: Vec3 | null = null;

  constructor(private readonly sim: Simulators) {
    this.ground = sim.probe();
  }

  next(): void {
    this.view = (this.view + 1) % VIEWS.length;
    this.yaw = this.pitch = 0;
  }

  jump(): void {
    this.offset = null;
  }

  /** Turns the view by a drag of `x` and `y` pixels. */
  drag(x: number, y: number): void {
    this.yaw += x * 0.005;
    // The pilot can look up through the windows, the others not from under the ground.
    this.pitch = Math.min(1.1, Math.max(VIEWS[this.view] === "Pilot" ? -0.9 : -0.15, this.pitch + y * 0.004));
  }

  follow({ position, forward, right, up }: Pose, dt: number): void {
    const vertical = unit(position);
    // The plane's heading on the level, which chase and side views follow.
    const nose = unit(add(forward, vertical, -(forward[0] * vertical[0] + forward[1] * vertical[1] + forward[2] * vertical[2])));
    const east: Vec3 = [nose[1] * vertical[2] - nose[2] * vertical[1], nose[2] * vertical[0] - nose[0] * vertical[2], nose[0] * vertical[1] - nose[1] * vertical[0]];
    /** A direction `turn` radians right of `ahead` and `lift` above it. */
    const towards = (ahead: Vec3, side: Vec3, above: Vec3, turn: number, lift: number): Vec3 =>
      add(add(add([0, 0, 0], ahead, Math.cos(turn) * Math.cos(lift)), side, Math.sin(turn) * Math.cos(lift)), above, Math.sin(lift));

    const view = VIEWS[this.view];
    let eye: Vec3, look: Vec3, roll = vertical;
    if (view === "Pilot") {
      // The eye of the model: x right, y up, z aft.
      const [x, y, z] = this.eye.at;
      eye = add(add(add(position, right, x), up, y), forward, -z);
      look = towards(forward, right, up, this.yaw, -this.eye.tilt - this.pitch);
      roll = up;
      this.offset = null;
    } else {
      const wanted: Vec3 = view === "Tail"
        // Fixed behind the tail, banking with the plane.
        ? add(add([0, 0, 0], towards(forward, right, up, Math.PI + this.yaw, this.pitch), this.zoom.distance(11)), up, 2.8)
        : add(add([0, 0, 0], towards(nose, east, vertical, (view === "Side" ? Math.PI / 2 : Math.PI) + this.yaw, (view === "Side" ? 0.08 : 0.16) + this.pitch), this.zoom.distance(view === "Side" ? 20 : 19)), vertical, 1);
      const share = this.offset ? 1 - Math.exp(-dt * (view === "Tail" ? 10 : 4)) : 1;
      this.offset = add(this.offset ?? wanted, add(wanted, this.offset ?? wanted, -1), share);
      eye = add(position, this.offset, 1);
      const target = add(position, view === "Side" ? [0, 0, 0] : view === "Tail" ? up : vertical, view === "Tail" ? 1.5 : 1);
      look = add(target, eye, -1);
      if (view === "Tail") roll = up;
    }
    // Never under the ground or water; the pilot's eye stays in its seat.
    const [below] = this.ground.sample([eye]);
    const radius = Math.hypot(...eye);
    const floor = this.sim.body.radius + Math.max(below.ground, below.water?.height ?? -Infinity) + CLEAR + this.zoom.lift;
    if (view !== "Pilot" && radius < floor) eye = add(eye, unit(eye), floor - radius);
    this.sim.look({ position: eye, forward: look, up: roll });
  }
}
