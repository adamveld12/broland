/** The `Layout` of each kind, by its id: loaded by the worker only, so that the page does not carry them. */
import { cells } from "./cells/make.ts";
import { farmland } from "./farmland/make.ts";
import { growth } from "./growth/make.ts";
import type { Layout } from "./layout.ts";

export const MAKERS: Readonly<Record<string, Layout<any>>> = { growth, farmland, cells };
