/** The Settings tab: how the page runs, kept in this browser and not in the world. */
import { MAX_LEVEL } from "../contracts.ts";
import type { FramePacer } from "../shell/index.ts";
import { element, tabs } from "../shell/dom.ts";
import {
  BLOOM_MOST, BRIGHTNESS_MOST, LEAST_DEPTH, MAX_WIDTHS, SUPER_RESOLUTIONS, UI_SCALES, type Video, type VideoSettings,
} from "../shell/video.ts";
import { checkRow, selectRow, sliderRow, switchRow, type Control } from "./controls.ts";
import type { Tab } from "./types.ts";

type Flag = { [K in keyof VideoSettings]: VideoSettings[K] extends boolean ? K : never }[keyof VideoSettings];

/** What the Pipeline tab draws, or not. */
const PARTS: readonly (readonly [Flag, string])[] = [
  ["flora", "Flora"], ["clouds", "Clouds"], ["water", "Rivers and lakes"], ["roads", "Roads"], ["towns", "Towns"], ["atmosphere", "Atmosphere"],
];

export class SettingsTab implements Tab {
  readonly id = "settings";
  readonly title = "Settings";

  private sizes: HTMLElement | null = null;
  private shown = "";
  /** What the controls show, which a change in another copy of them outdates. */
  private synced: VideoSettings | null = null;
  private readonly shows: ((settings: VideoSettings) => void)[] = [];

  constructor(
    private readonly video: Video,
    private readonly pacer: FramePacer,
    private readonly canvas: HTMLCanvasElement,
    private readonly scene: { readonly width: number; readonly height: number },
  ) {}

  mount(body: HTMLElement): void {
    const [picture, pipeline] = tabs(body, ["Video", "Pipeline"]);
    this.mountVideo(picture);
    this.mountPipeline(pipeline);
    this.refresh();
  }

  private mountVideo(body: HTMLElement): void {
    const { video } = this;
    element(body, "h3", "h-label", "Interface");
    this.show(selectRow(body, "UI scale", UI_SCALES.map((s) => [String(s), `${Math.round(s * 100)} %`]),
      (value) => video.set({ uiScale: Number(value) })), (s) => String(s.uiScale));

    element(body, "h3", "h-label", "Resolution");
    this.show(selectRow(body, "Largest width", MAX_WIDTHS.map((w) => [String(w), w ? `${w} px` : "Display's own"]),
      (value) => video.set({ maxWidth: Number(value) })), (s) => String(s.maxWidth));
    this.show(selectRow(body, "Super resolution", SUPER_RESOLUTIONS.map((f) => [String(f), `${f}×`]),
      (value) => video.set({ superResolution: Number(value) })), (s) => String(s.superResolution));
    this.flag(switchRow, body, "Adaptive super resolution", "adaptive");
    element(
      body, "p", "",
      "Above 1× the scene is drawn with more pixels than the display has, at the display's full width. Adaptive draws fewer while the graphics card cannot keep up.",
    );
    this.sizes = element(body, "p");

    element(body, "h3", "h-label", "Video");
    this.flag(switchRow, body, "Smooth edges (FXAA)", "fxaa");
    this.flag(switchRow, body, "Ambient occlusion (SSAO)", "ssao");
    this.flag(switchRow, body, "Motion blur", "motionBlur");
    this.flag(switchRow, body, "Bloom", "bloom");
    this.show(sliderRow(body, "Bloom strength", 0, BLOOM_MOST, 0.01, ["none", "strong"],
      (bloomStrength) => video.set({ bloomStrength }), (value) => `${Math.round(value * 100)} %`), (s) => s.bloomStrength);
    this.show(sliderRow(body, "Brightness", -BRIGHTNESS_MOST, BRIGHTNESS_MOST, 0.25, ["darker", "brighter"],
      (brightness) => video.set({ brightness }), (value) => `${value > 0 ? "+" : ""}${value} EV`), (s) => s.brightness);
    const memory = switchRow(body, "Save memory (60 fps)", (on) => (this.pacer.saveMemory = on));
    this.shows.push(() => memory.set(this.pacer.saveMemory));
    element(
      body, "p", "",
      "Turn on if the page reloads by itself after a while, as in Tern. Frames wait for the graphics card and stop at 60 a second.",
    );
  }

  private mountPipeline(body: HTMLElement): void {
    const parts = element(body, "fieldset");
    element(parts, "legend", "h-label", "Draw");
    for (const [key, label] of PARTS) this.flag(checkRow, parts, label, key);
    const terrain = element(body, "fieldset");
    element(terrain, "legend", "h-label", "Terrain");
    this.flag(checkRow, terrain, "Freeze detail where it is", "freezeTerrain");
    this.show(sliderRow(body, "Finest terrain level", LEAST_DEPTH, MAX_LEVEL, 1, ["coarse", "full"],
      (level) => this.video.set({ terrainCoarser: MAX_LEVEL - level }), (level) => `L${level}`), (s) => MAX_LEVEL - s.terrainCoarser);
    element(
      body, "p", "",
      "What is off is not worked out or drawn, so the debug view (backquote) shows what it costs. Physics and collision stay as they are, and a world without a part of these loses nothing.",
    );
  }

  /** Keeps a control at what `read` says of the settings. */
  private show<T>(control: Control<T>, read: (settings: VideoSettings) => T): void {
    this.shows.push((settings) => control.set(read(settings)));
  }

  private flag(row: typeof switchRow, body: HTMLElement, label: string, key: Flag): void {
    this.show(row(body, label, (on) => this.video.set({ [key]: on })), (settings) => settings[key]);
  }

  refresh(): void {
    const { canvas, scene, video: { settings } } = this;
    if (settings !== this.synced) {
      this.synced = settings;
      for (const show of this.shows) show(settings);
    }
    const text = `Screen ${canvas.width} × ${canvas.height}, scene ${scene.width} × ${scene.height}`;
    if (text !== this.shown) this.sizes!.textContent = this.shown = text;
  }
}
