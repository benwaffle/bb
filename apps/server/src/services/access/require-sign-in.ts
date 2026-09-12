import { getExperiments, getRequireSignIn, type DbConnection } from "@bb/db";
import type { ServerRuntimeConfig } from "../../types.js";

export function isSignInRequired(db: DbConnection): boolean {
  return getExperiments(db).serverRoutes && getRequireSignIn(db);
}

export function isSignInEnforced(deps: {
  config: Pick<ServerRuntimeConfig, "alwaysRequireSignIn">;
  db: DbConnection;
}): boolean {
  return deps.config.alwaysRequireSignIn || isSignInRequired(deps.db);
}
