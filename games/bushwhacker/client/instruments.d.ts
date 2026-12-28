/** Types of what the game takes from assets/instruments.mjs; see assets/START-HERE.md. */
declare module "*/instruments.mjs" {
  export function fromFlight(state: import("./flight.ts").PlaneState): object;
  export function paintPanel(canvas: HTMLCanvasElement, telemetry: object, model: object): void;
}
