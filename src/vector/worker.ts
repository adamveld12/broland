/** Generates basins off the main thread, one per message. */
import { generateBasin } from "./procedural.ts";

export interface BasinRequest {
  readonly seed: number;
  readonly face: number;
  readonly x: number;
  readonly y: number;
}

addEventListener("message", (event: MessageEvent<BasinRequest>) => {
  const { seed, face, x, y } = event.data;
  postMessage(generateBasin(seed, face, x, y));
});
