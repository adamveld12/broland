/**
 * Uploading little: in Tern's WebKit every byte written to a queue while the
 * GPU is busy stays allocated for good.
 */

/** Unchanged words this few between two changed ones are sent along, to spare a write. */
const GAP = 16;

/** A buffer only ever written through this, with a CPU copy of its content. */
export class Mirror {
  private readonly held: Uint32Array;

  constructor(private readonly device: GPUDevice, readonly buffer: GPUBuffer) {
    this.held = new Uint32Array(buffer.size / 4);
  }

  /** Uploads what differs from the buffer among the first `words` of `data`, which belong at word `at`. */
  write(data: Uint32Array<ArrayBuffer>, words = data.length, at = 0): void {
    const held = this.held;
    let from = -1, to = 0;
    for (let i = 0; i < words; i++) {
      if (held[at + i] === data[i]) continue;
      held[at + i] = data[i];
      if (from < 0) from = i;
      else if (i - to > GAP) {
        this.device.queue.writeBuffer(this.buffer, (at + from) * 4, data, from, to - from);
        from = i;
      }
      to = i + 1;
    }
    if (from >= 0) this.device.queue.writeBuffer(this.buffer, (at + from) * 4, data, from, to - from);
  }
}

/**
 * Writes a position in metres as whole metres at `at` and the rest at `at + 4`,
 * over the same memory. A shader subtracts two such positions exactly, so what
 * is stored for a place need not change when the camera moves.
 */
export function splitPosition(whole: Int32Array, rest: Float32Array, at: number, x: number, y: number, z: number): void {
  whole[at] = Math.floor(x);
  whole[at + 1] = Math.floor(y);
  whole[at + 2] = Math.floor(z);
  rest[at + 4] = x - whole[at];
  rest[at + 5] = y - whole[at + 1];
  rest[at + 6] = z - whole[at + 2];
}
