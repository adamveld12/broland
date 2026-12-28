/** The panel with its tabs, in a tray at the right of the page or in a window of its own. */
import type { ViewState } from "../contracts.ts";
import { button, element } from "../shell/dom.ts";
import { UI_SCALE_EVENT } from "../shell/video.ts";
import type { Tab } from "./types.ts";

const TAB_KEY = "studio.tab";

export interface PanelEvents {
  undo(): void;
  redo(): void;
  /** Another tab is showing. */
  tab(): void;
  /** The tray was dismissed. */
  close(): void;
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
  private readonly root: HTMLDialogElement;
  private readonly body: HTMLElement;
  private readonly tabs: HTMLElement;
  private readonly footer: HTMLElement;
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
    // Not modal: the canvas beside it is what the tools work on.
    this.root = element(ui, "dialog", "h-tray studio");
    this.root.dataset.edge = "right";
    this.root.setAttribute("aria-label", "World editor");
    this.body = element(this.root, "div", "h-tray-body");
    const header = element(this.body, "header");
    element(header, "span", "h-label", "World editor").dataset.status = "nominal";
    const dismiss = button(header, "×", () => {
      this.dock();
      events.close();
    }, "");
    dismiss.dataset.dismiss = "";
    dismiss.setAttribute("aria-label", "Close the editor");

    this.tabs = element(this.body, "div", "h-tabs h-tabs--multi");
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
    this.footer = element(this.body, "footer");
    this.notice = element(this.footer, "p");
    this.notice.setAttribute("role", "status");
    const actions = element(this.footer, "div", "actions");
    this.undo = button(actions, "Undo", () => events.undo());
    this.undo.title = "Undo (Ctrl or ⌘ Z)";
    this.redo = button(actions, "Redo", () => events.redo());
    this.redo.title = "Redo (Shift Ctrl or ⌘ Z)";
    this.move = button(actions, "", () => (this.popup ? this.dock() : this.undock()));

    window.addEventListener("pagehide", () => this.popup?.close());
    window.addEventListener(UI_SCALE_EVENT, () => {
      this.scaleWindow();
      // The docked tray's width has changed.
      this.render();
    });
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
      // Beside the tabs, as the design system's motion expects, and above the footer.
      body: element(this.body, "div", "studio-page"),
      mounted: false,
    };
    page.button.setAttribute("role", "tab");
    select(page.button, false);
    page.body.setAttribute("role", "tabpanel");
    page.body.setAttribute("aria-label", tab.title);
    page.body.hidden = true;
    this.footer.before(page.body);
    this.pages.push(page);
    if (!this.page || localStorage.getItem(TAB_KEY) === tab.id) this.show(page, false);
  }

  /** Takes every tab away, before those of another world are added. */
  clear(): void {
    for (const { button: tab, body } of this.pages) {
      tab.remove();
      body.remove();
    }
    this.pages.length = 0;
    this.page = null;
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
      // The design system's motion: the mark slides from the last tab and the page fades in.
      const from = this.page.button.getBoundingClientRect(), to = page.button.getBoundingClientRect();
      page.button.style.setProperty("--dx", `${from.left - to.left}px`);
      page.button.style.setProperty("--dy", `${from.bottom - to.bottom}px`);
      page.button.dataset.slide = "";
      page.body.dataset.reveal = "";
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
    const width = Math.round(528 * (Number(getComputedStyle(this.root).zoom) || 1));
    const popup = window.open("", "studio", `popup,width=${width},height=820`);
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
    this.scaleWindow();
    this.root.close();
    popup.addEventListener("keydown", (e) => this.events.key(e));
    popup.addEventListener("pagehide", () => this.dock());
    this.render();
  }

  /** The window of its own has the page's UI scale. */
  private scaleWindow(): void {
    if (this.popup) this.popup.document.documentElement.style.cssText = document.documentElement.style.cssText;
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
    const shown = this.open || !docked;
    if (shown !== this.root.open) {
      if (shown) {
        this.root.show();
        // A dialog takes the focus, and Space would press what has it instead of flying up.
        (this.root.ownerDocument.activeElement as HTMLElement | null)?.blur();
      } else this.root.close();
    }
    this.ui.classList.toggle("docked", this.open && docked);
    this.covers = this.open && docked ? this.root.getBoundingClientRect().width : 0;
    this.move.textContent = docked ? "Own window" : "Dock";
    this.notice.textContent = !docked && !this.open ? "Edit mode is off; press V." : "";
  }
}
