import { randomBytes } from "node:crypto";
import { readJsonBody, sendJson } from "./http.js";
import { sessionCookieHeader } from "./auth.js";
import { query } from "./db.js";
import {
  decryptIdentityToken,
  ensureSkillSchema,
  loadIdentityBySessionId,
  loadIdentitySession,
  revokeIdentitySessionsForEmail,
} from "./skillScreenings.js";

const COOKIE = "6ft_session";

function readCookie(req, name = COOKIE) {
  const header = String(req.headers?.cookie || "");
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return decodeURIComponent(trimmed.slice(name.length + 1));
  }
  return "";
}

function cookieHeader(value, req, maxAge) {
  return sessionCookieHeader(value, req, { maxAge, cookieName: COOKIE, sameSite: "Lax" });
}

async function ensureSessionId(row) {
  if (row.session_id) return row.session_id;
  const sessionId = randomBytes(24).toString("hex");
  await query(`UPDATE sf_identity_session SET session_id = $1 WHERE token_hash = $2`, [sessionId, row.token_hash]);
  return sessionId;
}

export async function handleSkillIdentityAdopt(req, res) {
  try {
    await ensureSkillSchema();
    const body = await readJsonBody(req);
    const token = String(body?.identityToken || "").trim();
    const row = await loadIdentitySession(token);
    if (!row) {
      sendJson(res, 401, { error: "Sign in required." });
      return;
    }
    const sessionId = await ensureSessionId(row);
    res.setHeader("Set-Cookie", cookieHeader(sessionId, req, null));
    sendJson(res, 200, {
      verified: true,
      email: row.verified_email,
      name: row.verified_name,
      team: row.verified_team,
      identityToken: token,
    });
  } catch {
    sendJson(res, 500, { error: "Could not keep the session." });
  }
}

export async function handleSkillIdentityMe(req, res) {
  try {
    const row = await loadIdentityBySessionId(readCookie(req));
    if (!row) {
      sendJson(res, 200, { verified: false });
      return;
    }
    const identityToken = decryptIdentityToken(row.token_enc);
    sendJson(res, 200, {
      verified: true,
      email: row.verified_email,
      name: row.verified_name,
      team: row.verified_team,
      identityToken: identityToken || undefined,
    });
  } catch {
    sendJson(res, 200, { verified: false });
  }
}

export async function handleSkillIdentityLogout(req, res) {
  try {
    const row = await loadIdentityBySessionId(readCookie(req));
    if (row?.verified_email) await revokeIdentitySessionsForEmail(row.verified_email);
    const website = readCookie(req, "primus_session");
    if (website) {
      const { loadPlatformSession, deletePlatformSession } = await import("./platformSession.js");
      const platform = await loadPlatformSession(website);
      if (platform?.email) await revokeIdentitySessionsForEmail(platform.email);
      if (platform) await deletePlatformSession(website);
    }
  } catch {
    /* cookie is still cleared */
  }
  res.setHeader("Set-Cookie", [
    cookieHeader("", req, 0),
    sessionCookieHeader("", req, { maxAge: 0 }),
  ]);
  sendJson(res, 200, { verified: false });
}
