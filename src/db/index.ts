import "server-only";
import { Pool } from "@neondatabase/serverless";
import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import { sql } from "drizzle-orm";
import * as schema from "./schema";

type DB = NeonDatabase<typeof schema>;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

let appDb: DB | undefined;
let sysDb: DB | undefined;

/** App connection: a role subject to Row-Level Security. Every query goes through withTenantContext. */
function app(): DB {
  if (!appDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    appDb = drizzle(new Pool({ connectionString: url }), { schema });
  }
  return appDb;
}

/**
 * System connection (bypasses RLS). Used ONLY by narrow, audited lookups that run before a
 * firm is known: login email lookup, onboarding, resolving a firm from a presentation or
 * supplier token, and inbound email routing. Never import this from feature code.
 */
export function systemDb(): DB {
  if (!sysDb) {
    const url = process.env.DATABASE_URL_SYSTEM;
    if (!url) throw new Error("DATABASE_URL_SYSTEM is not set");
    sysDb = drizzle(new Pool({ connectionString: url }), { schema });
  }
  return sysDb;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs fn in a transaction where RLS only sees rows of firmId (spec 7.2). */
export async function withTenantContext<T>(firmId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(firmId)) throw new Error("withTenantContext: invalid firm id");
  return app().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.current_firm_id', ${firmId}, true)`);
    return fn(tx);
  });
}

export { schema };
