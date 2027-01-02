/**
 * The debug HUD, shown and hidden by the backquote key: frame times, and what
 * the engine counts. It needs nothing of the engine, so a page without it has
 * the HUD too, with what it cannot know as n/a.
 */
import type { EngineStats, RiverCounts } from "../contracts.ts";
import { switchRow } from "../studio/controls.ts";
import { card, element, isTyping } from "./dom.ts";
import type { Profiler } from "./profiler.ts";
import { StageTable } from "./stage-table.ts";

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
  meshes: "Rivers drawn",
  calls: "River draw calls",
  built: "Built this second",
  ranks: "Re-ranks a minute",
  queries: "Basin queries a minute",
  overrun: "Build overrun max",
  flows: "Flow rebuilds a minute",
} as const;

/** The seconds whose events make the counts a minute. */
const MINUTE = 60;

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

/** The rivers' running totals once a second, for what happened in the last one and in the last minute. */
class RiverMeter {
  private counts: RiverCounts | null = null;
  private readonly history: { built: number; ranks: number; queries: number; flows: number; overrun: number }[] = [];
  private sampled = 0;

  reset(): void {
    this.counts = null;
  }

  /** True when a second has passed and `rates` has something new. */
  sample(counts: RiverCounts, now: number): boolean {
    if (counts !== this.counts) {
      this.counts = counts;
      this.history.length = 0;
      // What gathered while nothing looked.
      counts.overrun = 0;
    } else if (now - this.sampled < 1000) return false;
    this.sampled = now;
    const { built, ranks, queries, flows, overrun } = counts;
    counts.overrun = 0;
    this.history.push({ built, ranks, queries, flows, overrun });
    if (this.history.length > MINUTE + 1) this.history.shift();
    return true;
  }

  rates(): { built: number; ranks: number; queries: number; flows: number; overrun: number } {
    const { history } = this;
    const last = history[history.length - 1], first = history[0];
    return {
      built: last.built - (history[history.length - 2] ?? last).built,
      ranks: last.ranks - first.ranks,
      queries: last.queries - first.queries,
      flows: last.flows - first.flows,
      overrun: Math.max(...history.map((second) => second.overrun)),
    };
  }
}

export class DebugHud {
  /** Where switches for things to be looked at go. */
  readonly body: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly values = {} as Record<keyof typeof ROWS, HTMLElement>;
  private readonly stages: StageTable | null = null;
  private readonly rivers = new RiverMeter();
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
      // Above the table, which is taller than most windows.
      if (profiler.timestamps) {
        switchRow(stages, "Split passes", (on) => (profiler.splitting = on));
        element(stages, "p", "", "Gives each · stage a pass of its own, so that the GPU times it. Keeping the picture between passes costs time: the timings change.");
      }
      this.stages = new StageTable(stages, profiler);
      element(stages, "p", "", profiler.timestamps
        ? "avg and max: the last 10 s. GPU: each pass from the end of the one before it. A stage marked · draws in the pass of the stage above."
        : "This browser does not time the GPU.");
    }
    // Before a game's listeners, which may keep keys to themselves.
    window.addEventListener("keydown", (event) => {
      if (event.code !== "Backquote" || event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      panel.hidden = !panel.hidden;
      if (this.profiler) this.profiler.on = !panel.hidden;
      this.lastText = -Infinity;
      this.rivers.reset();
    }, true);
  }

  /** Call once a frame; the frame rate is measured from these calls. `stats` is null without the engine, `rivers` without rivers. */
  frame(cpuMs: number, stats: EngineStats | null, rivers: RiverCounts | null = null): void {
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
    this.showRivers(rivers, now);
    const { profiler } = this;
    if (!profiler) return;
    setText(v.trees, profiler.trees === null ? "n/a" : profiler.trees.toLocaleString("en-US"));
    this.stages!.update(now);
  }

  private showRivers(counts: RiverCounts | null, now: number): void {
    if (!counts) return;
    const v = this.values;
    setText(v.meshes, `${counts.drawn} of ${counts.loaded}`);
    setText(v.calls, String(counts.calls));
    if (!this.rivers.sample(counts, now)) return;
    const { built, ranks, queries, flows, overrun } = this.rivers.rates();
    setText(v.built, String(built));
    setText(v.ranks, String(ranks));
    setText(v.queries, String(queries));
    setText(v.overrun, milliseconds(overrun));
    setText(v.flows, String(flows));
  }
}
