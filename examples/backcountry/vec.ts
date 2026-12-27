/** Vectors in surface axes, metres from the planet's centre: doubles hold them to well under a millimetre. */
import type { Vec3 } from "./fleet.ts";

export const R = 6_360_000;

export const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));
/** `a` without its share along the unit vector `n`. */
export const flat = (a: Vec3, n: Vec3): Vec3 => add(a, n, -dot(a, n));
export const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));
export const map3 = (a: Vec3, f: (value: number, axis: number) => number): Vec3 => [f(a[0], 0), f(a[1], 1), f(a[2], 2)];
