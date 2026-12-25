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
 * Call before anything else listens for keys. Returns what each frame calls
 * until the screen starts to fade, which it reports by returning true.
 */
export function holdLoading(ready: () => boolean): (elapsed: number) => boolean {
  addEventListener("keydown", hold, true);
  // A frame that throws ends the loop, which would leave the screen up for good.
  addEventListener("error", removeLoading);
  let quiet = 0;
  let waited = 0;
  return (elapsed) => {
    quiet = ready() ? quiet + 1 : 0;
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
