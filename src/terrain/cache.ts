/** LRU bookkeeping for tile slots. Slots used in the current frame are never reused. */
export class SlotCache {
  private readonly slots = new Map<number, number>();
  private readonly keys: Float64Array;
  private readonly lastUsed: Float64Array;
  private readonly pinned: Uint8Array;

  /** Slots touched or inserted in the latest frame seen. */
  used = 0;
  private usedFrame = -1;

  constructor(readonly capacity: number) {
    this.keys = new Float64Array(capacity).fill(-1);
    this.lastUsed = new Float64Array(capacity).fill(-1);
    this.pinned = new Uint8Array(capacity);
  }

  get size(): number {
    return this.slots.size;
  }

  get(key: number): number {
    return this.slots.get(key) ?? -1;
  }

  keyOf(slot: number): number {
    return this.keys[slot];
  }

  touch(slot: number, frame: number): void {
    if (frame !== this.usedFrame) {
      this.usedFrame = frame;
      this.used = 0;
    }
    if (this.lastUsed[slot] !== frame) this.used++;
    this.lastUsed[slot] = frame;
  }

  /** Returns -1 when every slot is pinned or in use this frame. */
  insert(key: number, frame: number, pin: boolean): number {
    let best = -1;
    let oldest = frame;
    for (let slot = 0; slot < this.capacity; slot++) {
      if (!this.pinned[slot] && this.lastUsed[slot] < oldest) {
        oldest = this.lastUsed[slot];
        best = slot;
        if (oldest < 0) break;
      }
    }
    if (best < 0) return -1;
    if (this.keys[best] >= 0) this.slots.delete(this.keys[best]);
    this.keys[best] = key;
    this.touch(best, frame);
    this.pinned[best] = pin ? 1 : 0;
    this.slots.set(key, best);
    return best;
  }
}
