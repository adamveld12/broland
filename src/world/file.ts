/**
 * The .planet file: gzip of a header (magic, version, length of the JSON), the
 * JSON and the binary parts it points into.
 */
import type { Json, SectionData } from "../studio/types.ts";
import type { CameraState } from "../nav/index.ts";

const MAGIC = 0x544e4c50; // "PLNT"
const VERSION = 2;
const FORMAT = "planet-world";
const HEADER = 12;

export interface PlanetDocument {
  readonly seed: number;
  readonly sections: ReadonlyMap<string, SectionData>;
}

/** A whole world. The list of planets has one entry for now. */
export interface WorldDocument {
  readonly name: string;
  readonly planets: readonly [PlanetDocument];
  readonly camera: CameraState;
}

interface StoredSection {
  readonly json: Json;
  /** Offset and length of each binary part. */
  readonly binary: Record<string, readonly [number, number]>;
}

export async function encode({ name, planets, camera }: WorldDocument): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const stored = planets.map(({ seed, sections }) => ({
    seed,
    sections: Object.fromEntries([...sections].map(([key, data]) => [key, {
      json: data.json,
      binary: Object.fromEntries(Object.entries(data.binary ?? {}).map(([part, bytes]) => {
        parts.push(bytes);
        length += bytes.length;
        return [part, [length - bytes.length, bytes.length]];
      })),
    }])),
  }));
  const json = new TextEncoder().encode(JSON.stringify({ format: FORMAT, version: VERSION, name, camera, planets: stored }));
  const header = new DataView(new ArrayBuffer(HEADER));
  header.setUint32(0, MAGIC, true);
  header.setUint32(4, VERSION, true);
  header.setUint32(8, json.length, true);
  const stream = new Blob([header, json, ...parts]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).blob();
}

/** Throws an Error with a message for the user on anything but a whole file of this version. */
export async function decode(file: Blob): Promise<WorldDocument> {
  const broken = "This world file is damaged or incomplete.";
  let bytes: ArrayBuffer;
  try {
    bytes = await new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  } catch {
    throw new Error("This is not a world file, or it is damaged or incomplete.");
  }
  const header = new DataView(bytes);
  if (bytes.byteLength < HEADER || header.getUint32(0, true) !== MAGIC) throw new Error("This is not a world file.");
  const version = header.getUint32(4, true);
  if (version !== VERSION) throw new Error(`This world file has format version ${version}; this build reads only version ${VERSION}.`);
  try {
    const start = HEADER + header.getUint32(8, true);
    if (start > bytes.byteLength) throw new Error();
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, HEADER, start - HEADER)));
    if (json.format !== FORMAT || json.version !== VERSION || typeof json.name !== "string" || json.planets.length !== 1) throw new Error();
    const [{ seed, sections }] = json.planets as [{ seed: number; sections: Record<string, StoredSection> }];
    if (!Number.isInteger(seed)) throw new Error();
    const read = Object.entries(sections).map(([key, section]): [string, SectionData] => {
      const binary = Object.entries(section.binary).map(([part, [offset, size]]) => {
        if (!(offset >= 0 && size >= 0 && start + offset + size <= bytes.byteLength)) throw new Error();
        return [part, new Uint8Array(bytes.slice(start + offset, start + offset + size))] as const;
      });
      return [key, { json: section.json, binary: Object.fromEntries(binary) }];
    });
    return { name: json.name, camera: json.camera, planets: [{ seed, sections: new Map(read) }] };
  } catch {
    throw new Error(broken);
  }
}
