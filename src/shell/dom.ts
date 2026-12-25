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
  node.addEventListener("mousedown", (event) => event.preventDefault());
  node.addEventListener("click", onClick);
  return node;
}

export function onKey(handler: (code: string) => void): void {
  window.addEventListener("keydown", (event) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) handler(event.code);
  });
}
