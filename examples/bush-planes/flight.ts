/**
 * One plane, flown by the kit's `BushPlanes`. The kit is left as it is: what the
 * game needs otherwise (a start on a runway, no reset after a jump, standing
 * still while the editor has the camera) is done in the simulator it is handed.
 */
import type { Vec3 } from "../../src/contracts.ts";
import type { LocalFrame, Point, Sample, Simulators, Step } from "../../src/sim/index.ts";
import { along, type Airfield } from "./airfields-shared.ts";
import { treeStrikes } from "./trees.ts";

export type PlaneId = "kestrel" | "osprey" | "lynx";

/** The stick and pedals, -1 to 1: right, back and right are positive. */
export interface Controls {
  roll: number; pitch: number; yaw: number;
  /** How fast the engine's lever moves, -1 to 1. */
  throttle: number;
  /** Nose up is positive, -1 to 1. */
  trim: number;
  /** 0 to 1, for 40°. */
  flaps: number;
  brake: boolean;
  ignition: boolean;
}

export interface PlaneState {
  /** Metres east and north of where it was last put down, and above the sea. */
  e: number; n: number; h: number;
  yaw: number; roll: number; pitch: number;
  /** Airspeed and vertical speed, m/s. */
  v: number; vz: number;
  /** East, north and up, m/s; and turning about the nose, the right wing and down, radians a second. */
  velocity: [number, number, number]; rates: [number, number, number];
  /** Angle of the air to the wing, radians. */
  alpha: number;
  power: number; prop: number; rpm: number;
  /** Litres, and kilograms with what is left of them. */
  fuelL: number; mass: number;
  /** Where the controls are, which takes them a moment. */
  stick: { roll: number; pitch: number; yaw: number; flaps: number };
  contact: boolean; crashed: boolean; status: string;
  /** East, north and up, m/s. */
  wind: [number, number, number];
  /** The kit's plane: its points are forward, right and up from the model's origin. */
  p: {
    points: { name: string; role: string; fru: [number, number, number] }[];
    /** What moves on the model, by the name of its node. */
    rig: Record<string, { pivot: [number, number, number]; light?: string }>;
    area: number;
    physics: { tankL: number; cl0: number; slope: number; stallDeg: number };
  };
}

export interface Pose {
  position: Vec3; forward: Vec3; right: Vec3; up: Vec3;
  state: PlaneState;
  samples: readonly Sample[];
  step: Step;
}

/** What bush-planes.js, loaded before the game, offers; see assets/START-HERE.md. */
declare const BushPlanes: {
  mount(options: {
    sim: Pick<Simulators, "frame" | "probe" | "onStep">;
    id: PlaneId;
    start: "air" | "surface";
    height: number;
    controls(state: PlaneState): Controls;
    render(pose: Pose): void;
  }): { readonly state: PlaneState; setFuel(litres: number): void; reset(): void; close(): void };
  rigInputs(state: PlaneState): object;
};

/** What the kit's airframe needs to know of a state. */
export const rigInputs = (state: PlaneState): object => BushPlanes.rigInputs(state);

/** East, north and up of a frame as a vector in surface axes. */
const vector = ({ east, north, up }: LocalFrame, e: number, n: number, u: number): Vec3 =>
  [0, 1, 2].map((c) => east[c] * e + north[c] * n + up[c] * u) as unknown as Vec3;

/** Metres in from the end of a runway where a plane stands before takeoff. */
const START = 50;

/** Puts plane `id` on `field`, standing with its engine idle. */
export function mount(
  sim: Simulators,
  id: PlaneId,
  field: Airfield,
  hooks: { away(): boolean; controls(state: PlaneState): Controls; render(pose: Pose): void },
): { restart(at: Airfield): void; refuel(): void; close(): void } {
  let home = field;
  const start = (): Point => along(sim.body.radius, home, START - home.length / 2).map((c) => c * sim.body.radius) as unknown as Vec3;
  /** The kit takes one heading for good; this gives its new state that of the runway. */
  const turn = (state: PlaneState): void => void (state.yaw = (home.heading * Math.PI) / 180);
  const trees = treeStrikes(sim);
  const flight = BushPlanes.mount({
    sim: {
      // The kit starts under the camera; here it starts on the runway.
      frame: () => sim.frame(start()),
      // A lake is there only once the camera has been near for a moment: look at the place, and
      // keep the kit waiting, or it would put the floats on dry ground.
      probe() {
        const probe = sim.probe();
        let there = home.surface !== "water";
        return {
          sample(points) {
            const samples = probe.sample(points);
            if ((there ||= samples[0].water !== null)) return samples;
            const from = sim.frame(start());
            const turn = (home.heading * Math.PI) / 180;
            sim.look({ position: from.point(-30 * Math.sin(turn), -30 * Math.cos(turn), samples[0].ground + 30), forward: vector(from, Math.sin(turn), Math.cos(turn), -0.4) });
            return samples.map((sample) => ({ ...sample, ready: false }));
          },
          close: () => probe.close(),
        };
      },
      // It starts over after a jump of the clock or the camera: never tell it of one.
      onStep: (listener) => sim.onStep((step) => {
        if (!hooks.away()) listener({ ...step, jumped: false });
      }),
    },
    id,
    start: "surface",
    height: 0,
    controls: hooks.controls,
    render(pose) {
      trees.check(pose);
      hooks.render(pose);
    },
  });
  turn(flight.state);
  return {
    restart(at) {
      home = at;
      flight.reset();
      trees.clear();
      turn(flight.state);
    },
    refuel: () => flight.setFuel(flight.state.p.physics.tankL),
    close: () => flight.close(),
  };
}
