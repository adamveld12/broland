/** The Settings tab: how the page runs, kept in this browser and not in the world. */
import type { FramePacer } from "../shell/index.ts";
import { element } from "../shell/dom.ts";
import { BLOOM_MOST, BRIGHTNESS_MOST, MAX_WIDTHS, SUPER_RESOLUTIONS, UI_SCALES, type Video } from "../shell/video.ts";
import { selectRow, sliderRow, switchRow } from "./controls.ts";
import type { Tab } from "./types.ts";

export class SettingsTab implements Tab {
  readonly id = "settings";
  readonly title = "Settings";

  private sizes: HTMLElement | null = null;
  private shown = "";

  constructor(
    private readonly video: Video,
    private readonly pacer: FramePacer,
    private readonly canvas: HTMLCanvasElement,
    private readonly scene: { readonly width: number; readonly height: number },
  ) {}

  mount(body: HTMLElement): void {
    const { video } = this;
    const { settings } = video;
    element(body, "h3", "h-label", "Interface");
    const interfaceSize = selectRow(body, "UI scale", UI_SCALES.map((s) => [String(s), `${Math.round(s * 100)} %`]),
      (value) => video.set({ uiScale: Number(value) }));
    interfaceSize.set(String(settings.uiScale));

    element(body, "h3", "h-label", "Resolution");
    const width = selectRow(body, "Largest width", MAX_WIDTHS.map((w) => [String(w), w ? `${w} px` : "Display's own"]),
      (value) => video.set({ maxWidth: Number(value) }));
    width.set(String(settings.maxWidth));
    const factor = selectRow(body, "Super resolution", SUPER_RESOLUTIONS.map((f) => [String(f), `${f}×`]),
      (value) => video.set({ superResolution: Number(value) }));
    factor.set(String(settings.superResolution));
    switchRow(body, "Adaptive super resolution", (adaptive) => video.set({ adaptive })).set(settings.adaptive);
    element(
      body, "p", "",
      "Above 1× the scene is drawn with more pixels than the display has, at the display's full width. Adaptive draws fewer while the graphics card cannot keep up.",
    );
    this.sizes = element(body, "p");

    element(body, "h3", "h-label", "Video");
    switchRow(body, "Smooth edges (FXAA)", (fxaa) => video.set({ fxaa })).set(settings.fxaa);
    switchRow(body, "Ambient occlusion (SSAO)", (ssao) => video.set({ ssao })).set(settings.ssao);
    switchRow(body, "Motion blur", (motionBlur) => video.set({ motionBlur })).set(settings.motionBlur);
    switchRow(body, "Bloom", (bloom) => video.set({ bloom })).set(settings.bloom);
    sliderRow(body, "Bloom strength", 0, BLOOM_MOST, 0.01, ["none", "strong"],
      (bloomStrength) => video.set({ bloomStrength }), (value) => `${Math.round(value * 100)} %`).set(settings.bloomStrength);
    sliderRow(body, "Brightness", -BRIGHTNESS_MOST, BRIGHTNESS_MOST, 0.25, ["darker", "brighter"],
      (brightness) => video.set({ brightness }), (value) => `${value > 0 ? "+" : ""}${value} EV`).set(settings.brightness);
    switchRow(body, "Save memory (60 fps)", (on) => (this.pacer.saveMemory = on)).set(this.pacer.saveMemory);
    element(
      body, "p", "",
      "Turn on if the page reloads by itself after a while, as in Tern. Frames wait for the graphics card and stop at 60 a second.",
    );
  }

  refresh(): void {
    const { canvas, scene } = this;
    const text = `Screen ${canvas.width} × ${canvas.height}, scene ${scene.width} × ${scene.height}`;
    if (text !== this.shown) this.sizes!.textContent = this.shown = text;
  }
}
