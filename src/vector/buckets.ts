/** Shared 16-metre footprint and plot grid, in a local tangent plane. */
export const BUCKET = 16;
export const bucketKey = (i: number, j: number): number => (i + 32768) * 65536 + j + 32768;

/** Lists an item in every bucket touched by its axis-aligned rectangle. */
export function enter(buckets: Map<number, number[]>, at: number, x: number, y: number, rx: number, ry: number): void {
  for (let i = Math.floor((x - rx) / BUCKET); i <= Math.floor((x + rx) / BUCKET); i++) {
    for (let j = Math.floor((y - ry) / BUCKET); j <= Math.floor((y + ry) / BUCKET); j++) {
      const key = bucketKey(i, j), list = buckets.get(key);
      if (list) list.push(at);
      else buckets.set(key, [at]);
    }
  }
}
