/**
 * The debug HUD, shown and hidden by the backquote key: frame times, and what
 * the engine counts. It needs nothing of the engine, so a page without it has
 * the HUD too, with what it cannot know as n/a.
 */
import type { EngineStats } from "../contracts.ts";
import { card, element, isTyping, table } from "./dom.ts";
import type { Profiler } from "./profiler.ts";

/** Each refresh is a layout of the table, which the next frame waits for. */
const TEXT_INTERVAL_MS = 250;
const FRAME_SAMPLES = 300;

const ROWS = {
  fps: "FPS",
  low: "1% low",
  frame: "Frame",
  cpu: "CPU",
  gpu: "GPU",
  scale: "Render scale",
  memory: "GPU memory",
  heap: "Heap memory",
  cached: "Tiles cached",
  pending: "Tiles pending",
  drawn: "Tiles drawn",
  levels: "By level",
  trees: "Trees drawn",
} as const;

declare global {
  interface Performance {
    /** Chrome has it, Safari does not. */
    readonly memory?: { readonly usedJSHeapSize: number };
  }
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

const mebibytes = (bytes: number): string => `${(bytes / 2 ** 20).toFixed(0)} MiB`;
const milliseconds = (ms: number): string => `${ms.toFixed(1)} ms`;

export class DebugHud {
  /** Where switches for things to be looked at go. */
  readonly body: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly values = {} as Record<keyof typeof ROWS, HTMLElement>;
  private readonly stages: ReturnType<typeof table> | null = null;
  private readonly frameMs = new Float32Array(FRAME_SAMPLES);
  private readonly sorted = new Float32Array(FRAME_SAMPLES);
  private frameCount = 0;
  private lastFrame = 0;
  private lastText = -Infinity;

  constructor(root: HTMLElement, private readonly profiler: Profiler | null) {
    const { root: panel, body } = card(root, profiler ? "debug wide" : "debug", "Debug (`)");
    this.panel = panel;
    panel.hidden = true;
    this.body = element(body, "div");
    const list = element(this.body, "dl");
    for (const key in ROWS) {
      const wide = key === "levels" ? "wide" : "";
      element(list, "dt", `h-label ${wide}`, ROWS[key as keyof typeof ROWS]);
      this.values[key as keyof typeof ROWS] = element(list, "dd", wide, "n/a");
    }
    if (profiler) {
      const stages = element(body, "div");
      this.stages = table(stages, "Time per stage, ms", [{ name: "Stage, ms" }, { name: "CPU", num: true }, { name: "GPU", num: true }]);
      element(stages, "p", "", profiler.timestamps
        ? "GPU: each pass from the end of the one before it. A stage with no passes draws in the pass of the stage above."
        : "This browser does not time the GPU.");
    }
    // Before a game's listeners, which may keep keys to themselves.
    window.addEventListener("keydown", (event) => {
      if (event.code !== "Backquote" || event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      panel.hidden = !panel.hidden;
      if (this.profiler) this.profiler.on = !panel.hidden;
      this.lastText = -Infinity;
    }, true);
  }

  /** Call once a frame; the frame rate is measured from these calls. `stats` is null without the engine. */
  frame(cpuMs: number, stats: EngineStats | null): void {
    const now = performance.now();
    const interval = now - this.lastFrame;
    // Longer gaps are a hidden tab, not a slow frame.
    if (this.lastFrame > 0 && interval < 1000) this.frameMs[this.frameCount++ % FRAME_SAMPLES] = interval;
    this.lastFrame = now;
    if (this.panel.hidden || now - this.lastText < TEXT_INTERVAL_MS) return;
    this.lastText = now;

    const v = this.values;
    const count = Math.min(this.frameCount, FRAME_SAMPLES);
    if (count > 0) {
      // Unfilled slots are zero and sort to the front.
      this.sorted.set(this.frameMs);
      this.sorted.sort();
      let total = 0;
      for (let i = FRAME_SAMPLES - count; i < FRAME_SAMPLES; i++) total += this.sorted[i];
      const worst = Math.ceil(count / 100);
      let slow = 0;
      for (let i = FRAME_SAMPLES - worst; i < FRAME_SAMPLES; i++) slow += this.sorted[i];
      setText(v.fps, ((1000 * count) / total).toFixed(0));
      setText(v.low, ((1000 * worst) / slow).toFixed(0));
      setText(v.frame, milliseconds(total / count));
    }
    setText(v.cpu, milliseconds(cpuMs));
    if (performance.memory) setText(v.heap, mebibytes(performance.memory.usedJSHeapSize));
    if (!stats) return;
    setText(v.gpu, stats.gpuMs === null ? "n/a" : milliseconds(stats.gpuMs));
    setText(v.scale, `${Math.round(stats.renderScale * 100)}%`);
    setText(v.memory, mebibytes(stats.gpuBytes));
    setText(v.cached, `${stats.tilesCached} of ${stats.tileSlots}`);
    setText(v.pending, String(stats.tilesPending));
    setText(v.drawn, String(stats.tilesDrawn));
    let levels = "";
    for (let level = 0; level < stats.tilesByLevel.length; level++) {
      if (stats.tilesByLevel[level] > 0) levels += `${levels && " · "}L${level}\u00a0${stats.tilesByLevel[level]}`;
    }
    setText(v.levels, levels || "none");
    this.showStages();
  }

  private showStages(): void {
    const { profiler, stages } = this;
    if (!profiler || !stages) return;
    setText(this.values.trees, profiler.trees === null ? "n/a" : profiler.trees.toLocaleString("en-US"));
    const { names, cpu, gpu, passes, timestamps } = profiler;
    const rows: string[][] = [];
    for (let i = 0; i < names.length; i++) {
      // A stage of another world, or of a setting now off, has no row.
      if (cpu[i] < 0.001 && gpu[i] < 0.001 && passes[i] === 0) continue;
      rows.push([names[i], cpu[i].toFixed(2), !timestamps ? "n/a" : passes[i] > 0 || gpu[i] >= 0.005 ? gpu[i].toFixed(2) : "–"]);
    }
    stages(rows);
  }
}
