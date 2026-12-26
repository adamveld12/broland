import { button, card, element } from "./dom";
import { removeLoading } from "./loading";

export function showFatal(root: HTMLElement, message: string): void {
  removeLoading();
  root.querySelector(".fatal")?.remove();
  const overlay = element(root, "div", "fatal");
  overlay.setAttribute("role", "alert");
  const { body } = card(overlay, "", "The planet engine stopped");
  element(body, "p", "", message);
  button(body, "Reload", () => location.reload(), "h-button primary");
}
