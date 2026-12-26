/**
 * Starts a worker whose script lies beside this one. A page on another site may
 * not start it directly, but may start a script of its own that imports it.
 */
export function startWorker(file: string): Worker {
  const url = new URL(file, import.meta.url);
  if (url.origin === location.origin) return new Worker(url, { type: "module" });
  const own = new Blob([`import ${JSON.stringify(url.href)};`], { type: "text/javascript" });
  return new Worker(URL.createObjectURL(own), { type: "module" });
}
