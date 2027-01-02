/** Generates basins off the main thread: the body in the first message, then one basin per message. */
import type { Body } from "../bodies/body.ts";
import { posted } from "./post.ts";
import { generateBasin } from "./procedural.ts";

export interface BasinRequest {
  readonly face: number;
  readonly x: number;
  readonly y: number;
  /** Whether roads are wanted, which take as long as all else. */
  readonly roads: boolean;
}

let body: Body;

addEventListener("message", (event: MessageEvent<Body | BasinRequest>) => {
  if ("radius" in event.data) body = event.data;
  else {
    const [message, buffers] = posted(generateBasin(body, event.data.face, event.data.x, event.data.y, event.data.roads ? "all" : "waters"));
    postMessage(message, { transfer: buffers });
  }
});
