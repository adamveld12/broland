/** STAND-IN until airless-producer.ts lands: level ground below the mean radius, for AirlessProducer and AirlessField. */
import { FACE_AXIS, FACE_U, FACE_V, TILE_FINE_TEXELS, TILE_QUADS, TILE_SPLIT, TILE_TEXELS, type TileId, type TileProducer, type TileTextures, type Vec3 } from "../contracts.ts";
import type { GroundEdges } from "../vector/snapshot.ts";
import type { GroundField } from "./terrain.ts";

const HEIGHT = -1500;

export class FlatField implements GroundField {
  readonly pond = 0;
  readonly sand = 0;
  readonly wash = 0;
  readonly paint = undefined;
  constructor(readonly body: GroundField["body"]) {}
  heightAt(_dir: Vec3): number {
    return HEIGHT;
  }
  baseHeightAt(): number {
    return HEIGHT;
  }
  waterAt(): number {
    return -Infinity;
  }
  deckAt(): number {
    return -Infinity;
  }
  pondAt(): number {
    return 0;
  }
  edges(): GroundEdges {
    return { water: Infinity, road: Infinity, deck: Infinity };
  }
}

export class FlatProducer implements TileProducer {
  private readonly heights = new Float32Array(TILE_TEXELS ** 2 * 2).fill(HEIGHT);
  private readonly albedo = new Uint8Array(TILE_FINE_TEXELS ** 2 * 4);
  private readonly cover = new Uint8Array(TILE_FINE_TEXELS ** 2 * 4);
  private readonly normals = new Int8Array(TILE_FINE_TEXELS ** 2 * 4);

  constructor(private readonly device: GPUDevice) {
    for (let i = 0; i < this.albedo.length; i += 4) {
      this.albedo.set([32, 31, 29, 235], i);
      // Neither sand nor gravel, neither cracks nor moss.
      this.cover.set([0, 0, 128, 128], i);
    }
  }

  produce(_encoder: GPUCommandEncoder, { face, level, x, y }: TileId, slot: number, out: TileTextures): void {
    const axis = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
    const side = 2 / 2 ** level, step = side / (TILE_QUADS * TILE_SPLIT);
    for (let j = 0, at = 0; j < TILE_FINE_TEXELS; j++) {
      const v = -1 + y * side + (j - 2) * step;
      for (let i = 0; i < TILE_FINE_TEXELS; i++, at += 4) {
        const u = -1 + x * side + (i - 2) * step;
        const k = 127 / Math.hypot(1, u, v);
        for (let c = 0; c < 3; c++) this.normals[at + c] = Math.round((axis[c] + u * fu[c] + v * fv[c]) * k);
      }
    }
    const write = (texture: GPUTexture, data: ArrayBufferView<ArrayBuffer>, texels: number, bytes: number): void =>
      this.device.queue.writeTexture({ texture, origin: [0, 0, slot] }, data, { bytesPerRow: texels * bytes }, [texels, texels]);
    write(out.height, this.heights, TILE_TEXELS, 8);
    write(out.albedo, this.albedo, TILE_FINE_TEXELS, 4);
    write(out.normal, this.normals, TILE_FINE_TEXELS, 4);
    write(out.cover, this.cover, TILE_FINE_TEXELS, 4);
  }
}
