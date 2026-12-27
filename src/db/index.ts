import "server-only";
import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import { asc, desc, sql } from "drizzle-orm";
import * as schema from "./schema";

type DB = NeonDatabase<typeof schema>;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

let db: DB | undefined;

// Local development only: talk to a plain Postgres through a WebSocket-to-TCP proxy
// (for example `websockify 5433 localhost:5432`). Never set NEON_LOCAL_WS_PROXY on Vercel.
if (process.env.NEON_LOCAL_WS_PROXY && process.env.VERCEL !== "1") {
  const proxy = process.env.NEON_LOCAL_WS_PROXY;
  neonConfig.wsProxy = () => proxy;
  neonConfig.useSecureWebSocket = false;
  neonConfig.pipelineTLS = false;
  neonConfig.pipelineConnect = false;
}

function conn(): DB {
  if (!db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const pool = new Pool({ connectionString: url });
    // Neon closes a connection that sits idle. Without a listener that close is an uncaught error and the whole
    // function restarts (seen live on 27 Dec 2026), which makes the next save wait for a cold start. The pool
    // drops the dead connection by itself and opens a new one on the next query.
    pool.on("error", (e: unknown) => console.warn("[db] idle connection closed", e instanceof Error ? e.message : ""));
    db = drizzle(pool, { schema });
  }
  return db;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs fn in a transaction that can only see rows of firmId (spec 7.2).
 * It switches to the non-owner role presents_app, which Row-Level Security applies to,
 * and sets app.current_firm_id for the policies in drizzle/0001_rls.sql.
 */
export async function withTenantContext<T>(firmId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(firmId)) throw new Error("withTenantContext: invalid firm id");
  return conn().transaction(async (tx) => {
    await tx.execute(sql`set local role presents_app`);
    await tx.execute(sql`select set_config('app.current_firm_id', ${firmId}, true)`);
    return fn(tx);
  });
}

/**
 * Owner connection, NOT subject to RLS. Use ONLY for narrow, audited lookups that run before a
 * firm is known: login email lookup, onboarding, resolving a firm from a presentation or
 * supplier token, and inbound email routing. Never import this from feature code.
 */
export function systemDb(): DB {
  return conn();
}

/**
 * The founder's Platform page only (spec 7.5, OD-11; his decision, 21 Dec 2026): every studio's counts from the
 * platform_firm_usage view, read as the role presents_platform, which can read that view and nothing else.
 * The page checks that the signed-in person is the founder (src/lib/platform.ts) before it calls this.
 */
export async function readPlatformUsage() {
  return conn().transaction(async (tx) => {
    await tx.execute(sql`set local role presents_platform`);
    const v = schema.platformFirmUsage;
    return tx.select().from(v).orderBy(desc(v.activeUserCount), asc(v.name));
  });
}

export { schema };
