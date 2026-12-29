/** CPU collision coordinates are planet-centred metres; radii are metres. */
import type { Vec3 } from "../contracts.ts";
import type { BuildingKind } from "../towns/types.ts";
import type { Box, LocalContact } from "./geometry.ts";

export type Detail = "bounds" | "surface";

export interface BuildingRef {
  /** Standing id and lot index, stable until that lot is replaced. */
  readonly id: string;
  readonly town: number | null;
  /** Changes on replacement or terrain invalidation; old results remain unchanged. */
  readonly revision: number;
}

/** An upright box: the walls of a house, or of its wing, without roof, tower or upper floors that jut out. */
export interface BuildingBlock {
  /** Middle of its foot, planet-centred, at the bottom of the plinth. */
  readonly foot: Vec3;
  /** Level unit vectors along its width and its depth. */
  readonly right: Vec3;
  readonly front: Vec3;
  readonly halfWidth: number;
  readonly halfDepth: number;
  /** From the foot to the eaves. */
  readonly height: number;
}

/** A straight piece of a fence or hedge, at most about 3.8 m long. */
export interface BorderCollider {
  readonly kind: "fence" | "hedge";
  /** Its ends on the ground, planet-centred, in the middle of its thickness. */
  readonly a: Vec3;
  readonly b: Vec3;
  readonly height: number;
  readonly thickness: number;
}

export interface BuildingCollider {
  readonly building: BuildingRef;
  readonly kind: BuildingKind;
  /** Double-precision origin of the compound axis-aligned bounds below. */
  readonly origin: Vec3;
  /** Metre offsets in planet surface axes, conservative for the rendered solids. */
  readonly bounds: readonly Box[];
  /** Its walls as they stand, turned with the building. */
  readonly blocks: readonly BuildingBlock[];
}

export interface TownArea {
  readonly id: number;
  readonly kind: string;
}

export interface Contact extends LocalContact {
  readonly building: BuildingRef;
}

export interface Impact extends Contact {
  readonly fraction: number;
  readonly startedInside: boolean;
}

export interface SphereRequest {
  readonly at: Vec3;
  readonly radius: number;
  /** Defaults to surface. Bounds are conservative, not a precise surface. */
  readonly detail?: Detail;
}

export interface SweepRequest {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly radius: number;
  readonly detail?: Detail;
}

export interface CollisionQueries {
  /** Committed cubic outlines flattened within 0.05 m on their town plane; ignores altitude. */
  towns(at: Vec3, radius: number, out?: TownArea[]): TownArea[];
  /** Three-dimensional sphere against conservative compound building bounds. */
  buildings(at: Vec3, radius: number, out?: BuildingCollider[]): BuildingCollider[];
  /** Fences and hedges within `radius` along the ground; height is ignored. */
  borders(at: Vec3, radius: number, out?: BorderCollider[]): BorderCollider[];
  /** Clears the supplied output; returned contacts and vectors are not changed by later queries. */
  overlapSphere(request: SphereRequest, out?: Contact[]): Contact[];
  /** Earliest hit over the complete segment, including initial penetration. */
  sweepSphere(request: SweepRequest): Impact | null;
}
