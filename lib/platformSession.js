import { randomBytes } from "node:crypto";
import { query, usingPostgres } from "./db.js";
import { sessionHours } from "./auth.js";

export async function ensurePlatformSessionTable() {
  if (!usingPostgres()) return;
  await query(`
    CREATE TABLE IF NOT EXISTS platform_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      team TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT '',
      token_version INTEGER NOT NULL DEFAULT 1,
      verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);
  await query(`CREATE INDEX IF NOT EXISTS platform_sessions_user_idx ON platform_sessions (user_id)`);
}

export function sessionExpiryDate() {
  return new Date(Date.now() + sessionHours() * 3600 * 1000);
}

export async function createPlatformSession(user) {
  await ensurePlatformSessionTable();
  const id = randomBytes(24).toString("hex");
  const expires = sessionExpiryDate();
  await query(
    `INSERT INTO platform_sessions (id, user_id, email, name, team, role, token_version, verified_at, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),$8)`,
    [
      id,
      String(user.id),
      String(user.email || ""),
      String(user.name || ""),
      String(user.team || ""),
      String(user.role || ""),
      Number(user.tokenVersion) || 1,
      expires.toISOString(),
    ]
  );
  await query(`DELETE FROM platform_sessions WHERE expires_at < NOW() - INTERVAL '1 day'`);
  return { id, expiresAt: expires };
}

export async function loadPlatformSession(id) {
  const key = String(id || "").trim();
  if (!key || !usingPostgres()) return null;
  await ensurePlatformSessionTable();
  const rows = await query(`SELECT * FROM platform_sessions WHERE id = $1 AND expires_at > NOW()`, [key]);
  return rows[0] || null;
}

export async function deletePlatformSession(id) {
  const key = String(id || "").trim();
  if (!key || !usingPostgres()) return;
  await ensurePlatformSessionTable();
  await query(`DELETE FROM platform_sessions WHERE id = $1`, [key]);
}

export async function deletePlatformSessionsForUser(userId) {
  if (!userId || !usingPostgres()) return;
  await ensurePlatformSessionTable();
  await query(`DELETE FROM platform_sessions WHERE user_id = $1`, [String(userId)]);
}
