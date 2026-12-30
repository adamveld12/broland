/**
 * Frozen lakes, which the kit knows nothing of. Where the ice carries, a plane
 * is told of solid ground at its top instead of water over the lake bed, and on
 * bare ice its brakes and its sideways grip hold much less than the kit gives
 * them on any ground.
 */
import type { Sample } from "../../../src/sim/index.ts";
import type { Pose } from "./flight.ts";

/** The share of the kit's braking and sideways grip that bare ice leaves. */
const GRIP = 0.25;
const GRAVITY = 9.80665;

type Vector = [number, number, number];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = ([x, y, z]: Vector, [a, b, c]: Vector): Vector => [y * c - z * b, z * a - x * c, x * b - y * a];

/** Makes ice that carries the ground of what was sampled. */
export function solidIce(samples: readonly Sample[]): readonly Sample[] {
  for (const sample of samples) {
    // `under` is ice only where it carries, bare or with snow on it.
    if (sample.surface.under !== "ice" || !sample.water) continue;
    sample.ground = sample.water.height;
    sample.water = null;
  }
  return samples;
}

/**
 * Gives back what bare ice does not hold of the last step's friction: the kit's
 * own forces at each wheel or ski, worked out again as `advance` does in
 * bush-planes.js, on level ground.
 */
export function slide({ state, samples, step }: Pose): void {
  const dt = step.paused ? 0 : Math.min(step.dt, 0.1);
  if (!dt || state.crashed || !state.contact) return;
  const { points, physics } = state.p;
  const [forward, right, up] = BushPlanes.axes(state);
  const down: Vector = [-up[0], -up[1], -up[2]];
  const body = (v: Vector): Vector => [dot(v, forward), dot(v, right), dot(v, down)];
  const offsets = BushPlanes.offsets(state);
  const force: Vector = [0, 0, 0], torque: Vector = [0, 0, 0];
  points.forEach(({ name, role }, i) => {
    if ((role !== "wheel" && role !== "ski") || samples[i].surface.kind !== "ice" || state.gear < 0.99) return;
    const ski = role === "ski";
    if (physics.skiGear && (ski ? state.skiLift > 0.16 : state.skiLift <= 0.16)) return;
    const at = body(offsets[i]);
    const [p, q, r] = cross(state.rates, at);
    const velocity = state.velocity.map((v, c) => v + forward[c] * p + right[c] * q + down[c] * r) as Vector;
    const depth = samples[i].ground - state.h - offsets[i][2];
    if (depth <= 0) return;
    const nose = name === "Nose" || (name.startsWith("tail") && !!physics.skiGear), tail = name === "tail" || nose;
    const fraction = tail && ski && physics.skiGear ? 0.06 : tail ? 0.12 : ski ? 0.25 : 0.5;
    const load = Math.min(Math.max(state.mass * fraction * (158 * depth - 16 * velocity[2]), 0), state.mass * GRAVITY * 3);
    const steering = tail ? (nose ? 0.55 : -0.61) * state.stick.yaw : 0;
    const ahead = forward.map((v, c) => v * Math.cos(steering) + right[c] * Math.sin(steering)) as Vector;
    const length = Math.hypot(ahead[1], ahead[0]) || 1;
    const along: Vector = [ahead[0] / length, ahead[1] / length, 0];
    const aside: Vector = [along[1], -along[0], 0];
    const braking = state.switches.brake ? (ski ? 0.12 : 0.45) * Math.tanh(dot(velocity, along) * 3) : 0;
    const gripping = (ski ? 0.3 : 0.72) * Math.tanh(dot(velocity, aside) * 1.7);
    const back = along.map((v, c) => (1 - GRIP) * load * (v * braking + aside[c] * gripping)) as Vector;
    const turn = cross(at, body(back));
    for (let c = 0; c < 3; c++) {
      force[c] += back[c];
      torque[c] += turn[c];
    }
  });
  for (let c = 0; c < 3; c++) {
    state.velocity[c] += (dt * force[c]) / state.mass;
    state.rates[c] += (dt * torque[c]) / physics.inertia[c];
  }
}
