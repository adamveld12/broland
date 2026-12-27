/**
 * The autosaved world in IndexedDB: the world file and, apart from it so that
 * moving does not rewrite it, the camera. Each write is one transaction, so a
 * failed one leaves the last good save. The world's revision tells a page
 * whether another page of this site has saved it since.
 */
import type { CameraState } from "../nav/index.ts";
import { TESTING } from "../testing.ts";

const DATABASE = "planet-world";
const STORE = "world";
const WORLD = "world";
const CAMERA = "camera";
/** Milliseconds a browser may take to answer; a stuck one never does. */
const PATIENCE = 5_000;

export interface SavedWorld {
  readonly revision: number;
  /** Milliseconds since the epoch. */
  readonly at: number;
  readonly file: Blob;
}

/** Newer than the camera in the file, if it belongs to the same revision. */
export interface SavedCamera {
  readonly revision: number;
  readonly camera: CameraState;
}

let database: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  return (database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

interface Saved {
  readonly world?: SavedWorld;
  readonly camera?: SavedCamera;
}

/** What a test page saves, which ends with it. */
let kept: Saved = {};

/** The page waits for this before it shows anything, so it fails rather than hang. */
export function readSaved(): Promise<Saved> {
  if (TESTING) return Promise.resolve(kept);
  return Promise.race([
    read(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The browser's storage does not answer.")), PATIENCE)),
  ]);
}

async function read(): Promise<Saved> {
  const transaction = (await open()).transaction(STORE, "readonly");
  const world = transaction.objectStore(STORE).get(WORLD), camera = transaction.objectStore(STORE).get(CAMERA);
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve({ world: world.result, camera: camera.result });
    transaction.onabort = () => reject(transaction.error);
  });
}

/**
 * Writes the camera and, if given, a world that takes the next revision; only
 * while the stored revision is still `revision`. Returns whether it wrote.
 */
export async function writeSaved(revision: number, camera: CameraState, world?: Omit<SavedWorld, "revision">): Promise<boolean> {
  if (TESTING) {
    const next = world ? revision + 1 : revision;
    kept = { world: world ? { ...world, revision: next } : kept.world, camera: { revision: next, camera } };
    return true;
  }
  const transaction = (await open()).transaction(STORE, "readwrite");
  const objects = transaction.objectStore(STORE);
  return new Promise((resolve, reject) => {
    let written = false;
    transaction.oncomplete = () => resolve(written);
    transaction.onabort = () => reject(transaction.error);
    const get = objects.get(WORLD);
    get.onsuccess = () => {
      if (((get.result as SavedWorld | undefined)?.revision ?? 0) !== revision) return;
      if (world) objects.put({ ...world, revision: revision + 1 }, WORLD);
      objects.put({ revision: world ? revision + 1 : revision, camera }, CAMERA);
      written = true;
    };
  });
}
