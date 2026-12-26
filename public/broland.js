/**
 * The engine as one script, for a page of your own, also on another site:
 *   import broland from ".../broland.js";
 * It fills the page, and is ready when the import is. The build fills in the names in capitals.
 */
const style = document.createElement("link");
style.rel = "stylesheet";
style.href = new URL(STYLE, import.meta.url).href;
await new Promise((resolve, reject) => {
  style.onload = resolve;
  style.onerror = () => reject(new Error(`${style.href} could not be loaded`));
  // First, so that the page's own styles win.
  document.head.prepend(style);
});
document.body.classList.add("h-ui");
document.body.insertAdjacentHTML("afterbegin", BODY);
await import(new URL(MAIN, import.meta.url).href);
// `world` comes last, once the world saved in the browser has loaded.
while (!window.broland?.world) await new Promise((resolve) => setTimeout(resolve, 50));
export default window.broland;
