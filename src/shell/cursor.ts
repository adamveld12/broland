/** How far away the thing under the cursor is, read from the depth of the finished scene. */
import { SUN, type ViewState } from "../contracts";
import { NEAR, type SceneTargets } from "../frame";
import { rotate } from "../nav/math";
import shader from "./cursor.wgsl" with { type: "text" };

const INTERVAL_MS = 100;

/** Metres along a unit ray from the camera to the sun's surface, null when it misses. */
function sunAlong(ray: readonly number[], [x, y, z]: ViewState["sunOffset"]): number | null {
  const along = x * ray[0] + y * ray[1] + z * ray[2];
  const inside = SUN.radius ** 2 - (x * x + y * y + z * z - along * along);
  return along > 0 && inside >= 0 ? along - Math.sqrt(inside) : null;
}

/**
 * Each frame: record(encoder, ...) once the scene has its depth, submit,
 * collect(). `distance` lags by a few frames.
 */
export class CursorDistance {
  /** Metres to what is drawn under the cursor, or to the sun; null for sky. */
  distance: number | null = null;
  /** The mouse over the canvas as shares of its size; null while the crosshair is the cursor. */
  private mouse: { x: number; y: number } | null = null;
  private readonly pipeline: GPUComputePipeline;
  private readonly pixel: GPUBuffer;
  private readonly found: GPUBuffer;
  private readonly readback: GPUBuffer;
  private depth: GPUTextureView | null = null;
  private group: GPUBindGroup | null = null;
  /** What the depth being read turns into metres; null when none is. */
  private pending: ((depth: number) => number | null) | null = null;
  private last = -Infinity;
  private busy = false;

  constructor(private readonly device: GPUDevice, canvas: HTMLCanvasElement) {
    this.pipeline = device.createComputePipeline({
      label: "cursor distance",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "cursor distance", code: shader }) },
    });
    const buffer = (size: number, usage: number): GPUBuffer => device.createBuffer({ label: "cursor distance", size, usage });
    this.pixel = buffer(8, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.found = buffer(4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    this.readback = buffer(4, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    canvas.addEventListener("pointermove", (e) => {
      const captured = document.pointerLockElement === canvas;
      this.mouse = captured ? null : { x: e.offsetX / canvas.clientWidth, y: e.offsetY / canvas.clientHeight };
    });
    canvas.addEventListener("pointerleave", () => (this.mouse = null));
  }

  record(encoder: GPUCommandEncoder, view: ViewState, targets: SceneTargets): void {
    const now = performance.now();
    if (this.busy || now - this.last < INTERVAL_MS) return;
    this.last = now;
    const { width, height, depth } = targets;
    if (depth !== this.depth) {
      this.depth = depth;
      this.group = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: depth },
          { binding: 1, resource: { buffer: this.pixel } },
          { binding: 2, resource: { buffer: this.found } },
        ],
      });
    }
    const { x, y } = this.mouse ?? { x: 0.5, y: 0.5 };
    this.device.queue.writeBuffer(this.pixel, 0, new Uint32Array([
      Math.min(Math.floor(x * width), width - 1), Math.min(Math.floor(y * height), height - 1),
    ]));
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(this.found, 0, this.readback, 0, 4);

    const tan = Math.tan(view.fovY / 2);
    const right = (2 * x - 1) * tan * (width / height), up = (1 - 2 * y) * tan;
    const length = Math.hypot(right, up, 1);
    const sun = sunAlong(rotate(view.orientation, [right / length, up / length, -1 / length]), view.sunOffset);
    // Depth is NEAR over the distance straight ahead; 0 is where nothing was drawn.
    this.pending = (d) => (d > 0 ? (NEAR / d) * length : sun);
  }

  collect(): void {
    const { pending, readback } = this;
    if (!pending) return;
    this.pending = null;
    this.busy = true;
    readback.mapAsync(GPUMapMode.READ).then(
      () => {
        this.distance = pending(new Float32Array(readback.getMappedRange())[0]);
        readback.unmap();
        this.busy = false;
      },
      // Mapping fails only when the device is lost, which is reported elsewhere.
      () => {},
    );
  }
}
