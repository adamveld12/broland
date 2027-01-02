/** Set by scripts/build.ts. */
declare const PLANTS_WORKER_URL: string;
declare const FLORA_WORKER_URL: string;
declare const VECTOR_WORKER_URL: string;
declare const TOWNS_WORKER_URL: string;
declare const CITY_CENSUS_URL: string;

declare module "*.wgsl" {
  const source: string;
  export default source;
}
