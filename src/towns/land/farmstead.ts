/** A farm: a house with a barn and maybe a shed, the ground of its yard, and the lot that each building is. */
import type { BuildingKind, Looks, Lot } from "../types.ts";
import { box, edges, mix, unit, type Box } from "./geometry.ts";

/** Room round a farm's buildings. */
const FARM_GAP = 8;

export interface Size {
  readonly kind: BuildingKind;
  readonly width: number;
  readonly depth: number;
  /** Least room to other buildings. */
  readonly gap: number;
}

/** Buildings that stand or fall together: one, or a farm. */
export type Group = { readonly box: Box; readonly lot: Lot }[];

export function lotOf({ storeysFrom: from, storeysTo: to }: Looks, b: Box, kind: BuildingKind, hash: number): Group[number] {
  const storeys = kind === "house" ? from + Math.floor(unit(hash, 21) * (to - from + 1)) : kind === "large" ? to : 1;
  return { box: b, lot: { x: b.x, y: b.y, yaw: b.yaw, width: b.width, depth: b.depth, storeys, kind, seed: mix(hash, 9) } };
}

/** A farmhouse, a barn beside it across the yard, and maybe a shed behind; `front` places the house. */
export function farmstead(hash: number, looks: Looks, front: (size: Size) => Box, fits: (b: Box) => boolean): Group | null {
  const house: Size = { kind: "house", width: 7 + 4 * unit(hash, 23), depth: 8 + 6 * unit(hash, 24), gap: FARM_GAP };
  const long = 16 + 10 * unit(hash, 25), broad = 10 + 4 * unit(hash, 26);
  const wide = 3 + 2 * unit(hash, 27), deep = 4 + 2 * unit(hash, 28);
  const home = front(house);
  if (!fits(home)) return null;
  const { x, y, yaw, fx, fy } = home;
  for (const side of [1, -1]) {
    const out = home.width / 2 + 8 + broad / 2, back = Math.max(0, long / 2 - home.depth / 2);
    const barn = box(x - fy * out * side - fx * back, y + fx * out * side - fy * back, yaw - (side * Math.PI) / 2, long, broad, FARM_GAP);
    if (!fits(barn)) continue;
    const group = [lotOf(looks, home, "house", hash), lotOf(looks, barn, "barn", mix(hash, 1))];
    const behind = home.depth / 2 + 8 + deep / 2;
    const shed = box(x - fx * behind, y - fy * behind, yaw, wide, deep, FARM_GAP);
    if (unit(hash, 29) < 0.6 && fits(shed)) group.push(lotOf(looks, shed, "shed", mix(hash, 2)));
    return group;
  }
  return null;
}

/**
 * The yard of a farm, as sides in its house's axes: round all its buildings,
 * and as wished, out to about 35 by 45 m.
 */
export function farmYard(home: Box, members: readonly Box[]): { around: number[]; wish: number[] } {
  const hu = home.width / 2, hv = home.depth / 2;
  const around = [-hu, hu, -hv, hv];
  for (const b of members) {
    for (const side of edges(b)) {
      const dx = side.x - home.x, dy = side.y - home.y;
      const u = dy * home.fx - dx * home.fy, v = dx * home.fx + dy * home.fy;
      around[0] = Math.min(around[0]!, u);
      around[1] = Math.max(around[1]!, u);
      around[2] = Math.min(around[2]!, v);
      around[3] = Math.max(around[3]!, v);
    }
  }
  const middle = (around[0]! + around[1]!) / 2, half = Math.max(35, around[1]! - around[0]! + 6) / 2;
  const front = hv + 9;
  return { around, wish: [middle - half, middle + half, Math.min(front - 45, around[2]! - 3), front] };
}
