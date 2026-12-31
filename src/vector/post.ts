/**
 * A basin as the worker posts it: its flat arrays handed over instead of
 * copied, and without the points of its curves and outlines, which are the same
 * again as tens of thousands of small arrays. Taking those in stalled a frame.
 */
import type { Vec3 } from "../contracts.ts";
import type { AreaRecord, CurveRecord } from "./network.ts";
import type { Basin } from "./procedural.ts";

type Bare<T> = Omit<T, "points">;

export interface Posted extends Omit<Basin, "curves" | "areas"> {
  readonly curves: readonly Bare<CurveRecord>[];
  readonly areas: readonly Bare<AreaRecord>[];
}

/** The message and what to hand over with it. */
export function posted(basin: Basin): [Posted, ArrayBuffer[]] {
  const buffers = new Set<ArrayBuffer>();
  const bare = <T extends { points: unknown }>({ points: _, ...rest }: T): Bare<T> => {
    for (const value of Object.values(rest)) if (ArrayBuffer.isView(value)) buffers.add(value.buffer as ArrayBuffer);
    return rest;
  };
  return [{ ...basin, curves: basin.curves.map(bare), areas: basin.areas.map(bare) }, [...buffers]];
}

/** The basin of a message; points are made when they are first asked for. */
export function received(message: Posted, radius: number): Basin {
  const whole = <T extends { m: Float64Array }>(record: T): T & { points: readonly Vec3[] } => {
    let points: Vec3[] | undefined;
    return Object.defineProperty(record, "points", {
      enumerable: true,
      get: () => (points ??= Array.from({ length: record.m.length / 3 }, (_, i): Vec3 => [record.m[3 * i] / radius, record.m[3 * i + 1] / radius, record.m[3 * i + 2] / radius])),
    }) as T & { points: readonly Vec3[] };
  };
  return { ...message, curves: message.curves.map(whole), areas: message.areas.map(whole) };
}
