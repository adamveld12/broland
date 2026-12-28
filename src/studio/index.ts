/** Edit mode: the panel, the canvas tool of the tab showing, and the shared undo history. */
import type { ViewState } from "../contracts.ts";
import type { Navigator } from "../nav/index.ts";
import { button, isTyping, press } from "../shell/dom.ts";
import { History } from "./history.ts";
import { Panel } from "./panel.ts";
import type { CanvasTool, Tab, ToolPointer } from "./types.ts";

/** A press that moves no farther than this, in CSS pixels, is a click. */
const CLICK_PX = 3;

export interface StudioOptions {
  canvas: HTMLCanvasElement;
  ui: HTMLElement;
  /** Where the button for edit mode goes. */
  corner: HTMLElement;
  navigator: Navigator;
}

export class Studio {
  readonly history: History;
  /** The editor is open. */
  editing = false;
  /** The left button is down on the canvas. */
  private pressed = false;
  /** Where a press that turns the view began; `click` while it may still be the tool's click. */
  private turning: { x: number; y: number; click: boolean } | null = null;
  private spaceHeld = false;
  private replacing = false;
  private readonly canvas: HTMLCanvasElement;
  private readonly ui: HTMLElement;
  private readonly navigator: Navigator;
  private readonly panel: Panel;
  private readonly toggleButton: HTMLButtonElement;
  private readonly tools = new Map<Tab, CanvasTool>();
  /** The tool started, while editing. */
  private tool: CanvasTool | null = null;

  constructor({ canvas, ui, corner, navigator }: StudioOptions) {
    this.canvas = canvas;
    this.ui = ui;
    this.navigator = navigator;
    this.history = new History(() => this.panel.setHistory(this.history.canUndo, this.history.canRedo));
    this.panel = new Panel(ui, {
      undo: () => this.undo(),
      redo: () => this.redo(),
      tab: () => this.useTool(),
      close: () => {
        if (this.editing) this.toggle();
      },
      key: (event) => this.key(event),
    });
    this.panel.setHistory(false, false);
    this.toggleButton = button(corner, "Edit world (V)", () => this.toggle());
    press(this.toggleButton, false);
    this.listen();
  }

  /** Adds a tab; `tool` takes the canvas while the tab shows in edit mode. Tabs appear in the order added. */
  add(tab: Tab, tool?: CanvasTool): void {
    if (tool) this.tools.set(tab, tool);
    this.panel.add(tab);
  }

  /** Puts the tool away and takes the tabs of a world that is left. */
  clear(): void {
    this.panel.clear();
    this.useTool();
    this.tools.clear();
    this.history.clear();
  }

  /** Call once per frame, after the camera has moved. */
  update(view: ViewState): void {
    this.tool?.update(view, this.panel.covers);
    if (this.panel.visible) this.panel.refresh(view);
  }

  /** Draws the canvas tool over the finished image. */
  draw(encoder: GPUCommandEncoder, output: GPUTextureView, depth: GPUTextureView, frameGroup: GPUBindGroup): void {
    this.tool?.draw(encoder, output, depth, frameGroup);
  }

  /** Loads another planet with the canvas tool put away; once loaded, every step and id is forgotten. */
  async replace(load: () => Promise<void>): Promise<void> {
    this.replacing = true;
    this.useTool();
    try {
      await load();
      this.history.clear();
      for (const tool of this.tools.values()) tool.reset?.();
    } finally {
      this.replacing = false;
      this.useTool();
    }
  }

  private toggle(): void {
    this.stopTurning();
    this.editing = !this.editing;
    this.navigator.pointerLook = !this.editing;
    if (this.editing && document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.ui.classList.toggle("editing", this.editing);
    press(this.toggleButton, this.editing);
    this.panel.setOpen(this.editing);
    this.useTool();
  }

  private useTool(): void {
    const tab = this.panel.tab;
    const next = (this.editing && !this.replacing && tab && this.tools.get(tab)) || null;
    if (next === this.tool) return;
    this.tool?.stop();
    this.pressed = false;
    this.stopTurning();
    this.tool = next;
    next?.start();
  }

  private undo(): void {
    if (this.replacing) return;
    this.endGesture();
    this.history.undo();
  }

  private redo(): void {
    if (this.replacing) return;
    this.endGesture();
    this.history.redo();
  }

  private stopTurning(): void {
    this.turning = null;
    this.navigator.leftTurns = false;
  }

  /** A gesture under way becomes a step. */
  private endGesture(): void {
    this.pressed = false;
    this.tool?.cancel();
  }

  private listen(): void {
    const { canvas } = this;
    const at = (e: PointerEvent): ToolPointer => ({
      x: e.offsetX, y: e.offsetY, alt: e.altKey, shift: e.shiftKey, time: e.timeStamp,
    });
    const release = (e: PointerEvent): void => {
      // Another button may be released first, or last.
      if (!e.isPrimary || e.buttons & 1) return;
      if (this.turning) {
        if (this.turning.click) this.tool?.click?.(at(e));
        this.stopTurning();
      } else if (this.pressed) {
        this.pressed = false;
        this.tool?.up(at(e));
      }
    };
    canvas.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || !this.editing || e.button !== 0) return;
      (document.activeElement as HTMLElement | null)?.blur();
      canvas.setPointerCapture(e.pointerId);
      // With Space the press is not offered to the tool, so that a brush can turn the view too.
      if (!this.spaceHeld && this.tool?.down(at(e))) this.pressed = true;
      else {
        this.turning = { x: e.offsetX, y: e.offsetY, click: !this.spaceHeld };
        this.navigator.leftTurns = true;
        if (this.spaceHeld) this.navigator.releaseSpace();
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!e.isPrimary) return;
      const { turning } = this;
      if (turning && Math.hypot(e.offsetX - turning.x, e.offsetY - turning.y) > CLICK_PX) turning.click = false;
      this.tool?.move(at(e));
      release(e);
    });
    window.addEventListener("keydown", (e) => {
      if (e.code === "Space") this.spaceHeld = true;
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") this.spaceHeld = false;
    });
    window.addEventListener("blur", () => (this.spaceHeld = false));
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", (e) => {
      if (!e.isPrimary) return;
      this.stopTurning();
      this.endGesture();
    });
    canvas.addEventListener("pointerleave", (e) => {
      if (e.isPrimary) this.tool?.leave();
    });
    // The right button turns the view while editing.
    canvas.addEventListener("contextmenu", (e) => {
      if (this.editing) e.preventDefault();
    });
    // Ahead of the page's other shortcuts, so that a key the tool takes does nothing else.
    window.addEventListener("keydown", (e) => this.key(e), { capture: true });
  }

  private key(e: KeyboardEvent): void {
    // A dialog that a game has over the view gets its keys from the browser.
    if (this.ui.querySelector(':scope > [aria-modal="true"]:not([hidden])')) return;
    const target = e.target as HTMLElement;
    if (isTyping(target)) {
      if (e.code === "Enter" || e.code === "Escape") target.blur();
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      if (!this.panel.visible || (e.code !== "KeyZ" && e.code !== "KeyY")) return;
      e.preventDefault();
      if (e.code === "KeyY" || e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (e.repeat || e.altKey) return;
    if (e.code === "KeyV") this.toggle();
    // Enter on a focused button presses it.
    else if (!(e.code === "Enter" && target.tagName === "BUTTON") && this.tool?.key(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }
}
