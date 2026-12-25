/** The atlas's GPU side, apart from the painting so that neither thread carries the other's code. */
import type { Atlas } from "./atlas.ts";

export interface AtlasTexture {
  readonly texture: GPUTexture;
  readonly layers: number;
  /** Writes `count` tiles with their mips from layer `from` on, so that a caller can spread them over frames. */
  write(from: number, count: number): void;
}

export function createAtlas(device: GPUDevice, { levels, foliage }: Atlas): AtlasTexture {
  const layers = foliage.length;
  const size = Math.sqrt(levels[0].length / (layers * 4));
  const texture = device.createTexture({
    label: "plant atlas",
    size: [size, size, layers],
    format: "rgba8unorm-srgb",
    mipLevelCount: levels.length,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const write = (from: number, count: number): void => {
    const depth = Math.min(count, layers - from);
    levels.forEach((data, mipLevel) => {
      const side = size >> mipLevel;
      device.queue.writeTexture(
        { texture, mipLevel, origin: [0, 0, from] },
        data,
        { offset: from * side * side * 4, bytesPerRow: side * 4, rowsPerImage: side },
        [side, side, depth],
      );
    });
  };
  return { texture, layers, write };
}

export function uploadAtlas(device: GPUDevice, atlas: Atlas): GPUTexture {
  const { texture, layers, write } = createAtlas(device, atlas);
  write(0, layers);
  return texture;
}
