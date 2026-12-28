/** The layouts a town can have, in the panel's order. */
import { cellsSpec } from "./cells/index.ts";
import { farmlandSpec } from "./farmland/index.ts";
import { growthSpec } from "./growth/index.ts";
import type { TownDraft } from "../types.ts";
import type { LayoutSpec } from "./layout.ts";

export const LAYOUTS: readonly LayoutSpec[] = [growthSpec, farmlandSpec, cellsSpec];

export function specOf(id: string): LayoutSpec {
  const spec = LAYOUTS.find((s) => s.id === id);
  if (!spec) throw new Error("unknown kind of town");
  return spec;
}

/** The name of the preset a town is as, or "" where it has been changed from them all. */
export const presetOf = ({ layout, settings, looks, trees }: Pick<TownDraft, "layout" | "settings" | "looks" | "trees">): string =>
  Object.entries(specOf(layout).presets).find(([, preset]) =>
    preset.trees === trees && (!preset.looks || preset.looks.wall === looks.wall)
    && Object.entries(preset.settings).every(([key, value]) => settings[key] === value))?.[0] ?? "";
