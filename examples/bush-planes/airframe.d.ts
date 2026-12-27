/** Types of what the game takes from assets/airframe.mjs; see assets/START-HERE.md. */
declare module "*/airframe.mjs" {
  export function createAirframe(config: object): {
    /** Each part's rotation in radians, and whether a lamp is lit; for landing gear, how far up it is, metres. */
    step(inputs: object, dt: number): Record<string, { x: number; y: number; z: number; lit: boolean; lift?: number; visible?: boolean }>;
  };
}
