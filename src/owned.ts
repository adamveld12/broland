/** The GPU memory of one world, counted and freed as a whole. */

/** Bytes a texel of the formats in use. */
function texelBytes(format: GPUTextureFormat): number {
  if (format === "depth32float") return 4;
  const [, channels, bits] = /^(rgba|bgra|rg|r)(8|16|32)/.exec(format)!;
  return (channels.length * Number(bits)) / 8;
}

function textureBytes({ width, height, depthOrArrayLayers, dimension, mipLevelCount, sampleCount, format }: GPUTexture): number {
  let texels = 0;
  for (let mip = 0; mip < mipLevelCount; mip++) {
    const depth = dimension === "3d" ? Math.max(1, depthOrArrayLayers >> mip) : depthOrArrayLayers;
    texels += Math.max(1, width >> mip) * Math.max(1, height >> mip) * depth;
  }
  return texels * sampleCount * texelBytes(format);
}

export class Owned {
  /** The same device, which notes every buffer and texture made through it. */
  readonly device: GPUDevice;
  bytes = 0;
  private readonly live = new Set<GPUBuffer | GPUTexture>();

  constructor(device: GPUDevice) {
    const methods = new Map<PropertyKey, unknown>([
      ["createBuffer", (descriptor: GPUBufferDescriptor) => {
        const buffer = device.createBuffer(descriptor);
        return this.keep(buffer, buffer.size);
      }],
      ["createTexture", (descriptor: GPUTextureDescriptor) => {
        const texture = device.createTexture(descriptor);
        return this.keep(texture, textureBytes(texture));
      }],
    ]);
    this.device = new Proxy(device, {
      get(target, key) {
        const known = methods.get(key);
        if (known) return known;
        // The browser's own getters and methods work on the device alone, not on what stands before it.
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        const bound: unknown = value.bind(target);
        methods.set(key, bound);
        return bound;
      },
    });
  }

  /** Frees everything that is left. Work already submitted still finishes. */
  destroy(): void {
    for (const resource of this.live) resource.destroy();
  }

  private keep<T extends GPUBuffer | GPUTexture>(resource: T, bytes: number): T {
    const free: () => undefined = resource.destroy.bind(resource);
    this.live.add(resource);
    this.bytes += bytes;
    resource.destroy = () => {
      if (this.live.delete(resource)) this.bytes -= bytes;
      return free();
    };
    return resource;
  }
}
