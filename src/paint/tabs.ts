/** The Terrain and Biomes tabs, the two faces of the brush. */
import type { PlantForm } from "../flora/index.ts";
import { BIOMES, type Biome } from "../planet/biomes.ts";
import { button, element } from "../shell/dom.ts";
import { buttonRow, numberRow, sliderRow, type Control } from "../studio/controls.ts";
import type { Tab } from "../studio/types.ts";
import { MAX_RADIUS, MIN_RADIUS } from "./stroke.ts";
import type { BrushTool, StrengthKey, TerrainMode } from "./tool.ts";

const MODES: readonly { readonly id: TerrainMode; readonly name: string }[] = [
  { id: "raise", name: "Raise" },
  { id: "lower", name: "Lower" },
  { id: "smooth", name: "Smooth" },
  { id: "flatten", name: "Flatten" },
  { id: "mountain", name: "Mountain" },
  { id: "warmer", name: "Warmer" },
  { id: "colder", name: "Colder" },
];

const HINTS: Record<TerrainMode, string> = {
  raise: "Drag or hold. Shift lowers.",
  lower: "Drag or hold. Shift raises.",
  smooth: "Drag to even out the ground.",
  flatten: "Drag to level the ground.",
  mountain: "Click to place one.",
  warmer: "Drag to warm the climate, which moves the snow line up. Shift cools.",
  colder: "Drag to cool the climate, which moves the snow line down. Shift warms.",
};

const BIOME_LOOK: Record<Biome, readonly [name: string, colour: string]> = {
  rainforest: ["Rainforest", "#1f6b2c"],
  savanna: ["Savanna", "#b3a14a"],
  desert: ["Desert", "#d8b878"],
  shrubland: ["Shrubland", "#8a8a52"],
  steppe: ["Steppe", "#a9a878"],
  temperateForest: ["Temperate forest", "#3f8040"],
  wetland: ["Wetland", "#4a7a68"],
  borealForest: ["Boreal forest", "#27503f"],
  tundra: ["Tundra", "#8d8a72"],
  alpine: ["Alpine", "#aeb6bd"],
};

const FORMS: readonly { readonly id: PlantForm; readonly name: string }[] = [
  { id: "tree", name: "Trees" },
  { id: "shrub", name: "Bushes" },
  { id: "grass", name: "Grass" },
];
type Amount = "more" | "less" | "natural";
const AMOUNTS: readonly { readonly id: Amount; readonly name: string }[] = [
  { id: "more", name: "More" },
  { id: "less", name: "Less" },
  { id: "natural", name: "Natural" },
];
const DENSITY_OF: Record<Amount, number | null> = { more: 1, less: 0, natural: null };

