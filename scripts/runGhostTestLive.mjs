/**
 * One-off on Render: full Ghost Mode Postgres suite in an isolated schema.
 * Persists outcome to public.sf_ghost_selftest so results are readable via
 * `render psql … -c "SELECT … FROM sf_ghost_selftest"` when job stdout is unavailable.
 * Usage: node scripts/runGhostTestLive.mjs
 */
import pg from "pg";

process.env.RUN_GHOST_MODE = "1";
process.env.GHOST_ALLOW_REMOTE_DB = "1";
process.env.TEST_DATABASE_URL = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || "";

const lines = [];
const origLog = console.log;
const origErr = console.error;
console.log = (...a) => {
  lines.push(a.map(String).join(" "));
  origLog(...a);
};
console.error = (...a) => {
  lines.push(a.map(String).join(" "));
  origErr(...a);
};

async function persist(ok, detail) {
  const url = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL;
  if (!url) return;
  const client = new pg.Client({ connectionString: url, ssl: url.includes("localhost") ? false : { rejectUnauthorized: false } });
  try {
    await client.connect();
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.sf_ghost_selftest (
        id BIGSERIAL PRIMARY KEY,
        ok BOOLEAN NOT NULL,
        detail TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`INSERT INTO public.sf_ghost_selftest (ok, detail) VALUES ($1, $2)`, [
      ok,
      String(detail || "").slice(0, 12000),
    ]);
  } catch (e) {
    origErr("GHOST_TEST_PERSIST_FAIL", e && (e.stack || e.message || e));
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }
}

if (!process.env.TEST_DATABASE_URL) {
  console.error("GHOST_TEST_FAIL No DATABASE_URL / TEST_DATABASE_URL");
  await persist(false, "No DATABASE_URL");
  process.exit(1);
}

console.log(
  "GHOST_TEST_START urlHost=" +
    (() => {
      try {
        return new URL(process.env.TEST_DATABASE_URL).hostname;
      } catch {
        return "bad-url";
      }
    })()
);

const exitCodes = [];
const realExit = process.exit.bind(process);
process.exit = (code) => {
  exitCodes.push(code);
  throw new Error(`process.exit(${code})`);
};

try {
  await import("./testGhostMode.mjs");
  const blob = lines.join("\n");
  const ok = /testGhostMode postgres: OK/.test(blob);
  await persist(ok, blob || `exitCodes=${exitCodes.join(",")}`);
  console.log = origLog;
  console.error = origErr;
  process.exit = realExit;
  realExit(ok ? 0 : 1);
} catch (e) {
  const msg = e && (e.stack || e.message || String(e));
  console.error("GHOST_TEST_FAIL", msg);
  await persist(false, lines.join("\n") + "\n---\n" + msg);
  console.log = origLog;
  console.error = origErr;
  process.exit = realExit;
  realExit(1);
}
