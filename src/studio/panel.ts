/** The panel with its tabs, docked at the right of the page or in a window of its own. */
import type { ViewState } from "../contracts.ts";
import { button, element } from "../shell/dom.ts";
import type { Tab } from "./types.ts";

const TAB_KEY = "studio.tab";

export interface PanelEvents {
  undo(): void;
  redo(): void;
  /** Another tab is showing. */
  tab(): void;
  /** A key pressed in the panel's own window. */
  key(event: KeyboardEvent): void;
}

interface Page {
  readonly tab: Tab;
  readonly button: HTMLButtonElement;
  readonly body: HTMLElement;
  mounted: boolean;
}

export class Panel {
  private readonly root: HTMLElement;
  private readonly tabs: HTMLElement;
  private readonly content: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly undo: HTMLButtonElement;
  private readonly redo: HTMLButtonElement;
  private readonly move: HTMLButtonElement;
  private readonly pages: Page[] = [];
  private page: Page | null = null;
  private popup: Window | null = null;
  private open = false;

  constructor(private readonly ui: HTMLElement, private readonly events: PanelEvents) {
    this.root = element(ui, "aside", "panel studio");
    this.root.setAttribute("aria-label", "World editor");

    const header = element(this.root, "div", "studio-buttons");
    this.undo = button(header, "Undo", () => events.undo());
    this.undo.title = "Undo (Ctrl or ⌘ Z)";
    this.redo = button(header, "Redo", () => events.redo());
    this.redo.title = "Redo (Shift Ctrl or ⌘ Z)";
    this.move = button(header, "", () => (this.popup ? this.dock() : this.undock()));
    this.tabs = element(this.root, "div", "studio-buttons");
    this.tabs.setAttribute("role", "tablist");
    this.tabs.addEventListener("keydown", (e) => {
      const step = e.code === "ArrowRight" ? 1 : e.code === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      const next = this.pages[(this.pages.indexOf(this.page!) + step + this.pages.length) % this.pages.length]!;
      this.show(next);
      next.button.focus();
    });
    this.notice = element(this.root, "p", "studio-note");
    this.notice.setAttribute("role", "status");
    this.content = element(this.root, "div", "studio-content");

    window.addEventListener("pagehide", () => this.popup?.close());
    this.render();
  }

  /** Whether it can be seen, docked or in its own window. */
  get visible(): boolean {
    return this.open || this.popup !== null;
  }

  /** The tab showing. */
  get tab(): Tab | null {
    return this.page?.tab ?? null;
  }

  add(tab: Tab): void {
    const page: Page = {
      tab,
      button: button(this.tabs, tab.title, () => this.show(page)),
      body: element(this.content, "div", "studio-page"),
      mounted: false,
    };
    page.button.setAttribute("role", "tab");
    page.button.setAttribute("aria-selected", "false");
    page.body.setAttribute("role", "tabpanel");
    page.body.setAttribute("aria-label", tab.title);
    page.body.hidden = true;
    this.pages.push(page);
    if (!this.page || localStorage.getItem(TAB_KEY) === tab.id) this.show(page, false);
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.render();
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undo.disabled = !canUndo;
    this.redo.disabled = !canRedo;
  }

  refresh(view: ViewState): void {
    this.page!.tab.refresh?.(view);
  }

  private show(page: Page, remember = true): void {
    if (page === this.page) return;
    if (this.page) {
      this.page.body.hidden = true;
      this.page.button.setAttribute("aria-selected", "false");
    }
    this.page = page;
    if (!page.mounted) {
      page.mounted = true;
      page.tab.mount(page.body);
    }
    page.body.hidden = false;
    page.button.setAttribute("aria-selected", "true");
    if (remember) localStorage.setItem(TAB_KEY, page.tab.id);
    this.events.tab();
  }

  private undock(): void {
    const popup = window.open("", "studio", "popup,width=340,height=760");
    if (!popup) {
      this.notice.textContent = "The browser blocked the window, so the panel stays here.";
      return;
    }
    this.popup = popup;
    const doc = popup.document;
    doc.title = "World editor";
    const style = doc.createElement("link");
    style.rel = "stylesheet";
    style.href = document.querySelector<HTMLLinkElement>("link[rel=stylesheet]")!.href;
    doc.head.replaceChildren(style);
    doc.body.className = "studio-window";
    doc.body.replaceChildren(this.root);
    popup.addEventListener("keydown", (e) => this.events.key(e));
    popup.addEventListener("pagehide", () => this.dock());
    this.render();
  }

  private dock(): void {
    const popup = this.popup;
    if (!popup) return;
    this.popup = null;
    this.ui.append(this.root);
    popup.close();
    this.render();
  }

  private render(): void {
    const docked = this.popup === null;
    this.root.classList.toggle("open", this.open || !docked);
    this.root.inert = !this.open && docked;
    this.ui.classList.toggle("docked", this.open && docked);
    this.move.textContent = docked ? "Own window" : "Dock";
    this.notice.textContent = !docked && !this.open ? "Edit mode is off; press V." : "";
  }
}
