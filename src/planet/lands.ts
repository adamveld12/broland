import type { Body } from "../bodies/body.ts";
import { Airless } from "./airless.ts";
import { Arid } from "./arid.ts";
import type { Land } from "./bare.ts";
import { Moonlet } from "./moonlet.ts";

/** What makes the ground of a body without a sea or life. */
export const landOf = (body: Body): Land =>
  body.arid ? new Arid(body, body.arid) : body.moonlet ? new Moonlet(body, body.moonlet) : new Airless(body);
