import { button, element } from "./dom";
import { removeLoading } from "./loading";

export function showFatal(root: HTMLElement, message: string): void {
  removeLoading();
  root.querySelector(".fatal")?.remove();
  const overlay = element(root, "div", "fatal");
  overlay.setAttribute("role", "alert");
  const box = element(overlay, "div", "panel");
  element(box, "h1", "", "The planet engine stopped");
  element(box, "p", "", message);
  button(box, "Reload", () => location.reload());
}
