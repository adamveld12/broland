/** Sets a vehicle's model to its state: wheels, steering wheel, needles and lamps (the kit's pose.js and gauges.js). */
import type { Model, Part } from "../shared/model.ts";
import type { Gauge, Vec3 } from "./fleet.ts";
import { speed, type Vehicle } from "./physics.ts";
import { clamp } from "./vec.ts";

/** Linear colours, a share of the brightest glow. */
const HEAD = [1, 0.72, 0.36];
const STOP = [0.45, 0.002, 0.001];
const TAIL = [0.09, 0.0005, 0];

/** A node's place: turned `about` x then y, or about z, and moved to `at`. */
function transform(at: Vec3, x: number, y: number, z = 0): Float32Array<ArrayBuffer> {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
  // Columns of Ry · Rx · Rz.
  return new Float32Array([
    cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz, 0,
    -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz, 0,
    sy * cx, -sx, cy * cx, 0,
    at[0], at[1], at[2], 1,
  ]);
}

/** A positive angle turns the needle against the clock; it rests at the low stop. */
function needle({ signal, sweepRad, fullScaleKmh = 1, fullScaleRpm = 1 }: Gauge, v: Vehicle): number {
  const share = signal === "rpm" ? v.powertrain.rpm / fullScaleRpm
    : signal === "fuel" ? v.powertrain.fuelL / v.spec.tankL
    : (3.6 * Math.abs(speed(v))) / fullScaleKmh;
  return -sweepRad * clamp(share, 0, 1);
}

export function pose(model: Model, parts: readonly Part[], v: Vehicle, lights: boolean): void {
  const pivot = (name: string): Vec3 => [...(parts.find((p) => p.name === name)?.pivot ?? [0, 0, 0])];
  v.spec.wheels.forEach(({ node, center, steer }, i) => {
    const lift = clamp(v.wheels[i].compression, -v.spec.travel, v.spec.travel);
    model.move(node, transform([center[0], center[1] + lift, center[2]], v.roll, -v.steer * steer));
  });
  model.move("Steering", transform(pivot("Steering"), 0, 0, -v.spec.steeringRatio * v.steer));
  for (const gauge of v.spec.gauges) model.move(gauge.node, transform(pivot(gauge.node), 0, 0, needle(gauge, v)));
  model.glow("lamp", lights ? HEAD : null);
  model.glow("stopLens", v.braking ? STOP : lights ? TAIL : null);
}
