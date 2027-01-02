/** What the engine's page leaves on `window` for a game that is loaded after it. */
import type { Scene } from "../../src/scene.ts";
import type { Simulators } from "../../src/sim/index.ts";
import type { TestPage } from "../../src/testing.ts";
import type { Driven, Sky } from "../../src/world/index.ts";

export interface Broland {
  sim: Simulators;
  scene: Scene;
  /** The video settings over the view, which the backslash key opens too. While open the game hears no key presses. */
  settings: { readonly open: boolean; show(open: boolean): void };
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
