/** Behind the vehicle or in its driver's seat, taken with `sim.look`; a drag turns the view. */
import type { Probe, Simulators } from "../../src/sim/index.ts";
import { Zoom } from "../shared/zoom.ts";
import type { Vec3 } from "./fleet.ts";
import { placed, type Vehicle } from "./physics.ts";
import { add, clamp, dot, flat, length, R, scale, sub, unit, cross } from "./vec.ts";

/** Least metres of the chasing eye above the ground or water. */
const CLEAR = 0.8;

export class Camera {
  cockpit = false;
  /** How far out the chasing eye is; the driver's seat stays put. */
  readonly zoom = new Zoom();
  /** How far a drag has turned the view, radians. */
  private yaw = 0;
  private pitch = 0;
  private readonly ground: Probe;
  /** The chasing eye from the vehicle, smoothed; null to jump there. */
  private offset: Vec3 | null = null;

  constructor(private readonly sim: Simulators) {
    this.ground = sim.probe();
  }

  next(): void {
    this.cockpit = !this.cockpit;
    this.yaw = this.pitch = 0;
    this.offset = null;
  }

  jump(): void {
    this.offset = null;
  }

  /** Turns the view by a drag of `x` and `y` pixels. */
  drag(x: number, y: number): void {
    this.yaw += x * 0.005;
    this.pitch = clamp(this.pitch + y * 0.004, this.cockpit ? -0.9 : -0.2, 1.1);
  }

  follow(v: Vehicle, dt: number): void {
    const vertical = unit(v.position);
    /** A direction `turn` radians right of `ahead` and `lift` above it. */
    const towards = (ahead: Vec3, side: Vec3, above: Vec3, turn: number, lift: number): Vec3 =>
      add(add(scale(ahead, Math.cos(turn) * Math.cos(lift)), side, Math.sin(turn) * Math.cos(lift)), above, Math.sin(lift));
    const nose = scale(v.back, -1);
    if (this.cockpit) {
      this.sim.look({ position: placed(v, v.spec.eye), forward: towards(nose, v.right, v.up, this.yaw, -0.2 - this.pitch), up: v.up });
      return;
    }
    // Level behind the heading, so that the vehicle's rolling is seen and not ridden.
    const ahead = unit(flat(nose, vertical));
    const long = v.spec.boxes[0].size[2];
    const wanted = add(scale(towards(ahead, cross(ahead, vertical), vertical, Math.PI + this.yaw, 0.2 + this.pitch), this.zoom.distance(5 + 1.5 * long)), vertical, 1);
    const share = this.offset ? 1 - Math.exp(-dt * 5) : 1;
    this.offset = add(this.offset ?? wanted, sub(wanted, this.offset ?? wanted), share);
    let eye = add(v.position, this.offset);
    const [below] = this.ground.sample([eye]);
    const floor = R + Math.max(below.ground, below.water?.height ?? -Infinity) + CLEAR + this.zoom.lift;
    if (length(eye) < floor) eye = add(eye, unit(eye), floor - length(eye));
    const look = sub(add(v.position, vertical, 1), eye);
    this.sim.look({ position: eye, forward: look, up: dot(look, vertical) > 0.99 * length(look) ? ahead : vertical });
  }
}
