/**
 * One-off on Render: ensure additive sf_ghost_* tables exist.
 * Usage: node scripts/runGhostMigrateLive.mjs
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initDb, query } from "../lib/db.js";
import { ensureGhostSchema } from "../lib/ghostMode.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sql = readFileSync(path.join(root, "scripts/sql/sf_ghost_mode.sql"), "utf8");

await initDb();
// Runtime ensure (CREATE IF NOT EXISTS + triggers)
await ensureGhostSchema();
// Also apply the checked-in migration text statement-by-statement (idempotent)
for (const stmt of sql
  .split(/;\s*\n/)
  .map((s) => s.trim())
  .filter((s) => s && !s.startsWith("--"))) {
  try {
    await query(stmt);
  } catch (e) {
    // Ignore benign re-run noise; surface real failures.
    if (!/already exists|duplicate/i.test(String(e.message))) throw e;
  }
}
const rows = await query(
  `SELECT c.relname AS t
   FROM pg_class c
   JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname LIKE 'sf_ghost_%'
   ORDER BY 1`
);
const idea = await query(`SELECT to_regclass('public.sf_idea') AS t`);
console.log("GHOST_MIGRATE_OK", rows.map((r) => r.t).join(","));
console.log("EXISTING_SF_IDEA", idea[0]?.t || "missing");
process.exit(0);
