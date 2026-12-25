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

export function button(parent: HTMLElement, label: string, onClick: () => void): HTMLButtonElement {
  const node = element(parent, "button", "", label);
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
