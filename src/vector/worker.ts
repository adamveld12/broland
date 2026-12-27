/** Generates basins off the main thread: the body in the first message, then one basin per message. */
import type { Body } from "../bodies/body.ts";
import { generateBasin } from "./procedural.ts";

export interface BasinRequest {
  readonly face: number;
  readonly x: number;
  readonly y: number;
}

let body: Body;

addEventListener("message", (event: MessageEvent<Body | BasinRequest>) => {
  if ("radius" in event.data) body = event.data;
  else postMessage(generateBasin(body, event.data.face, event.data.x, event.data.y));
});
