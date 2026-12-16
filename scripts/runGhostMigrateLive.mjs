/**
 * One-off on Render: ensure additive sf_ghost_* tables exist.
 * Usage: node scripts/runGhostMigrateLive.mjs
 */
import { initDb, query } from "../lib/db.js";
import { ensureGhostSchema } from "../lib/ghostMode.js";

await initDb();
await ensureGhostSchema();
const rows = await query(
  `SELECT c.relname AS t
   FROM pg_class c
   JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'sf_ghost_%'
   ORDER BY 1`
);
const idea = await query(`SELECT to_regclass('public.sf_idea') AS t`);
console.log("GHOST_MIGRATE_OK", rows.map((r) => r.t).join(","));
console.log("EXISTING_SF_IDEA", idea[0]?.t || "missing");
process.exit(0);
