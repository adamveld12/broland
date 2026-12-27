/** Deterministic search for a gentle, sunlit spot on land. */
import type { Body } from "../bodies/body.ts";
import { levelHeight, upAt } from "../bodies/shape.ts";
import type { HeightField, Vec3 } from "../contracts";
import { addScaled, cross, dot, normalize, set, type MVec3 } from "./math";

const CANDIDATES = 40_000;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const SLOPE_STEP = 10;

/** Of the ground against level at `dir`, where it is `height` above that. */
function slope(body: Body, field: HeightField, dir: Vec3, height: number): number {
  const east = normalize(cross(Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], dir));
  const north = cross(dir, east);
  let worst = 0;
  for (const axis of [east, north]) {
    for (const sign of [-1, 1]) {
      const near = normalize(addScaled(dir, axis, (sign * SLOPE_STEP) / body.radius));
      worst = Math.max(worst, Math.abs(field.heightAt(near) - levelHeight(body, near) - height) / SLOPE_STEP);
    }
  }
  return worst;
}

/** Whether a place on land is somewhere the player should start. */
export type SpawnFilter = (dir: Vec3, height: number) => boolean;

/** Unit direction in surface axes; `sun` is the unit direction to the sun, `sea` the height of still water. */
export function findSpawn(body: Body, field: HeightField, sun: Vec3, sea: number, suitable: SpawnFilter): MVec3 {
  const dir: MVec3 = [0, 0, 0];
  const up: MVec3 = [0, 0, 0];
  const land: MVec3 = [...sun] as MVec3;
  let haveLand = false;
  for (let i = 0; i < CANDIDATES; i++) {
    // Low-discrepancy latitudes, so a match early in the search can be anywhere.
    const y = 2 * ((i * 0.6180339887498949) % 1) - 1;
    const r = Math.sqrt(1 - y * y);
    set(r * Math.cos(i * GOLDEN_ANGLE), y, r * Math.sin(i * GOLDEN_ANGLE), dir);
    const elevation = dot(upAt(body, dir, up), sun);
    if (elevation < 0.35 || elevation > 0.85) continue;
    const height = field.heightAt(dir) - levelHeight(body, dir);
    if (height <= sea) continue;
    if (!haveLand) {
      set(dir[0], dir[1], dir[2], land);
      haveLand = true;
    }
    if (height >= sea + 20 && height <= 1500 && suitable(dir, height) && slope(body, field, dir, height) < 0.15) return dir;
  }
  return land;
}
