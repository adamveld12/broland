/** The five vehicles of the kit, as `assets/fleet.json` describes them. See the kit's notes for units. */
import type { Vec3 } from "../../src/contracts.ts";
import list from "./assets/fleet.json";

export type { Vec3 };

export interface Engine {
  hp: number;
  efficiency: number;
  ratios: number[];
  reverse: number;
  idle: number;
  launch: number;
  peakRpm: number;
  upshift: number;
  downshift: number;
  redline: number;
  cdA: number;
  rolling: number;
  gripG: number;
  brakeG: number;
  shiftTime: number;
}

export interface Gauge { node: string; sweepRad: number; signal: string; fullScaleKmh?: number; fullScaleRpm?: number }

/** Model coordinates are x right, y up and z aft, from nominal ground level between the axles. */
export interface Spec {
  id: string;
  name: string;
  mass: number;
  radius: number;
  width: number;
  /** Degrees. */
  maxSteer: number;
  travel: number;
  eye: Vec3;
  wheels: { node: string; center: Vec3; steer: number }[];
  boxes: { center: Vec3; size: Vec3 }[];
  gauges: Gauge[];
  tankL: number;
  idleLPH: number;
  powerLPH: number;
  steeringRatio: number;
  drive: string;
  engine: Engine;
}

export const FLEET = list as unknown as Spec[];
