/**
 * One plane, flown by the kit's `BushPlanes`. The kit is left as it is: what the
 * game needs otherwise (a start on a runway, no reset after a jump, standing
 * still while the editor has the camera) is done in the simulator it is handed.
 */
import type { Vec3 } from "../../../src/contracts.ts";
import type { LocalFrame, Point, Sample, Simulators, Step } from "../../../src/sim/index.ts";
import { along, type Airfield } from "./airfields-shared.ts";
import { slide, solidIce } from "./ice.ts";
import { treeStrikes } from "./trees.ts";

/** The bush plane, by the landing gear it is on: tires, floats, skis. */
export type Gear = "kestrel" | "osprey" | "lynx";
export type PlaneId = Gear | "veyra" | "torren" | "torrenpolar";

export const isBush = (id: PlaneId): id is Gear => id === "kestrel" || id === "osprey" || id === "lynx";

/** The name of the plane's GLB: the bush plane has one for all its gear. */
export const modelFile = (id: PlaneId): string => (isBush(id) ? "tandem" : id);

/** The stick and pedals, -1 to 1: right, back and right are positive. */
export interface Controls {
  roll: number; pitch: number; yaw: number;
  /** How fast the engine's lever moves, -1 to 1. */
  throttle: number;
  /** Nose up, right and right are positive, -1 to 1. */
  trim: number; rollTrim?: number; rudderTrim?: number;
  /** 0 to 1, for 40°. */
  flaps: number;
  brake: boolean;
  ignition: boolean;
  /** What only the jet and the transports have. An engine or a pair of them runs unless told not to. */
  ignitionL?: boolean; ignitionR?: boolean;
  ignition1?: boolean; ignition2?: boolean; ignition3?: boolean; ignition4?: boolean;
  gearDown?: boolean; skisDown?: boolean; spoilers?: boolean; rampOpen?: boolean;
  autoThrottle?: boolean; targetMps?: number;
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
  /** Of each of the transports' propellers. */
  propRPM: number[];
  /** How far out the landing gear, the spoilers, the cargo door and the ramp are, 0 to 1. */
  gear: number; spoilers: number; door: number; ramp: number;
  /** Which the skis are set to, and how far up they are now, metres. */
  skisDown: boolean; skiLift: number;
  autoThrottle?: boolean;
  /** Litres, and kilograms with what is left of them. */
  fuelL: number; mass: number;
  /** Where the controls are, which takes them a moment. */
  stick: { roll: number; pitch: number; yaw: number; flaps: number };
  /** What the switches were at in the last step. */
  switches: { brake: boolean };
  contact: boolean; crashed: boolean; status: string;
  /** East, north and up, m/s. */
  wind: [number, number, number];
  /** The kit's plane: its points are forward, right and up from the model's origin. */
  p: {
    points: { name: string; role: string; fru: [number, number, number] }[];
    /** What moves on the model, by the name of its node. */
    rig: Record<string, { pivot: [number, number, number]; light?: string }>;
    area: number;
    physics: { tankL: number; cl0: number; slope: number; stallDeg: number; inertia: [number, number, number]; jet?: boolean; transport?: boolean; skiGear?: boolean };
  };
}

export interface Pose {
  position: Vec3; forward: Vec3; right: Vec3; up: Vec3;
  state: PlaneState;
  samples: readonly Sample[];
  step: Step;
}

/** What bush-planes.js, loaded before the game, offers; see assets/START-HERE.md. */
declare global {
  const BushPlanes: {
  fleet: readonly (PlaneState["p"] & { id: PlaneId; gearNodes?: string[] })[];
  /** Forward, right and up of a plane, and where its points are, all east, north and up. */
  axes(state: PlaneState): [[number, number, number], [number, number, number], [number, number, number]];
  offsets(state: PlaneState): [number, number, number][];
  mount(options: {
    sim: Pick<Simulators, "frame" | "probe" | "onStep">;
    id: PlaneId;
    start: "air" | "surface";
    height: number;
    heading: number;
    controls(state: PlaneState): Controls;
    render(pose: Pose): void;
  }): { readonly state: PlaneState; setFuel(litres: number): void; close(): void };
  rigInputs(state: PlaneState): object;
  };
}

/** What the kit's airframe needs to know of a state. */
export const rigInputs = (state: PlaneState): object => BushPlanes.rigInputs(state);

/** The kit's description of a plane. */
export const config = (id: PlaneId): PlaneState["p"] => BushPlanes.fleet.find((plane) => plane.id === id)!;

/** The nodes of the bush plane's model that are the gear of `id`. */
export const gearNodes = (id: Gear): string[] => BushPlanes.fleet.find((plane) => plane.id === id)!.gearNodes!;

/** The nodes of the bush plane's model that belong to other gear than `id`'s. */
export const otherGear = (id: Gear): string[] =>
  BushPlanes.fleet.flatMap((plane) => (plane.id !== id && isBush(plane.id) ? plane.gearNodes! : []));

/** East, north and up of a frame as a vector in surface axes. */
const vector = ({ east, north, up }: LocalFrame, e: number, n: number, u: number): Vec3 =>
  [0, 1, 2].map((c) => east[c] * e + north[c] * n + up[c] * u) as unknown as Vec3;

/** Where a plane is put down: on the planet's surface, with its heading in radians, and whether on water or its ice. */
export interface Place { point: Point; heading: number; water: boolean }

/** Whether an airfield is a lake or the sea, open or frozen. */
export const onWater = ({ surface }: Airfield): boolean => surface === "water" || surface === "ice";

/** Metres in from the end of a runway where a plane stands before takeoff. */
const START = 50;

/** Where a plane starts on `field`, on a planet of `radius`. */
export const threshold = (radius: number, field: Airfield): Place => ({
  point: along(radius, field, START - field.length / 2).map((c) => c * radius) as unknown as Vec3,
  heading: (field.heading * Math.PI) / 180,
  water: onWater(field),
});

/** The kit's flight of one plane; `close` ends it. */
export interface Flight { readonly state: PlaneState; setFuel(litres: number): void; close(): void }

/** Puts plane `id` at `place`: standing with its engines idle, or flying above it. */
export function mount(
  sim: Simulators,
  id: PlaneId,
  { point, heading, water }: Place,
  air: boolean,
  hooks: { away(): boolean; controls(state: PlaneState): Controls; render(pose: Pose): void },
): Flight {
  const trees = treeStrikes(sim);
  return BushPlanes.mount({
    sim: {
      // The kit starts under the camera; here it starts where it was put.
      frame: () => sim.frame(point),
      // A lake is there only once the camera has been near for a moment: look at the place, and
      // keep the kit waiting, or it would put the floats on dry ground.
      probe() {
        const probe = sim.probe();
        let there = !water;
        return {
          sample(points) {
            const samples = probe.sample(points);
            if ((there ||= samples[0].water !== null)) return solidIce(samples);
            const from = sim.frame(point);
            sim.look({ position: from.point(-30 * Math.sin(heading), -30 * Math.cos(heading), samples[0].ground + 30), forward: vector(from, Math.sin(heading), Math.cos(heading), -0.4) });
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
    start: air ? "air" : "surface",
    height: !air ? 0 : isBush(id) ? 150 : 500,
    heading,
    controls: hooks.controls,
    render(pose) {
      slide(pose);
      trees.check(pose);
      hooks.render(pose);
    },
  });
}
