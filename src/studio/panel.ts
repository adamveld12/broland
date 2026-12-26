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

/** Tab reaches the chosen tab; the arrows move between them. */
function select(tab: HTMLButtonElement, on: boolean): void {
  tab.setAttribute("aria-selected", String(on));
  tab.tabIndex = on ? 0 : -1;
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
  /** Pixels of the page it covers at the right. */
  covers = 0;

  constructor(private readonly ui: HTMLElement, private readonly events: PanelEvents) {
    this.root = element(ui, "aside", "h-card studio");
    this.root.setAttribute("aria-label", "World editor");
    element(this.root, "header", "", "World editor");

    this.tabs = element(this.root, "div", "h-tabs h-tabs--multi");
    this.tabs.setAttribute("role", "tablist");
    this.tabs.addEventListener("keydown", (e) => {
      const last = this.pages.length - 1, at = this.pages.indexOf(this.page!);
      const across = this.pages.filter((page) => page.button.offsetTop === this.pages[0].button.offsetTop).length;
      const to = {
        ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last,
        ArrowDown: Math.min(last, at + across), ArrowUp: Math.max(0, at - across),
      }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      this.show(this.pages[to]);
      this.pages[to].button.focus();
    });
    this.content = element(this.root, "div", "studio-content");

    const footer = element(this.root, "footer");
    this.notice = element(footer, "p");
    this.notice.setAttribute("role", "status");
    const actions = element(footer, "div", "actions");
    this.undo = button(actions, "Undo", () => events.undo());
    this.undo.title = "Undo (Ctrl or ⌘ Z)";
    this.redo = button(actions, "Redo", () => events.redo());
    this.redo.title = "Redo (Shift Ctrl or ⌘ Z)";
    this.move = button(actions, "", () => (this.popup ? this.dock() : this.undock()));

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
      button: button(this.tabs, tab.title, () => this.show(page), ""),
      body: element(this.content, "div", "studio-page"),
      mounted: false,
    };
    page.button.setAttribute("role", "tab");
    select(page.button, false);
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
      select(this.page.button, false);
    }
    this.page = page;
    if (!page.mounted) {
      page.mounted = true;
      page.tab.mount(page.body);
    }
    page.body.hidden = false;
    select(page.button, true);
    if (remember) localStorage.setItem(TAB_KEY, page.tab.id);
    this.events.tab();
  }

  private undock(): void {
    const popup = window.open("", "studio", "popup,width=396,height=820");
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
    doc.body.className = "h-ui studio-window";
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
    this.covers = this.open && docked ? this.root.getBoundingClientRect().width : 0;
    this.move.textContent = docked ? "Own window" : "Dock";
    this.notice.textContent = !docked && !this.open ? "Edit mode is off; press V." : "";
  }
}
