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

/** A section card that folds away under its title, open at first; returns what it holds. */
export function fold(parent: HTMLElement, title: string): HTMLElement {
  const root = element(parent, "details", "h-card");
  root.open = true;
  // It must not keep focus either: see `button`.
  element(root, "summary", "", title).addEventListener("mousedown", (event) => event.preventDefault());
  return element(root, "div", "rows");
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
