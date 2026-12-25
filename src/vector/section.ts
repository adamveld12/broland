/**
 * The vector features as a part of the world file: only what was changed by
 * hand. Features are stored resolved, with their height profiles, so that they
 * come back the same whatever has loaded around them.
 */
import type { Vec3 } from "../contracts.ts";
import type { Json, Section, SectionData } from "../studio/types.ts";
import type { Edits, Vectors } from "./index.ts";
import { buildArea, type AreaRecord, type CurveRecord, type NodeRecord } from "./network.ts";
import type { VectorArea, VectorCurve } from "./types.ts";

type Flat<T, K extends keyof T> = Omit<T, K> & Record<K, number[]>;

interface Saved {
  readonly next: number;
  readonly removed: number[];
  /** id, x, y, z, level, natural level. */
  readonly nodes: (number | null)[][];
  readonly curves: (Flat<VectorCurve, "controls"> & { flow: number; natural: number | null; excess: number })[];
  readonly areas: (Flat<VectorArea, "outline"> & { z: number; shore: number; loweredBy?: number })[];
}

const points = (flat: number[]): Vec3[] => {
  if (!Array.isArray(flat) || flat.length % 3 !== 0 || !flat.every(Number.isFinite)) throw new Error("bad points");
  return Array.from({ length: flat.length / 3 }, (_, i) => [flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]]);
};
const finite = (...values: unknown[]): void => {
  if (!values.every(Number.isFinite)) throw new Error("bad number");
};

function save(edits: Edits): SectionData {
  const z = new Float64Array(edits.curves.reduce((sum, c) => sum + c.z.length, 0));
  let at = 0;
  for (const c of edits.curves) {
    z.set(c.z, at);
    at += c.z.length;
  }
  const json: Saved = {
    next: edits.next,
    removed: [...edits.removed],
    // NaN, a level not solved for, becomes null in JSON.
    nodes: edits.nodes.map((n) => [n.id, ...n.position, n.z, n.natural]),
    curves: edits.curves.map(({ curve, flow, natural, excess }) => ({ ...curve, controls: curve.controls.flat(), flow, natural, excess })),
    areas: edits.areas.map(({ area, z, shore, loweredBy }) => ({ ...area, outline: area.outline.flat(), z, shore, loweredBy })),
  };
  return { json: json as unknown as Json, binary: { z: new Uint8Array(z.buffer) } };
}

function read(vectors: Vectors, data: SectionData): Edits {
  const saved = data.json as unknown as Saved;
  const bytes = data.binary?.z;
  if (!bytes) throw new Error("missing profiles");
  const z = new Float64Array(bytes.slice().buffer);
  const network = vectors.scratch();
  const nodes = saved.nodes.map(([id, x, y, zz, level, natural]): NodeRecord => {
    finite(id, x, y, zz);
    const node = { id: id!, position: [x!, y!, zz!] as const, z: level ?? NaN, natural: natural ?? NaN };
    network.nodes.set(node.id, node);
    return node;
  });
  let at = 0;
  const curves = saved.curves.map(({ flow, natural, excess, controls, ...curve }): CurveRecord => {
    finite(curve.id, curve.width, curve.footprintWidth, flow, excess);
    if (!network.nodes.has(curve.from) || !network.nodes.has(curve.to)) throw new Error("curve without its nodes");
    const record = network.build({ ...curve, controls: points(controls) });
    const profile = z.subarray(at, (at += record.z.length));
    if (profile.length !== record.z.length) throw new Error("profile does not fit its curve");
    record.z.set(profile);
    return { ...record, flow, natural: natural ?? NaN, excess };
  });
  const areas = saved.areas.map(({ z: level, shore, loweredBy, outline, ...area }): AreaRecord => {
    finite(area.id, area.bankWidth, level, shore);
    return { ...buildArea({ ...area, outline: points(outline) }, level), shore, loweredBy };
  });
  finite(saved.next, ...saved.removed);
  return { next: saved.next, removed: saved.removed, nodes, curves, areas };
}

export function featureSection(vectors: Vectors): Section {
  return {
    key: "features",
    save: () => save(vectors.edits()),
    load: (data) => vectors.restore(data ? read(vectors, data) : { next: 0, removed: [], nodes: [], curves: [], areas: [] }),
    onChange: (listener) => vectors.onEdit(listener),
  };
}
