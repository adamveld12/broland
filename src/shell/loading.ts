/** The loading screen written into index.html, up until the first view is complete. */

/** Frames in a row the view must be complete, as one step's result can start another. */
const QUIET_FRAMES = 10;
/** Milliseconds of frames after which the world shows anyway, should something never settle. */
const LIMIT = 30_000;
const FADE_MS = 1_000;

// Nothing behind the screen may act on keys; its cover takes the pointer.
const hold = (event: Event): void => event.stopImmediatePropagation();

export function removeLoading(): void {
  removeEventListener("keydown", hold, true);
  removeEventListener("error", removeLoading);
  document.querySelector("#loading")?.remove();
}

/**
 * Call before anything else listens for keys. `progress` is the share loaded,
 * 1 only when the view is complete. Returns what each frame calls until the
 * screen starts to fade, which it reports by returning true.
 */
export function holdLoading(progress: () => number): (elapsed: number) => boolean {
  addEventListener("keydown", hold, true);
  // A frame that throws ends the loop, which would leave the screen up for good.
  addEventListener("error", removeLoading);
  const bar = document.querySelector<HTMLElement>("#loading [role=progressbar]");
  const percent = document.querySelector("#loading output");
  let shown = 0;
  let quiet = 0;
  let waited = 0;
  return (elapsed) => {
    const share = progress();
    quiet = share === 1 ? quiet + 1 : 0;
    // One step's result can start another, but the bar never runs back.
    const now = Math.floor(100 * share);
    if (now > shown) {
      shown = now;
      bar?.setAttribute("aria-valuenow", String(shown));
      bar?.style.setProperty("--share", String(shown / 100));
      if (percent) percent.textContent = `${shown}%`;
    }
    // A page that was hidden has not been loading all that time.
    waited += Math.min(elapsed, 100);
    if (quiet < QUIET_FRAMES && waited < LIMIT) return false;
    const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : FADE_MS;
    const fade = document.querySelector("#loading")?.animate({ opacity: [1, 0] }, { duration, easing: "ease-in-out", fill: "forwards" });
    // A page without the screen still has its keys to give back.
    void Promise.resolve(fade?.finished).then(removeLoading);
    return true;
  };
}
