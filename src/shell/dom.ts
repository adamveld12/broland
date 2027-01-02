/** Hours of the day as hh:mm. */
export function clock(hours: number): string {
  const minutes = Math.round(hours * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

/** The design system's section card; returns the card and what it holds. */
export function card(parent: HTMLElement, className: string, title = ""): { root: HTMLElement; body: HTMLElement } {
  const root = element(parent, "section", `h-card ${className}`);
  if (title) element(root, "header", "", title);
  return { root, body: element(root, "div") };
}

/** The design system's table; returns what fills it, a row for each list of texts. The first column names the row. */
export function table(parent: HTMLElement, label: string, columns: readonly { name: string; num?: boolean }[]): (rows: readonly (readonly string[])[]) => void {
  const root = element(parent, "table", "h-table");
  root.setAttribute("aria-label", label);
  const head = element(element(root, "thead"), "tr");
  for (const { name, num } of columns) element(head, "th", num ? "num" : "", name).scope = "col";
  const body = element(root, "tbody");
  return (rows) => {
    body.replaceChildren();
    for (const texts of rows) {
      const row = element(body, "tr");
      texts.forEach((text, i) => {
        if (i) element(row, "td", columns[i].num ? "num" : "", text);
        else element(row, "th", "", text).scope = "row";
      });
    }
  };
}

/** A section card that folds away under its title, open at first; returns what it holds. */
export function fold(parent: HTMLElement, title: string, className = ""): HTMLElement {
  const root = element(parent, "details", `h-card ${className}`);
  root.open = true;
  const summary = element(root, "summary", "", title);
  // It must not keep focus either: see `button`.
  summary.addEventListener("mousedown", (event) => event.preventDefault());
  glide(root, summary);
  return element(root, "div", "rows");
}

/** The design system's folding motion: the card's height is measured, so that a second click can turn it back. */
function glide(card: HTMLDetailsElement, summary: HTMLElement): void {
  let moving: { animation: Animation; open: boolean } | null = null;
  summary.addEventListener("click", (event) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    event.preventDefault();
    const open = moving ? !moving.open : !card.open;
    const from = card.getBoundingClientRect().height;
    moving?.animation.cancel();
    card.open = true;
    card.dataset.moving = open ? "open" : "close";
    const to = open ? card.getBoundingClientRect().height : summary.offsetHeight + card.offsetHeight - card.clientHeight;
    const animation = card.animate([{ height: `${from}px` }, { height: `${to}px` }],
      { duration: open ? 300 : 230, easing: "cubic-bezier(.22,1,.36,1)" });
    moving = { animation, open };
    animation.onfinish = () => {
      card.open = open;
      delete card.dataset.moving;
      moving = null;
    };
  });
}

/**
 * The design system's tabs: names of one word, and a panel under them for each,
 * the first showing. Returns the panels in the order of the names.
 */
export function tabs(parent: HTMLElement, names: readonly string[]): HTMLElement[] {
  const list = element(parent, "div", "h-tabs");
  list.setAttribute("role", "tablist");
  list.addEventListener("keydown", tabKey);
  const panels: HTMLElement[] = [];
  const chosen: HTMLButtonElement[] = [];
  const show = (at: number): void => {
    chosen.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === at));
      tab.tabIndex = i === at ? 0 : -1;
      panels[i].hidden = i !== at;
    });
  };
  names.forEach((name, i) => {
    chosen.push(button(list, name, () => show(i), ""));
    chosen[i].setAttribute("role", "tab");
    const panel = element(parent, "div", "rows");
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-label", name);
    panels.push(panel);
  });
  show(0);
  return panels;
}

/** Moves between the tabs of `tabs` by the arrows, Home and End; for a page that stops the keys before they arrive. */
export function tabKey(event: KeyboardEvent): void {
  const tab = event.target as HTMLElement;
  const all = tab.parentElement!.children;
  const at = Array.prototype.indexOf.call(all, tab);
  const last = all.length - 1;
  const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  const next = all[to] as HTMLButtonElement;
  next.click();
  next.focus();
}

/** A push button. The parts of a field or of the tabs are no push buttons and pass "" for `className`. */
export function button(parent: HTMLElement, label: string, onClick: () => void, className = "h-button"): HTMLButtonElement {
  const node = element(parent, "button", className, label);
  node.type = "button";
  // A clicked button must not keep focus, or Space (fly up) would press it again.
  node.addEventListener("mousedown", (event) => {
    event.preventDefault();
    // Text being entered takes effect before the button acts on it.
    const active = node.ownerDocument.activeElement as HTMLElement | null;
    if (isTyping(active)) active!.blur();
  });
  node.addEventListener("click", onClick);
  return node;
}

/** Shows a push button that stays down as on or off. */
export function press(node: HTMLButtonElement, on: boolean): void {
  node.setAttribute("aria-pressed", String(on));
  node.classList.toggle("primary", on);
}

/** Whether key presses aimed here are text being entered. */
export function isTyping(target: EventTarget | null): boolean {
  const node = target as HTMLInputElement | null;
  return node?.tagName === "TEXTAREA" || node?.tagName === "SELECT" || (node?.tagName === "INPUT" && (node.type === "text" || node.type === "number"));
}

export function onKey(handler: (code: string) => void): void {
  window.addEventListener("keydown", (event) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping(event.target)) handler(event.code);
  });
}
