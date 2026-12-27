/** The kit's engine, gearbox and fuel tank (its drive.js), turned from a speed into a force at the tires. */
import type { Spec } from "./fleet.ts";

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));

export interface Powertrain {
  mode: "auto" | "manual";
  /** -1 reverse, 0 neutral, then the forward gears. */
  gear: number;
  /** Seconds left of a change of gear. */
  shift: number;
  rpm: number;
  hp: number;
  fuelL: number;
}

export const powertrain = (spec: Spec, mode: Powertrain["mode"] = "auto"): Powertrain =>
  ({ mode, gear: 1, shift: 0, rpm: spec.engine.idle, hp: 0, fuelL: spec.tankL });

const ratioOf = ({ engine }: Spec, gear: number): number => (gear === -1 ? engine.reverse : engine.ratios[gear - 1] ?? 0);

/** One step of a sequential gearbox by hand; false if the box will not take it. */
export function shiftBy(spec: Spec, p: Powertrain, delta: -1 | 1, speed: number): boolean {
  p.mode = "manual";
  const next = p.gear + delta;
  if (next < -1 || next > spec.engine.ratios.length || p.shift > 0) return false;
  if ((next === -1 && speed > 0.5) || (next > 0 && speed < -0.5)) return false;
  if (Math.abs(speed) * ratioOf(spec, next) * 30 / (Math.PI * spec.radius) > spec.engine.redline) return false;
  p.gear = next;
  p.shift = spec.engine.shiftTime;
  return true;
}

export interface Command {
  /** -1 to 1: forwards and, in automatic, braking and then reverse. */
  power: number;
  brake: boolean;
}

/**
 * Runs the engine for `h` seconds at `speed`, m/s along the nose. Returns the
 * push asked of the driven wheels, N and signed, and whether the pedals brake.
 */
export function drive(spec: Spec, p: Powertrain, { power, brake }: Command, speed: number, flooded: boolean, h: number): { thrust: number; braking: boolean } {
  const { engine: m, radius } = spec;
  const command = flooded || brake || p.fuelL <= 0 ? 0 : clamp(power, -1, 1);
  const rpmWheel = Math.abs(speed) * 30 / (Math.PI * radius);
  const auto = p.mode === "auto";
  if (auto) {
    // Only the pedal selects reverse: rolling back down a hill does not.
    if (speed <= 0.5 && command < 0) {
      p.gear = -1;
      p.shift = 0;
    } else if (speed >= -0.5 && p.gear < 1) {
      p.gear = 1;
      p.shift = 0;
    }
  }
  const opposing = auto ? speed * power < 0 && Math.abs(speed) > 0.5 : power < 0;
  const pedal = opposing || p.fuelL <= 0 || !p.gear ? 0 : Math.abs(command);
  if (auto && p.gear > 0 && p.shift <= 0) {
    const rpm = rpmWheel * m.ratios[p.gear - 1];
    if (rpm >= m.upshift && p.gear < m.ratios.length) {
      p.gear++;
      p.shift = m.shiftTime;
    } else if (p.gear > 1 && rpm < m.downshift) {
      p.gear--;
      p.shift = m.shiftTime;
    }
  }
  const ratio = ratioOf(spec, p.gear);
  const running = !flooded && p.fuelL > 0;
  const freeRev = running && p.gear === 0 ? Math.max(0, command) : 0;
  p.rpm = !running ? 0
    : freeRev ? m.idle + (m.redline - m.idle) * freeRev
    : Math.min(m.redline, Math.max(m.idle + (m.launch - m.idle) * pedal, rpmWheel * ratio));
  // Broad torque band followed by a constant-power region.
  const curve = Math.min(1, p.rpm / m.peakRpm) * Math.min(1, 0.67 + 0.33 * p.rpm / m.launch);
  const limiter = clamp((m.redline - rpmWheel * ratio) / 120, 0, 1);
  p.hp = running ? m.hp * limiter * curve * pedal * (p.gear === -1 ? 0.28 : 1) * (p.shift > 0 ? 0.12 : 1) : 0;
  p.shift = Math.max(0, p.shift - h);
  if (running) p.fuelL = Math.max(0, p.fuelL - (spec.idleLPH + spec.powerLPH * (p.hp / m.hp + 0.06 * freeRev)) * h / 3600);
  const torque = m.hp * 745.699872 * (p.hp / m.hp) / Math.max(1, p.rpm * Math.PI / 30);
  return { thrust: (p.gear === -1 ? -1 : 1) * torque * ratio * m.efficiency / radius, braking: brake || opposing };
}
