/**
 * The vector features as a part of the world file: only what was changed by
 * hand. Features are stored resolved, with their height profiles, so that they
 * come back the same whatever has loaded around them.
 */
import type { Vec3 } from "../contracts.ts";
import { PAINT_COLOUR, PATTERNS, SURFACES, type RoadProfile } from "../roads/profile.ts";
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
  readonly curves: (Flat<VectorCurve, "controls"> & { flow: number; natural: number | null; excess: number; halved?: readonly number[] })[];
  readonly areas: (Flat<VectorArea, "outline"> & { z: number; shore: number; loweredBy?: number })[];
}

const points = (flat: number[]): Vec3[] => {
  if (!Array.isArray(flat) || flat.length % 3 !== 0 || !flat.every(Number.isFinite)) throw new Error("bad points");
  return Array.from({ length: flat.length / 3 }, (_, i) => [flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]]);
};
const finite = (...values: unknown[]): void => {
  if (!values.every(Number.isFinite)) throw new Error("bad number");
};

/** Throws on a profile that drawing could not take. */
const known = (p: RoadProfile): void => {
  const lines = [p.centre, p.lane, p.edge];
  finite(p.forward, p.backward, p.laneWidth, p.shoulder, p.median, ...lines.map((l) => l.width));
  const lanes = [p.forward, p.backward].every((n) => Number.isInteger(n) && n >= 0) && p.forward + p.backward >= 1;
  const sizes = p.laneWidth > 0 && p.shoulder >= 0 && p.median >= 0 && lines.every((l) => l.width > 0);
  const names = [p.surface, p.shoulderSurface].every((s) => SURFACES.includes(s))
    && lines.every((l) => PATTERNS.includes(l.pattern) && Object.hasOwn(PAINT_COLOUR, l.colour))
    && (p.drive === "right" || p.drive === "left")
    && (p.bridges === undefined || ["auto", "always", "never"].includes(p.bridges));
  if (!lanes || !sizes || !names) throw new Error("unknown road profile");
};

function save(edits: Edits): SectionData {
  // Heights of the profiles, then as many half footprints of road sides.
  const count = edits.curves.reduce((sum, c) => sum + c.z.length, 0);
  const z = new Float64Array(2 * count);
  const deck = new Uint8Array(count);
  let at = 0;
  for (const c of edits.curves) {
    z.set(c.z, at);
    if (c.banks) z.set(c.banks, count + at);
    if (c.deck) deck.set(c.deck, at);
    at += c.z.length;
  }
  const json: Saved = {
    next: edits.next,
    removed: [...edits.removed],
    // NaN, a level not solved for, becomes null in JSON.
    nodes: edits.nodes.map((n) => [n.id, ...n.position, n.z, n.natural]),
    curves: edits.curves.map(({ curve, flow, natural, excess, halved }) =>
      ({ ...curve, controls: curve.controls.flat(), flow, natural, excess, ...(halved?.length ? { halved } : undefined) })),
    areas: edits.areas.map(({ area, z, shore, loweredBy }) => ({ ...area, outline: area.outline.flat(), z, shore, loweredBy })),
  };
  return { json: json as unknown as Json, binary: { z: new Uint8Array(z.buffer), deck } };
}

function read(vectors: Vectors, data: SectionData): Edits {
  const saved = data.json as unknown as Saved;
  const bytes = data.binary?.z;
  if (!bytes) throw new Error("missing profiles");
  const z = new Float64Array(bytes.slice().buffer);
  // A world saved before bridges: its roads keep the ground they have, however they are solved again.
  const deck = data.binary?.deck;
  const network = vectors.scratch();
  const nodes = saved.nodes.map(([id, x, y, zz, level, natural]): NodeRecord => {
    finite(id, x, y, zz);
    const node = { id: id!, position: [x!, y!, zz!] as const, z: level ?? NaN, natural: natural ?? NaN };
    network.nodes.set(node.id, node);
    return node;
  });
  let at = 0;
  const count = z.length / 2;
  const curves = saved.curves.map(({ flow, natural, excess, halved, controls, ...curve }): CurveRecord => {
    finite(curve.id, curve.width, curve.footprintWidth, flow, excess);
    if (curve.kind === "road") known(curve.profile!);
    if (!network.nodes.has(curve.from) || !network.nodes.has(curve.to)) throw new Error("curve without its nodes");
    const profile = curve.kind === "road" && !deck ? { ...curve.profile!, bridges: "never" as const } : curve.profile;
    const record = network.build({ ...curve, ...(profile && { profile }), controls: points(controls) }, halved ?? []);
    const from = at;
    at += record.z.length;
    if (at > count) throw new Error("profile does not fit its curve");
    record.z.set(z.subarray(from, at));
    const on = deck?.slice(from, at);
    const loaded = { ...record, flow, natural: natural ?? NaN, excess, deck: on?.some((v) => v !== 0) ? on : undefined };
    if (curve.kind !== "road") return loaded;
    network.put(loaded);
    network.widen(curve.id, z.slice(count + from, count + at));
    return network.curves.get(curve.id)!;
  });
  const areas = saved.areas.map(({ z: level, shore, loweredBy, outline, ...area }): AreaRecord => {
    finite(area.id, area.bankWidth, level, shore);
    return { ...buildArea(vectors.body.radius, { ...area, outline: points(outline) }, level), shore, loweredBy };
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
