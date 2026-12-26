/**
 * How the wind moves the plants around the camera: the mean wind 10 m above its
 * ground, eased, and where the gust waves have travelled to. common.wgsl bends
 * the plants from these. It runs on real time, as the waves do.
 */
import type { ViewState } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { Air } from "../sky/air.ts";
import type { Wind } from "../wind/index.ts";

/** Metres between gust fronts along each surface axis, long and short; as in common.wgsl. */
const LONG = [67, 53, 41];
const SHORT = [29, 23, 31];
/** Wind under which nothing moves, and the wind above that at which the lean is half its most, m/s. */
const CALM = 0.5;
const HALF = 11;

export class Sway {
  readonly buffer: GPUBuffer;
  /** As `Sway` in common.wgsl. */
  private readonly data = new Float32Array(16);
  private readonly mean: [number, number, number] = [0, 0, 0];
  private readonly eased = [0, 0, 0];
  /** Metres the wind has carried the gust waves. */
  private readonly travel = [0, 0, 0];
  private seconds = 0;
  private started = false;

  constructor(private readonly device: GPUDevice, private readonly wind: Wind, private readonly air: Air) {
    this.buffer = device.createBuffer({ label: "plant sway", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /** `step` is the real seconds of this frame, 0 while time is paused. */
  update(view: ViewState, step: number): void {
    const { altitudeSea, altitudeGround, surfacePos } = view;
    if (altitudeSea === null || altitudeGround === null) return;
    const k = 1 / Math.hypot(surfacePos[0], surfacePos[1], surfacePos[2]);
    const x = surfacePos[0] * k, y = surfacePos[1] * k, z = surfacePos[2] * k;
    const mean = this.wind.at([x, y, z], Math.max(altitudeSea - altitudeGround, 0) + 10, { gusts: false }, this.mean);
    const along = mean[0] * x + mean[1] * y + mean[2] * z;
    const blend = this.started ? 1 - Math.exp(-step) : 1;
    this.started = true;
    const { data, eased, travel } = this;
    const up = [x, y, z];
    for (let a = 0; a < 3; a++) {
      eased[a] += (mean[a] - along * up[a] - eased[a]) * blend;
      travel[a] += eased[a] * step;
    }
    this.seconds = (this.seconds + step) % 3600;

    const speed = Math.hypot(eased[0], eased[1], eased[2]);
    const still = this.air.settings.density === 0 || speed <= CALM;
    const over = (speed - CALM) ** 2;
    for (let a = 0; a < 3; a++) {
      data[a] = still ? 0 : eased[a] / speed;
      data[4 + a] = (1 - up[a] * up[a]) / 2;
      const at = surfacePos[a] - travel[a];
      data[8 + a] = (at / LONG[a]) % 1;
      data[12 + a] = (at / SHORT[a]) % 1;
    }
    data[3] = still ? 0 : over / (over + HALF * HALF);
    data[7] = this.seconds;
    data[11] = still ? 0 : smoothstep(CALM, 9, speed);
    this.device.queue.writeBuffer(this.buffer, 0, data);
  }
}
