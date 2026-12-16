/**
 * One-off on Render: full Ghost Mode Postgres suite in an isolated schema.
 * Usage: node scripts/runGhostTestLive.mjs
 */
process.env.RUN_GHOST_MODE = "1";
process.env.GHOST_ALLOW_REMOTE_DB = "1";
process.env.TEST_DATABASE_URL = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || "";
if (!process.env.TEST_DATABASE_URL) {
  console.error("No DATABASE_URL / TEST_DATABASE_URL for Ghost Mode Postgres suite.");
  process.exit(1);
}
await import("./testGhostMode.mjs");
