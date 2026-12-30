/** What the engine's page leaves on `window` for a game that is loaded after it. */
import type { Scene } from "../../src/scene.ts";
import type { Simulators } from "../../src/sim/index.ts";
import type { TestPage } from "../../src/testing.ts";
import type { Driven, Sky } from "../../src/world/index.ts";

export interface Broland {
  sim: Simulators;
  scene: Scene;
  /** Builds the rows of the Settings tab into `parent`, for a game without the editor. Call `refresh` while they show. */
  settings(parent: HTMLElement): { refresh(): void };
  /** These two are there once the saved world has loaded. */
  world?: { readonly name: string; load(file: Blob): Promise<void>; sky(sky: Sky | null): Promise<void>; drive(source: Driven | null): Promise<void> };
  /** True while the world editor is open. */
  readonly editing?: boolean;
  /** With `?test` in the address. */
  readonly test?: TestPage;
}

declare global {
  interface Window { broland?: Broland }
}
