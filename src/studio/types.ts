/** What the parts of the world editor share: panel tabs, canvas tools, undo and saving. */
import type { ViewState } from "../contracts.ts";

/** One tab of the panel. The panel may move to another window, so use `body.ownerDocument`, never `document`. */
export interface Tab {
  readonly id: string;
  readonly title: string;
  /** Builds the content once. */
  mount(body: HTMLElement): void;
  /** Called every frame while the tab shows; must cost nothing when nothing changed. */
  refresh?(view: ViewState): void;
}

/** Pointer position on the canvas in CSS pixels, with the modifier keys. */
export interface ToolPointer {
  readonly x: number;
  readonly y: number;
  readonly alt: boolean;
  readonly shift: boolean;
  /** `timeStamp` of the event, milliseconds. */
  readonly time: number;
}

/** Takes the left mouse button on the canvas while active. At most one tool is active. */
export interface CanvasTool {
  start(): void;
  /** Ends any gesture under way and drops hover and drafts. */
  stop(): void;
  /** Returns false if it takes nothing hold here: a drag then turns the view, and a click without one is `click`. */
  down(p: ToolPointer): boolean;
  /** A press that `down` did not take, released where it was made. */
  click?(p: ToolPointer): void;
  move(p: ToolPointer): void;
  up(p: ToolPointer): void;
  /** Ends the gesture and records what it did; no `up` follows. */
  cancel(): void;
  /** The world was replaced: forget ids and caches. Called on every tool, while stopped. */
  reset?(): void;
  /** The pointer left the canvas. */
  leave(): void;
  /** Returns true if it used the key. */
  key(event: KeyboardEvent): boolean;
  /** Once per frame while active, after the camera moved; the panel covers `covered` pixels at the right. */
  update(view: ViewState, covered: number): void;
  /** Once per frame while active, over the finished image; `depth` is the scene's. */
  draw(encoder: GPUCommandEncoder, output: GPUTextureView, depth: GPUTextureView, frameGroup: GPUBindGroup): void;
}

/** One undoable step, already applied when it is recorded. */
export interface Edit {
  undo(): void;
  redo(): void;
  /** Memory it holds, if large; the oldest steps are dropped past a total. */
  readonly bytes?: number;
}

export interface EditHistory {
  record(edit: Edit): void;
}

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export interface SectionData {
  readonly json: Json;
  /** Large arrays, stored as bytes. */
  readonly binary?: Readonly<Record<string, Uint8Array<ArrayBuffer>>>;
}

/** A part of a planet that saves itself. The world file holds one entry per section, under `key`. */
export interface Section {
  readonly key: string;
  save(): SectionData | Promise<SectionData>;
  /** Replaces the current state; null is the untouched planet. Throws on data it cannot read. */
  load(data: SectionData | null): void | Promise<void>;
  /** Calls the listener when there is something new to save. */
  onChange(listener: () => void): void;
}
