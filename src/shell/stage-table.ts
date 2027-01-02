/** The debug HUD's table of time per stage: rows in frame order, or sorted by a column. */
import { element } from "./dom.ts";
import type { Profiler } from "./profiler.ts";

const SORT_INTERVAL_MS = 1000;
/** The value each number column sorts by: those of the last ten seconds, also for the current one. */
const COLUMNS = [
  ["CPU", "cpuMean"], ["avg", "cpuMean"], ["max", "cpuMax"],
  ["GPU", "gpuMean"], ["avg", "gpuMean"], ["max", "gpuMax"],
] as const;

export class StageTable {
  private readonly body: HTMLElement;
  private readonly heads: HTMLElement[];
  private readonly rows: HTMLElement[] = [];
  private readonly cells: HTMLElement[][] = [];
  /** The stages as shown, top first. */
  private order: number[] = [];
  /** The column sorted by, 0 for frame order. */
  private by = 0;
  private sortedAt = -Infinity;

  constructor(parent: HTMLElement, private readonly profiler: Profiler) {
    const root = element(parent, "table", "h-table stages");
    root.setAttribute("aria-label", "Time per stage, ms");
    const head = element(element(root, "thead"), "tr");
    this.heads = ["Stage, ms", ...COLUMNS.map(([name]) => name)].map((name, i) => {
      const th = element(head, "th", i ? "num" : "", name);
      th.scope = "col";
      th.tabIndex = 0;
      th.title = i ? "Sort by the last 10 s, largest first" : "Back to frame order";
      // A clicked header must not keep focus: see `button`.
      th.addEventListener("mousedown", (event) => event.preventDefault());
      th.addEventListener("click", () => this.sortBy(i));
      th.addEventListener("keydown", (event) => {
        if (event.code !== "Enter") return;
        event.preventDefault();
        this.sortBy(i);
      });
      return th;
    });
    this.body = element(root, "tbody");
  }

  update(now: number): void {
    const { profiler } = this;
    const { names, cpu, gpu, seen, timed, cpuMean, cpuMax, gpuMean, gpuMax, timestamps } = profiler;
    profiler.summarize();
    let added = false;
    for (let i = this.rows.length; i < names.length; i++) {
      const row = element(this.body, "tr");
      element(row, "th", "", names[i]).scope = "row";
      this.rows.push(row);
      this.cells.push(COLUMNS.map(() => element(row, "td", "num")));
      this.order.push(i);
      added = true;
    }
    for (let i = 0; i < names.length; i++) {
      const cells = this.cells[i];
      const ran = seen[i] === 1, drew = ran && timed[i] > 0;
      const none = !timestamps || !ran ? "n/a" : "–";
      const texts = [
        ran ? cpu[i].toFixed(2) : "n/a", ran ? cpuMean[i].toFixed(2) : "n/a", ran ? cpuMax[i].toFixed(2) : "n/a",
        drew ? gpu[i].toFixed(2) : none, drew ? gpuMean[i].toFixed(2) : none, drew ? gpuMax[i].toFixed(2) : none,
      ];
      for (let c = 0; c < texts.length; c++) if (cells[c].textContent !== texts[c]) cells[c].textContent = texts[c];
    }
    if (added || (this.by > 0 && now - this.sortedAt >= SORT_INTERVAL_MS)) this.sort(now);
  }

  private sortBy(column: number): void {
    this.heads.forEach((th, i) => {
      const sorted = i === column && i > 0;
      if (i) th.textContent = sorted ? `▾ ${COLUMNS[i - 1][0]}` : COLUMNS[i - 1][0];
      if (sorted) th.setAttribute("aria-sort", "descending");
      else th.removeAttribute("aria-sort");
    });
    this.by = column;
    this.sort(performance.now());
  }

  private sort(now: number): void {
    this.sortedAt = now;
    const values = this.by > 0 ? this.profiler[COLUMNS[this.by - 1][1]] : null;
    // Equal values stay in frame order.
    const order = this.rows.map((_, i) => i).sort((a, b) => (values ? values[b] - values[a] : 0) || a - b);
    if (order.every((stage, i) => stage === this.order[i])) return;
    this.order = order;
    this.body.append(...order.map((i) => this.rows[i]));
  }
}
