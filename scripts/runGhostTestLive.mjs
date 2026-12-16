/**
 * One-off on Render: full Ghost Mode Postgres suite in an isolated schema.
 * Usage: node scripts/runGhostTestLive.mjs
 */
process.env.RUN_GHOST_MODE = "1";
process.env.GHOST_ALLOW_REMOTE_DB = "1";
process.env.TEST_DATABASE_URL = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || "";
if (!process.env.TEST_DATABASE_URL) {
  console.error("GHOST_TEST_FAIL No DATABASE_URL / TEST_DATABASE_URL");
  process.exit(1);
}
console.log("GHOST_TEST_START urlHost=" + (() => {
  try {
    return new URL(process.env.TEST_DATABASE_URL).hostname;
  } catch {
    return "bad-url";
  }
})());
try {
  await import("./testGhostMode.mjs");
} catch (e) {
  console.error("GHOST_TEST_FAIL", e && (e.stack || e.message || e));
  process.exit(1);
}
