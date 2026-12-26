/**
 * One plane, flown by the kit's `BushPlanes`. The kit is left as it is: what the
 * game needs otherwise (a start on the ground, no reset after a jump, standing
 * still while the editor has the camera) is done in the simulator it is handed.
 */
import type { Vec3 } from "../../src/contracts.ts";
import type { Point, Sample, Simulators, Step } from "../../src/sim/index.ts";
import { along, type Airfield } from "./airfields-shared.ts";

export type PlaneId = "kestrel" | "osprey" | "lynx";

export interface Controls { bank: number; pitch: number; throttle: number; brake: number }

export interface PlaneState {
  /** Metres east and north of where it was last put down, and above the sea. */
  e: number; n: number; h: number;
  yaw: number; roll: number; pitch: number;
  /** Airspeed over the ground's plane and vertical speed, m/s. */
  v: number; vz: number;
  power: number; prop: number;
  contact: boolean; crashed: boolean; status: string;
  /** East, north and up, m/s. */
  wind: [number, number, number];
  /** The kit's plane: its points are forward, right and up from the model's origin. */
  p: { points: { fru: [number, number, number] }[] };
}

export interface Pose {
  position: Vec3; forward: Vec3; right: Vec3; up: Vec3;
  state: PlaneState;
  samples: readonly Sample[];
  step: Step;
}

/** What bush-planes.js, loaded before the game, offers; see assets/README.md. */
declare const BushPlanes: {
  mount(options: {
    sim: Pick<Simulators, "frame" | "probe" | "onStep">;
    id: PlaneId;
    height: number;
    heading: number;
    controls(state: PlaneState): Controls;
    render(pose: Pose): void;
  }): { readonly state: PlaneState; reset(): void; close(): void };
};

/** Metres in from the end of a runway where a plane stands before takeoff. */
const START = 50;

/** Puts plane `id` on `field`, standing with its engine idle. */
export function mount(
  sim: Simulators,
  id: PlaneId,
  field: Airfield,
  hooks: { away(): boolean; controls(state: PlaneState): Controls; render(pose: Pose): void },
): { restart(at: Airfield): void; close(): void } {
  let home = field;
  const start = (): Point => along(home, START - home.length / 2).map((c) => c * 6_360_000) as unknown as Vec3;
  /** Set after the kit has made its state, which starts in the air. */
  const stand = (state: PlaneState): void => {
    Object.assign(state, { v: 0, vz: 0, power: 0, contact: true, yaw: (home.heading * Math.PI) / 180 });
  };
  const flight = BushPlanes.mount({
    sim: {
      // The kit starts under the camera; here it starts on the runway.
      frame: () => sim.frame(start()),
      probe: () => sim.probe(),
      // It starts over after a jump of the clock or the camera: never tell it of one.
      onStep: (listener) => sim.onStep((step) => {
        if (!hooks.away()) listener({ ...step, jumped: false });
      }),
    },
    id,
    height: 0,
    heading: 0,
    controls: hooks.controls,
    render: hooks.render,
  });
  stand(flight.state);
  return {
    restart(at) {
      home = at;
      flight.reset();
      stand(flight.state);
    },
    close: () => flight.close(),
  };
}
