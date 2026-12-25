/** Set by scripts/build.ts. */
declare const PLANTS_WORKER_URL: string;

declare module "*.wgsl" {
  const source: string;
  export default source;
}
