/** Geographic inputs for the current planet's camera-independent structure queries. */
import type { Vec3 } from "../contracts.ts";
import type { BorderCollider, BuildingCollider, CollisionQueries, Contact, Detail, Impact, TownArea } from "../collision/types.ts";
import type { Point } from "./index.ts";

export type { BorderCollider, BuildingBlock, BuildingCollider, BuildingRef, Contact, Detail, Impact, TownArea } from "../collision/types.ts";

export interface SphereQuery {
  readonly at: Point;
  readonly radius: number;
  readonly detail?: Detail;
}

export interface SphereSweep {
  readonly from: Point;
  readonly to: Point;
  readonly radius: number;
  readonly detail?: Detail;
}

export interface CollisionApi {
  /** Horizontal circle against drawn town outlines; height is ignored. */
  towns(at: Point, radius: number, out?: TownArea[]): TownArea[];
  /** Nearby conservative building bounds and wall blocks, including individually placed buildings. */
  buildings(at: Point, radius: number, out?: BuildingCollider[]): BuildingCollider[];
  /** Fences and hedges within `radius` along the ground, in short straight pieces; height is ignored. */
  borders(at: Point, radius: number, out?: BorderCollider[]): BorderCollider[];
  /** Surface contacts by default, or conservative bounds. Replaces `out` when supplied. */
  overlapSphere(query: SphereQuery, out?: Contact[]): Contact[];
  /** First impact over the whole movement, or null. Does not move the body. */
  sweepSphere(query: SphereSweep): Impact | null;
}

const empty = <T>(out: T[] = []): T[] => {
  out.length = 0;
  return out;
};

/** The reader follows body changes; it must not retain the previous planet's index. */
export function collisionApi(read: () => CollisionQueries | null, position: (at: Point) => Vec3): CollisionApi {
  return {
    towns: (at, radius, out) => read()?.towns(position(at), radius, out) ?? empty(out),
    buildings: (at, radius, out) => read()?.buildings(position(at), radius, out) ?? empty(out),
    borders: (at, radius, out) => read()?.borders(position(at), radius, out) ?? empty(out),
    overlapSphere: ({ at, radius, detail }, out) => read()?.overlapSphere({ at: position(at), radius, detail }, out) ?? empty(out),
    sweepSphere: ({ from, to, radius, detail }) => read()?.sweepSphere({ from: position(from), to: position(to), radius, detail }) ?? null,
  };
}
