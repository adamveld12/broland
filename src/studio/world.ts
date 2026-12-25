/** The World tab: the world's name, its file and how the autosave is doing. */
import { button, element } from "../shell/dom.ts";
import type { World } from "../world/index.ts";
import type { Tab } from "./types.ts";

export class WorldTab implements Tab {
  readonly id = "world";
  readonly title = "World";
  private render: () => void = () => {};
  private stale = false;
  /** Why the last button failed, shown until another is used. */
  private failure: string | null = null;

  /** `replace` wraps a change of the whole planet, which outdates whatever refers to the old one. */
  constructor(private readonly world: World, private readonly replace: (load: () => Promise<void>) => Promise<void>) {}

  mount(body: HTMLElement): void {
    const { world } = this;
    const label = element(body, "label", "studio-row");
    element(label, "span", "", "Name");
    const name = element(label, "input");
    name.type = "text";
    name.addEventListener("change", () => (world.name = name.value));

    const actions = element(body, "div", "studio-buttons");
    const confirm = element(body, "div", "studio-buttons");
    confirm.hidden = true;
    const ask = button(actions, "New…", () => (confirm.hidden = false));
    button(actions, "Export", () => void this.run(() => this.download(body.ownerDocument)));
    const file = element(body, "input");
    file.type = "file";
    file.accept = ".planet";
    file.hidden = true;
    button(actions, "Import…", () => file.click());
    file.addEventListener("change", () => {
      const chosen = file.files?.[0];
      file.value = "";
      if (chosen) void this.run(() => this.replace(() => world.import(chosen)));
    });

    element(confirm, "span", "", "Discard this world and start a new one?");
    button(confirm, "Discard and start new", () => {
      confirm.hidden = true;
      ask.focus();
      void this.run(() => this.replace(() => world.newWorld()));
    });
    button(confirm, "Cancel", () => (confirm.hidden = true));

    const saved = element(body, "p", "studio-note");
    saved.setAttribute("role", "status");
    const problem = element(body, "p", "studio-error");
    problem.setAttribute("role", "alert");

    this.render = (): void => {
      this.stale = false;
      const { saved: at, dirty, error } = world.status;
      if (body.ownerDocument.activeElement !== name) name.value = world.name;
      const last = at === null ? "Not saved yet" : `Saved ${new Date(at).toLocaleTimeString()}`;
      saved.textContent = dirty ? `${last}, unsaved changes` : last;
      problem.textContent = this.failure ?? error ?? "";
    };
    world.onChange(() => (this.stale = true));
    this.render();
  }

  refresh(): void {
    if (this.stale) this.render();
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.failure = null;
    this.render();
    try {
      await action();
    } catch (error) {
      this.failure = error instanceof Error ? error.message : String(error);
      this.render();
    }
  }

  private async download(doc: Document): Promise<void> {
    const url = URL.createObjectURL(await this.world.export());
    const link = doc.createElement("a");
    link.href = url;
    link.download = `${this.world.name}.planet`;
    link.click();
    // The download reads the address after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