const metres = (m: number): string => (m < 1000 ? `${m < 10 ? m.toFixed(1) : Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);
const percent = (share: number): string => `${Math.round(share * 100)}%`;

/** What both tabs have: size, edge and strength of the brush, and why it may not paint. */
function brushRows(body: HTMLElement, brush: BrushTool, key: () => StrengthKey): { strength: Control<number>; show(): void } {
  const radius = sliderRow(
    body, "Radius ([ ])", Math.log10(MIN_RADIUS), Math.log10(MAX_RADIUS), 0.01,
    (log) => brush.setRadius(10 ** log), (log) => metres(10 ** log),
  );
  const softness = sliderRow(body, "Soft edge", 0, 1, 0.05, (value) => brush.setSoftness(value), percent);
  const strength = sliderRow(body, "Strength", 0.05, 1, 0.05, (value) => (brush.strength[key()] = value), percent);
  return {
    strength,
    show: () => {
      radius.set(Math.log10(brush.radius));
      softness.set(brush.softness);
      strength.set(brush.strength[key()]);
    },
  };
}

abstract class BrushTab {
  private render: () => void = () => {};
  private resized = -1;
  private stale = true;
  private error: HTMLElement | null = null;

  constructor(protected readonly brush: BrushTool, readonly id: BrushTool["tab"]) {}

  mount(body: HTMLElement): void {
    this.render = this.build(body);
    this.error = element(body, "p", "studio-error");
    this.error.setAttribute("role", "alert");
    body.addEventListener("click", () => (this.stale = true));
  }

  refresh(): void {
    const { brush } = this;
    // Coming back to a tab shows what the other one changed.
    if (brush.tab !== this.id) this.stale = true;
    brush.tab = this.id;
    if (this.stale || this.resized !== brush.resized) {
      this.stale = false;
      this.resized = brush.resized;
      this.render();
    }
    if (this.error!.textContent !== brush.message) this.error!.textContent = brush.message;
  }

  /** Makes the controls; returns what shows the brush's state in them. */
  protected abstract build(body: HTMLElement): () => void;
}

export class TerrainTab extends BrushTab implements Tab {
  readonly title = "Terrain";

  constructor(brush: BrushTool) {
    super(brush, "terrain");
  }

  protected build(body: HTMLElement): () => void {
    const { brush } = this;
    const modes = buttonRow<TerrainMode>(body, "Brush", MODES, (id) => (brush.mode = id));
    const rows = brushRows(body, brush, () => brush.mode);
    const target = buttonRow<"start" | "typed">(
      body, "Flatten to", [{ id: "start", name: "Where the stroke starts" }, { id: "typed", name: "This height" }],
      (id) => (brush.flattenHeight = id === "start" ? null : brush.typedHeight),
    );
    const height = numberRow(body, "Height (m)", -5000, 8000, 1, (value) => {
      brush.typedHeight = brush.flattenHeight = value;
      target.set("typed");
    });
    const peak = numberRow(body, "Peak height (m)", 10, 6000, 10, (value) => (brush.mountainHeight = value));
    const shape = element(body, "div", "studio-buttons");
    button(shape, "New shape", () => brush.seed++);
    const seed = element(shape, "span", "studio-note");
    const hint = element(body, "p", "studio-note");

    return () => {
      const { mode } = brush;
      modes.set(mode);
      rows.show();
      rows.strength.row.hidden = mode === "mountain";
      target.row.hidden = height.row.hidden = mode !== "flatten";
      target.set(brush.flattenHeight === null ? "start" : "typed");
      height.set(brush.typedHeight);
      peak.row.hidden = shape.hidden = mode !== "mountain";
      peak.set(brush.mountainHeight);
      seed.textContent = `Shape ${brush.seed}`;
      hint.textContent = HINTS[mode];
    };
  }
}

export class BiomesTab extends BrushTab implements Tab {
  readonly title = "Biomes";

  constructor(brush: BrushTool) {
    super(brush, "biomes");
  }

  protected build(body: HTMLElement): () => void {
    const { brush } = this;
    let form: PlantForm = "tree";
    let amount: Amount = "more";
    const biomes = buttonRow<Biome | "erase">(
      body, "Biome", [...BIOMES.map((id) => ({ id, name: BIOME_LOOK[id][0] })), { id: "erase", name: "Erase" }],
      (id) => (brush.cover = { kind: "biome", biome: id === "erase" ? null : id }),
    );
    BIOMES.forEach((id, i) => {
      const swatch = body.ownerDocument.createElement("span");
      swatch.className = "studio-swatch";
      swatch.style.background = BIOME_LOOK[id][1];
      biomes.row.children[i]!.prepend(swatch);
    });
    element(body, "strong", "", "Plant density");
    const density = (): void => void (brush.cover = { kind: "density", form, value: DENSITY_OF[amount] });
    const forms = buttonRow<PlantForm>(body, "Plants", FORMS, (id) => {
      form = id;
      density();
    });
    const amounts = buttonRow<Amount>(body, "Density", AMOUNTS, (id) => {
      amount = id;
      density();
    });
    const rows = brushRows(body, brush, () => brush.cover.kind);
    element(body, "p", "studio-note", "Drag to paint. Shift erases, back to the natural planet.");

    return () => {
      const { cover } = brush;
      biomes.set((cover.kind === "biome" ? (cover.biome ?? "erase") : "") as Biome);
      const planting = cover.kind === "density";
      forms.set((planting ? form : "") as PlantForm);
      amounts.set((planting ? amount : "") as Amount);
      rows.show();
    };
  }
}
