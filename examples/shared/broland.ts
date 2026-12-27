/** What the engine's page leaves on `window` for a game that is loaded after it. */
import type { Scene } from "../../src/scene.ts";
import type { Simulators } from "../../src/sim/index.ts";
import type { TestPage } from "../../src/testing.ts";

export interface Broland {
  sim: Simulators;
  scene: Scene;
  /** These two are there once the saved world has loaded. */
  world?: { readonly name: string; load(file: Blob): Promise<void> };
  /** True while the world editor is open. */
  readonly editing?: boolean;
  /** With `?test` in the address. */
  readonly test?: TestPage;
}

declare global {
  interface Window { broland?: Broland }
}
