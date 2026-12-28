/** A plane that turns slowly in a canvas of its own, as it would stand on the ground. */
import { flat, orbiting, place, renderer, studio, type Batch, type Turn, type Vec3 } from "../../../examples/shared/draw.ts";
import { createAirframe } from "./assets/airframe.mjs";
import { config, isBush, modelFile, otherGear, type PlaneId } from "./flight.ts";

/** Radians a second, and how far down the camera looks. */
const SPEED = 0.4, ELEVATION = 0.3;

export interface Turntable {
  show(id: PlaneId, skisDown: boolean): void;
  /** Whether it is drawn. */
  run(on: boolean): void;
}

export function turntable(canvas: HTMLCanvasElement): Turntable {
  const gl = renderer(canvas);
  const models = new Map<string, Promise<Batch[]>>();
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** What is drawn: each part with its place, those of glass last. */
  let parts: { batch: Batch; at: Float32Array }[] = [];
  let focus: Vec3 = [0, 0, 0];
  /** Metres from the middle to the farthest part, around and up. */
  let around = 1, high = 1;
  let request = 0, chosen = 0;

  function draw(now: number): void {
    request = requestAnimationFrame(draw);
    const width = Math.round(canvas.clientWidth * devicePixelRatio), height = Math.round(canvas.clientHeight * devicePixelRatio);
    if (!width || !parts.length) return;
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const eye = orbiting(still ? 2.6 : (now / 1000) * SPEED, ELEVATION);
    // The same at every angle, so that the plane does not swell and shrink as it turns.
    const scale = 0.95 * Math.min(width / around, height / (around * Math.sin(ELEVATION) + high * Math.cos(ELEVATION)));
    gl.begin(flat(eye, focus, scale / width, scale / height), studio(eye));
    for (const { batch, at } of parts) gl.draw(batch, at, batch.colour, false);
  }

  return {
    async show(id, skisDown) {
      const turn = ++chosen;
      const file = modelFile(id);
      let loading = models.get(file);
      if (!loading) models.set(file, (loading = gl.load(`${file}.glb`)));
      const batches = await loading;
      if (turn !== chosen) return;
      const hidden = isBush(id) ? otherGear(id) : [];
      const pose: Record<string, Turn> = createAirframe(config(id)).step({ skisDown }, 0);
      const shown = batches.filter((batch) => !hidden.includes(batch.name)).sort((a, b) => Number(a.glass) - Number(b.glass));
      parts = shown.map((batch) => ({ batch, at: pose[batch.name] ? place(batch.pivot, pose[batch.name]) : place(batch.pivot) }));
      const low = [0, 1, 2].map((i) => Math.min(...shown.map((b) => b.min[i]))), top = [0, 1, 2].map((i) => Math.max(...shown.map((b) => b.max[i])));
      focus = low.map((x, i) => (x + top[i]) / 2) as unknown as Vec3;
      around = Math.hypot(top[0] - low[0], top[2] - low[2]) / 2;
      high = (top[1] - low[1]) / 2;
    },
    run(on) {
      cancelAnimationFrame(request);
      if (on) request = requestAnimationFrame(draw);
    },
  };
}
