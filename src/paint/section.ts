/**
 * The painted data in the world file: the tiles' addresses, then their own
 * arrays end to end. Sums are rebuilt on load.
 */
import { PLANET } from "../contracts.ts";
import type { Section, SectionData } from "../studio/types.ts";
import { CHANNELS } from "./channels.ts";
import type { ChangedRegion } from "../vector/types.ts";
import { makePlane, QUADS, type PaintStore, type Plane } from "./store.ts";

/** face, level, x, y, then a bit per channel present. */
type Entry = readonly [number, number, number, number, number];

const EVERYWHERE: ChangedRegion = { centre: [1, 0, 0], radius: 2 * Math.PI * PLANET.radius, reshapes: true };

export function paintSection(store: PaintStore): Section {
  return {
    key: "paint",
    async save(): Promise<SectionData> {
      // A large stamp may still be on its way into finer tiles; finishing it at once would stall frames.
      while (store.busy) {
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 16);
        await promise;
      }
      const tiles: Entry[] = [];
      const arrays: Plane[] = [];
      for (const tile of store.all) {
        let mask = 0;
        tile.own.forEach((data, c) => {
          if (!data) return;
          mask |= 1 << c;
          arrays.push(data);
        });
        if (mask) tiles.push([tile.face, tile.level, tile.x, tile.y, mask]);
      }
      const bytes = new Uint8Array(arrays.reduce((sum, data) => sum + data.byteLength, 0));
      let at = 0;
      for (const data of arrays) {
        bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at);
        at += data.byteLength;
      }
      return { json: { tiles }, binary: { samples: bytes } };
    },
    load(data: SectionData | null): void {
      const json = data?.json as { readonly tiles?: readonly Entry[] } | undefined;
      const tiles = data ? json?.tiles : [];
      const bytes = data?.binary?.samples ?? new Uint8Array(0);
      const channelsOf = (mask: number) => Array.from({ length: CHANNELS }, (_, c) => c).filter((c) => mask & (1 << c));
      const size = (mask: number) => channelsOf(mask).reduce((sum, c) => sum + makePlane(c).byteLength, 0);
      if (!tiles || tiles.reduce((sum, t) => sum + size(t[4]), 0) !== bytes.byteLength) {
        throw new Error("The painted data cannot be read.");
      }
      store.clear();
      let at = 0;
      for (const [face, level, x, y, mask] of tiles) {
        const tile = store.claim(face, level, x, y);
        for (const c of channelsOf(mask)) {
          const plane = makePlane(c);
          new Uint8Array(plane.buffer).set(bytes.subarray(at, at + plane.byteLength));
          store.write(tile, c, plane);
          at += plane.byteLength;
        }
        const i = x * QUADS, j = y * QUADS;
        store.note(face, level, i, j, i + QUADS, j + QUADS);
      }
      store.settle([EVERYWHERE], true);
      store.flush();
    },
    onChange(listener: () => void): void {
      store.onChange(listener);
    },
  };
}
