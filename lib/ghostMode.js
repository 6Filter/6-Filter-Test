/**
 * Ghost Mode — any verified person who can see an idea shares it anonymously for advisory GO / NO-GO votes.
 * Platform records and notifies only. No scoring or verdict changes.
 */
import { createHash, randomBytes } from "node:crypto";
import { query, usingPostgres } from "./db.js";
import { normalizeEmail, isValidEmail } from "./auth.js";
import { MIN_REVIEW_COMMENT } from "./managerReview.js";
import { getOrgRosterByEmail, listOrgRoster } from "./orgRoster.js";
import { mcpAllowedDomains } from "./mcpAccess.js";
import { lookupSlackMemberByEmail, sendSlackBlocksDm } from "./slackAuth.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Automatic Ghost Mode reminder DMs stay paused. Share is the only Slack send. */
export const GHOST_REMINDER_SLACK_PAUSED = true;
const MAX_RECIPIENTS = 10;
const MAX_SHARES_PER_DAY = 5;
const MAX_SHARES_PER_MONTH = 30;
const STATUS = { OPEN: "OPEN", CLOSED: "CLOSED" };
const VOTE = { GO: "GO", "NO-GO": "NO-GO" };
const FOOTER = "Your identity is hidden from other reviewers. Admins can see it.";
const DM_TEXT = "An idea has been shared with you for an anonymous GO or NO-GO. Open it here (valid 24 hours).";

const hashToken = (t) => createHash("sha256").update(String(t || "")).digest("hex");
const newId = (p) => `${p}_${randomBytes(8).toString("hex")}`;
const text = (s, n) => String(s ?? "").trim().slice(0, n);
const escSlack = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function fail(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

function parseJson(s, fallback) {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}

export const GHOST_STATUS = STATUS;
export const GHOST_VOTE = VOTE;
export const GHOST_MAX_RECIPIENTS = MAX_RECIPIENTS;
export const GHOST_MIN_COMMENT = MIN_REVIEW_COMMENT;
export const GHOST_MAX_SHARES_PER_DAY = MAX_SHARES_PER_DAY;
export const GHOST_MAX_SHARES_PER_MONTH = MAX_SHARES_PER_MONTH;
export const GHOST_FOOTER = FOOTER;
export const GHOST_DM_TEXT = DM_TEXT;

/** Exact-domain check (same rules as MCP_ALLOWED_DOMAINS). Defaults to cavinkare.com when unset. */
export function ghostDomainAllowed(email) {
  const e = normalizeEmail(email);
  const at = e.lastIndexOf("@");
  if (at <= 0 || e.indexOf("@") !== at) return false;
  const domain = e.slice(at + 1);
  const domains = mcpAllowedDomains();
  if (domains.length) return domains.includes(domain);
  return domain === "cavinkare.com";
}

/** Parse free-text / array emails: comma, semicolon, or line separated; trim, lowercase, dedupe. */
export function parseGhostRecipientEmails(input) {
  const raw = Array.isArray(input) ? input : [input];
  const out = [];
  for (const item of raw) {
    for (const part of String(item ?? "").split(/[\s,;]+/)) {
      const e = normalizeEmail(part);
      if (e && isValidEmail(e)) out.push(e);
    }
  }
  return [...new Set(out)];
}

/** Fields that must never appear on receiver-facing payloads or the review page HTML. */
export const GHOST_BANNED_RECEIVER_KEYS = Object.freeze([
  "sender_email",
  "senderEmail",
  "senderName",
  "sender",
  "submitter",
  "submitterName",
  "submittedBy",
  "submitted_name",
  "owner",
  "ownerName",
  "ownerEmail",
  "owner_email",
  "submittedTeam",
  "submitted_team",
  "team",
  "recipients",
  "recipientEmails",
  "votes",
  "voter",
  "voterName",
  "voterEmail",
]);

export async function ensureGhostSchema() {
  if (!usingPostgres()) throw new Error("Ghost Mode needs PostgreSQL.");
  const { ensureSkillSchema } = await import("./skillScreenings.js");
  await ensureSkillSchema();

  await query(`CREATE TABLE IF NOT EXISTS sf_ghost_request (
    request_id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL,
    idea_version INTEGER NOT NULL,
    sender_email TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    closed_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'OPEN'
  )`);
  await query(`CREATE INDEX IF NOT EXISTS sf_ghost_request_idea_idx ON sf_ghost_request (idea_id, created_at DESC)`);
  await query(`CREATE INDEX IF NOT EXISTS sf_ghost_request_open_idx ON sf_ghost_request (status, expires_at)`);
  await query(`ALTER TABLE sf_ghost_request ADD COLUMN IF NOT EXISTS idempotency_key TEXT`);
  await query(
    `CREATE UNIQUE INDEX IF NOT EXISTS sf_ghost_request_idem_idx
     ON sf_ghost_request (sender_email, idempotency_key)
     WHERE idempotency_key IS NOT NULL`
  );

  await query(`CREATE TABLE IF NOT EXISTS sf_ghost_recipient (
    request_id TEXT NOT NULL REFERENCES sf_ghost_request(request_id) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL,
    notified_at TIMESTAMPTZ,
    reminded_at TIMESTAMPTZ,
    token_hash TEXT NOT NULL UNIQUE,
    voted_at TIMESTAMPTZ,
    PRIMARY KEY (request_id, recipient_email)
  )`);
  await query(`ALTER TABLE sf_ghost_recipient ADD COLUMN IF NOT EXISTS slack_send_key TEXT`);
  await query(`ALTER TABLE sf_ghost_recipient ADD COLUMN IF NOT EXISTS remind_held_at TIMESTAMPTZ`);

  await query(`CREATE TABLE IF NOT EXISTS sf_ghost_vote (
    request_id TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    vote TEXT NOT NULL,
    comment TEXT NOT NULL,
    voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (request_id, recipient_email),
    CONSTRAINT sf_ghost_vote_vote_chk CHECK (vote IN ('GO', 'NO-GO'))
  )`);

  // Immutable votes: app role must not UPDATE or DELETE rows.
  await query(`
    CREATE OR REPLACE FUNCTION sf_ghost_vote_block_mutate() RETURNS trigger AS $f$
    BEGIN
      RAISE EXCEPTION 'sf_ghost_vote is locked: votes cannot be updated or deleted.';
    END;
    $f$ LANGUAGE plpgsql`);
  await query(`DROP TRIGGER IF EXISTS sf_ghost_vote_no_upd ON sf_ghost_vote`);
  await query(`DROP TRIGGER IF EXISTS sf_ghost_vote_no_del ON sf_ghost_vote`);
  await query(
    `CREATE TRIGGER sf_ghost_vote_no_upd BEFORE UPDATE ON sf_ghost_vote
     FOR EACH ROW EXECUTE FUNCTION sf_ghost_vote_block_mutate()`
  );
  await query(
    `CREATE TRIGGER sf_ghost_vote_no_del BEFORE DELETE ON sf_ghost_vote
     FOR EACH ROW EXECUTE FUNCTION sf_ghost_vote_block_mutate()`
  );

  // Best-effort REVOKE for the login role (no-op when role is table owner / superuser).
  try {
    await query(`REVOKE UPDATE, DELETE ON TABLE sf_ghost_vote FROM CURRENT_USER`);
  } catch {
    /* ownership / privilege differences across environments */
  }
}

async function audit(ideaId, action, byEmail, detail) {
  await query(`INSERT INTO sf_idea_audit (idea_id, action, by_email, detail_json) VALUES ($1,$2,$3,$4)`, [
    ideaId,
    action,
    normalizeEmail(byEmail),
    JSON.stringify(detail || {}),
  ]);
}

function isAdmin(user) {
  return String(user?.role || "").trim() === "ADMIN";
}

/** Any Slack-verified signed-in person may share ideas they can see. */
export async function assertGhostSharer(user) {
  if (!normalizeEmail(user?.email)) fail("Verify the work email first.", 403);
}

async function loadIdeaBundle(ideaId) {
  const { ensureSkillSchema } = await import("./skillScreenings.js");
  await ensureSkillSchema();
  const ideas = await query(`SELECT * FROM sf_idea WHERE id = $1 AND deleted_at IS NULL`, [text(ideaId, 60)]);
  const idea = ideas[0];
  if (!idea) fail("Idea not found.", 404);
  const vers = await query(
    `SELECT * FROM sf_idea_version WHERE idea_id = $1 AND version = $2`,
    [idea.id, idea.current_version]
  );
  const ver = vers[0];
  if (!ver) fail("Idea version not found.", 404);
  return { idea, ver };
}

async function canSeeIdea(user, idea) {
  const { getSkillIdeaForWeb } = await import("./skillScreenings.js");
  // Reuse platform visibility (same gate as Logs / get_idea / canAccessIdea).
  try {
    await getSkillIdeaForWeb(user, idea.id);
    return true;
  } catch {
    return false;
  }
}

async function assertCanShareIdea(user, idea) {
  if (!(await canSeeIdea(user, idea))) fail("You cannot share an idea you are not allowed to see.", 403);
}

async function assertShareQuota(senderEmail) {
  const day = await query(
    `SELECT COUNT(*)::int AS n FROM sf_ghost_request
     WHERE sender_email = $1 AND created_at >= NOW() - INTERVAL '1 day'`,
    [senderEmail]
  );
  if ((day[0]?.n || 0) >= MAX_SHARES_PER_DAY) {
    fail(`Ghost Mode limit: at most ${MAX_SHARES_PER_DAY} shares per day.`, 429);
  }
  const month = await query(
    `SELECT COUNT(*)::int AS n FROM sf_ghost_request
     WHERE sender_email = $1 AND created_at >= date_trunc('month', NOW())`,
    [senderEmail]
  );
  if ((month[0]?.n || 0) >= MAX_SHARES_PER_MONTH) {
    fail(`Ghost Mode limit: at most ${MAX_SHARES_PER_MONTH} shares per month.`, 429);
  }
}

function submitterEmails(idea) {
  const set = new Set();
  for (const e of [idea.owner_email, idea.effective_owner_email]) {
    const n = normalizeEmail(e);
    if (n) set.add(n);
  }
  return set;
}

function publicBase() {
  return String(process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || "https://ck-6-filter-test-88wu.onrender.com").replace(
    /\/$/,
    ""
  );
}

/** Scorecard + report only — no people, team, or sender. */
export function serializeReceiverIdea({ idea, ver }) {
  const scores = parseJson(ver.scores_json, {});
  const filters = ["f1", "f2", "f3", "f4", "f5"].map((k, i) => ({
    filter: `F${i + 1}`,
    score: Number(scores?.[k]?.score ?? 0),
    max: 20,
  }));
  return {
    proposition: idea.proposition,
    division: idea.division || "",
    category: (() => {
      const inputs = parseJson(ver.input_json, {});
      for (const [k, v] of Object.entries(inputs || {})) {
        if (/categor/i.test(k) && typeof v === "string" && v.trim()) return v.trim().slice(0, 80);
      }
      return "";
    })(),
    version: ver.version,
    total: Number(ver.total) || 0,
    totalMax: Number(ver.total_max) || 100,
    verdict: ver.verdict,
    biggestGap: ver.biggest_gap || "",
    filters,
    reportMarkdown: ver.report_md || "",
  };
}

export function serializeReceiverRequest(reqRow, ideaPayload, { expiresAt, msLeft } = {}) {
  return {
    requestId: reqRow.request_id,
    status: reqRow.status,
    expiresAt: expiresAt || reqRow.expires_at,
    msLeft: Number.isFinite(msLeft) ? msLeft : Math.max(0, new Date(reqRow.expires_at).getTime() - Date.now()),
    idea: ideaPayload,
    footer: FOOTER,
  };
}

function countsFromVotes(votes) {
  let go = 0;
  let nogo = 0;
  for (const v of votes) {
    if (v.vote === "GO") go += 1;
    else if (v.vote === "NO-GO") nogo += 1;
  }
  return { go, nogo, total: votes.length };
}

export function serializeOwnerResults(reqRow, votes, recipients) {
  const c = countsFromVotes(votes);
  const noResponse = recipients.filter((r) => !r.voted_at).length;
  if (reqRow.status !== STATUS.CLOSED) {
    return { status: "pending", pending: true };
  }
  return {
    status: STATUS.CLOSED,
    go: c.go,
    nogo: c.nogo,
    noResponse,
    // Counts only — no comments, no voter identity.
  };
}

export function serializeSenderResults(reqRow, votes, recipients, { admin = false } = {}) {
  const c = countsFromVotes(votes);
  const noResponse = recipients.filter((r) => !r.voted_at).length;
  const comments = votes.map((v) => ({
    vote: v.vote,
    comment: v.comment,
    votedAt: v.voted_at,
    ...(admin
      ? { voterName: v.voterName || "", voterEmail: v.recipient_email }
      : {}),
  }));
  return {
    status: reqRow.status,
    go: c.go,
    nogo: c.nogo,
    noResponse,
    comments,
  };
}

export async function ghostListRecipients(user, ideaId) {
  await ensureGhostSchema();
  await assertGhostSharer(user);
  const { idea } = await loadIdeaBundle(ideaId);
  await assertCanShareIdea(user, idea);

  const me = normalizeEmail(user.email);
  const blocked = submitterEmails(idea);
  blocked.add(me);

  const roster = await listOrgRoster({ includeInactive: false }).catch(() => []);
  const map = new Map();
  for (const r of roster) {
    const email = normalizeEmail(r.email);
    if (!email || blocked.has(email) || !ghostDomainAllowed(email)) continue;
    map.set(email, {
      email,
      name: r.name || "",
      team: r.team || "",
    });
  }
  const users = await query(
    `SELECT email, name, team FROM users WHERE email IS NOT NULL AND email <> ''`
  ).catch(() => []);
  for (const r of users) {
    const email = normalizeEmail(r.email);
    if (!email || blocked.has(email) || !ghostDomainAllowed(email)) continue;
    const prev = map.get(email) || { email, name: "", team: "" };
    map.set(email, {
      email,
      name: prev.name || r.name || "",
      team: prev.team || r.team || "",
    });
  }
  for (const [, row] of map) {
    if (row.name) continue;
    row.name = row.email.split("@")[0];
  }
  return {
    ideaId: idea.id,
    recipients: [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))),
    note: "Optional suggestions. Prefer typing colleague emails — they must be on Slack at @cavinkare.com.",
  };
}

function ghostDmBlocks({ link }) {
  return [
    {
      type: "header",
      text: { type: "plain_text", text: "Ghost Mode review" },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `${escSlack(DM_TEXT)}\n${escSlack(FOOTER)}`,
      },
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          style: "primary",
          text: { type: "plain_text", text: "Open review" },
          url: link,
        },
      ],
    },
  ];
}

async function replayGhostShare(existing, ideaId) {
  if (existing.idea_id !== ideaId) fail("This share key was already used for a different idea.");
  const recipients = await query(
    `SELECT recipient_email, notified_at, slack_send_key FROM sf_ghost_recipient WHERE request_id = $1 ORDER BY recipient_email`,
    [existing.request_id]
  );
  const sent = recipients.filter((r) => r.slack_send_key || r.notified_at).map((r) => ({ email: r.recipient_email }));
  return {
    requestId: existing.request_id,
    expiresAt: new Date(existing.expires_at).toISOString(),
    sent,
    skipped: [],
    failed: [],
    replayed: true,
    idempotencyKey: existing.idempotency_key,
    note: "Ghost Mode share already recorded. No second Slack message was sent.",
  };
}

export async function ghostShareIdea(user, ideaId, recipientEmails = [], opts = {}) {
  await ensureGhostSchema();
  await assertGhostSharer(user);
  const { idea, ver } = await loadIdeaBundle(ideaId);
  await assertCanShareIdea(user, idea);

  const me = normalizeEmail(user.email);
  const idempotencyKey = text(opts?.idempotencyKey, 80) || newId("gk");
  const prior = await query(
    `SELECT * FROM sf_ghost_request WHERE sender_email = $1 AND idempotency_key = $2`,
    [me, idempotencyKey]
  );
  if (prior[0]) return replayGhostShare(prior[0], idea.id);

  await assertShareQuota(me);

  const blocked = submitterEmails(idea);
  blocked.add(me);

  const emails = parseGhostRecipientEmails(recipientEmails);
  if (!emails.length) fail("Type at least one colleague email to share with.");
  if (emails.length > MAX_RECIPIENTS) fail(`At most ${MAX_RECIPIENTS} recipients per share.`);
  for (const e of emails) {
    if (blocked.has(e)) fail("You cannot share with yourself or the idea's submitter.");
  }

  // Validate domain + Slack before creating a request so all-invalid creates nothing.
  const skipped = [];
  const eligible = [];
  for (const email of emails) {
    if (!ghostDomainAllowed(email)) {
      skipped.push({ email, reason: "not_in_org" });
      continue;
    }
    const lookup = await lookupSlackMemberByEmail(email).catch(() => ({ ok: false }));
    if (!lookup.ok) {
      skipped.push({ email, reason: "not_on_slack" });
      continue;
    }
    eligible.push({ email, slackId: lookup.member.id });
  }
  if (!eligible.length) {
    fail(
      skipped.every((s) => s.reason === "not_in_org")
        ? "No valid recipients: emails must be on the allowed org domain."
        : "No valid recipients: none of those emails are on Slack."
    );
  }

  const requestId = newId("sg");
  const expiresAt = new Date(Date.now() + DAY_MS);
  try {
    await query(
      `INSERT INTO sf_ghost_request (request_id, idea_id, idea_version, sender_email, expires_at, status, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,'OPEN',$6)`,
      [requestId, idea.id, ver.version, me, expiresAt.toISOString(), idempotencyKey]
    );
  } catch (e) {
    if (/duplicate|unique/i.test(String(e?.message))) {
      const again = await query(
        `SELECT * FROM sf_ghost_request WHERE sender_email = $1 AND idempotency_key = $2`,
        [me, idempotencyKey]
      );
      if (again[0]) return replayGhostShare(again[0], idea.id);
    }
    throw e;
  }

  const sent = [];
  const failed = [];
  for (const { email, slackId } of eligible) {
    const rawToken = randomBytes(24).toString("hex");
    const sendKey = `${requestId}:${email}`;
    await query(
      `INSERT INTO sf_ghost_recipient (request_id, recipient_email, token_hash, notified_at, slack_send_key)
       VALUES ($1,$2,$3,NOW(),$4)`,
      [requestId, email, hashToken(rawToken), sendKey]
    );
    const claimed = await query(
      `SELECT slack_send_key FROM sf_ghost_recipient
       WHERE request_id = $1 AND recipient_email = $2 AND slack_send_key = $3`,
      [requestId, email, sendKey]
    );
    if (!claimed[0]) continue;
    const link = `${publicBase()}/ghost-review?t=${rawToken}`;
    const dm = await sendSlackBlocksDm(slackId, DM_TEXT, ghostDmBlocks({ link }));
    if (!dm.ok) failed.push({ email, reason: "Slack DM failed" });
    else sent.push({ email });
  }

  await audit(idea.id, "ghost_share", me, {
    requestId,
    recipients: eligible.map((e) => e.email),
    sent: sent.map((s) => s.email),
    skipped,
    failed,
    version: ver.version,
    idempotencyKey,
  });

  return {
    requestId,
    expiresAt: expiresAt.toISOString(),
    idempotencyKey,
    sent,
    skipped,
    failed,
    note: "Ghost Mode share recorded. Recipients were notified on Slack when possible. Votes are advisory and never change score or verdict.",
  };
}

/** Deep-check: receiver JSON must never expose banned identity keys. */
export function assertReceiverClean(payload, label = "receiver") {
  const walk = (node, path) => {
    if (node == null) return;
    if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, `${path}[${i}]`));
      return;
    }
    if (typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if (GHOST_BANNED_RECEIVER_KEYS.includes(k)) {
        fail(`${label} must not include ${k} (at ${path}.${k})`);
      }
      walk(v, path ? `${path}.${k}` : k);
    }
  };
  walk(payload, "");
  return payload;
}

export async function ghostForToken(token) {
  await ensureGhostSchema();
  if (!/^[a-f0-9]{48}$/.test(String(token || ""))) return null;
  const rows = await query(
    `SELECT r.request_id, r.recipient_email, r.voted_at, r.token_hash,
            q.idea_id, q.idea_version, q.sender_email, q.expires_at, q.status, q.closed_at, q.created_at
     FROM sf_ghost_recipient r
     JOIN sf_ghost_request q ON q.request_id = r.request_id
     WHERE r.token_hash = $1`,
    [hashToken(token)]
  );
  const row = rows[0];
  if (!row) return null;
  const { idea, ver } = await loadIdeaBundle(row.idea_id);
  // Ensure version matches the sealed share
  const vers =
    ver.version === row.idea_version
      ? ver
      : (await query(`SELECT * FROM sf_idea_version WHERE idea_id = $1 AND version = $2`, [idea.id, row.idea_version]))[0] || ver;

  const expired = row.status === STATUS.CLOSED || new Date(row.expires_at).getTime() < Date.now();
  const ideaPayload = serializeReceiverIdea({ idea, ver: vers });
  const payload = assertReceiverClean(
    serializeReceiverRequest(
      { request_id: row.request_id, status: row.status, expires_at: row.expires_at },
      ideaPayload
    )
  );

  await audit(idea.id, "ghost_view", row.recipient_email, { requestId: row.request_id });

  // Public receiver fields only — recipientEmail stays off the serialized payload.
  return {
    ...payload,
    alreadyVoted: Boolean(row.voted_at),
    expired,
    closed: row.status === STATUS.CLOSED,
  };
}

export async function ghostVote({ user = null, token = "", requestId = "", vote = "", comment = "" }) {
  await ensureGhostSchema();
  const v = String(vote || "").trim().toUpperCase();
  if (v !== "GO" && v !== "NO-GO") fail("Vote must be GO or NO-GO.");
  const c = text(comment, 2000);
  if (c.length < MIN_REVIEW_COMMENT) fail(`Comment must be at least ${MIN_REVIEW_COMMENT} characters.`);

  let recipientEmail = "";
  let reqRow = null;

  if (token) {
    if (!/^[a-f0-9]{48}$/.test(String(token))) fail("This link is not valid.");
    const rows = await query(
      `SELECT r.request_id, r.recipient_email, r.voted_at,
              q.idea_id, q.idea_version, q.sender_email, q.expires_at, q.status, q.closed_at
       FROM sf_ghost_recipient r
       JOIN sf_ghost_request q ON q.request_id = r.request_id
       WHERE r.token_hash = $1`,
      [hashToken(token)]
    );
    const row = rows[0];
    if (!row) fail("This link is not valid.");
    recipientEmail = normalizeEmail(row.recipient_email);
    reqRow = row;
    if (requestId && requestId !== row.request_id) fail("This link is not valid for that request.");
    if (row.voted_at) fail("You already voted on this request.");
  } else {
    if (!user?.email) fail("Sign in or use your review link.");
    recipientEmail = normalizeEmail(user.email);
    const rows = await query(`SELECT * FROM sf_ghost_request WHERE request_id = $1`, [text(requestId, 60)]);
    reqRow = rows[0];
    if (!reqRow) fail("Request not found.");
    const rec = await query(
      `SELECT * FROM sf_ghost_recipient WHERE request_id = $1 AND recipient_email = $2`,
      [reqRow.request_id, recipientEmail]
    );
    if (!rec[0]) fail("You are not a recipient of this Ghost Mode request.", 403);
    if (rec[0].voted_at) fail("You already voted on this request.");
  }

  if (!reqRow) fail("Request not found.");
  if (reqRow.status === STATUS.CLOSED || new Date(reqRow.expires_at).getTime() < Date.now()) {
    fail("This Ghost Mode request has expired.");
  }

  const { idea } = await loadIdeaBundle(reqRow.idea_id);
  const blocked = submitterEmails(idea);
  blocked.add(normalizeEmail(reqRow.sender_email));
  if (blocked.has(recipientEmail)) fail("The idea owner and sender cannot vote.", 403);

  const recCheck = await query(
    `SELECT * FROM sf_ghost_recipient WHERE request_id = $1 AND recipient_email = $2`,
    [reqRow.request_id, recipientEmail]
  );
  if (!recCheck[0]) fail("You are not a recipient of this Ghost Mode request.", 403);
  if (recCheck[0].voted_at) fail("You already voted on this request.");

  try {
    await query(
      `INSERT INTO sf_ghost_vote (request_id, recipient_email, vote, comment) VALUES ($1,$2,$3,$4)`,
      [reqRow.request_id, recipientEmail, v, c]
    );
  } catch (e) {
    if (/duplicate|unique/i.test(String(e?.message))) fail("You already voted on this request.");
    throw e;
  }
  await query(
    `UPDATE sf_ghost_recipient SET voted_at = NOW() WHERE request_id = $1 AND recipient_email = $2`,
    [reqRow.request_id, recipientEmail]
  );

  await audit(idea.id, "ghost_vote", recipientEmail, { requestId: reqRow.request_id, vote: v });

  return { recorded: true, vote: v, requestId: reqRow.request_id };
}

async function loadVotesDetailed(requestId) {
  const votes = await query(`SELECT * FROM sf_ghost_vote WHERE request_id = $1 ORDER BY voted_at ASC`, [requestId]);
  const out = [];
  for (const v of votes) {
    const rost = await getOrgRosterByEmail(v.recipient_email).catch(() => null);
    const named = await query(`SELECT name FROM users WHERE lower(email) = $1`, [v.recipient_email]);
    out.push({
      ...v,
      voterName: rost?.name || named[0]?.name || "",
    });
  }
  return out;
}

export async function ghostGetResults(user, ideaId) {
  await ensureGhostSchema();
  const { idea } = await loadIdeaBundle(ideaId);
  const me = normalizeEmail(user.email);
  const isOwner = submitterEmails(idea).has(me);
  const admin = isAdmin(user);

  const reqs = await query(
    `SELECT * FROM sf_ghost_request WHERE idea_id = $1 ORDER BY created_at DESC`,
    [idea.id]
  );
  if (!reqs.length) {
    if (!admin && !isOwner) fail("Nothing to see.", 403);
    return { ideaId: idea.id, requests: [] };
  }

  const latest = reqs[0];
  const isSender = normalizeEmail(latest.sender_email) === me;

  if (!admin && !isSender && !isOwner) fail("Nothing to see.", 403);
  if (isOwner && !admin && !isSender && latest.status !== STATUS.CLOSED) {
    return { ideaId: idea.id, status: "pending", pending: true };
  }

  const recipients = await query(`SELECT * FROM sf_ghost_recipient WHERE request_id = $1`, [latest.request_id]);
  const votes = await loadVotesDetailed(latest.request_id);

  if (admin) {
    return {
      ideaId: idea.id,
      requestId: latest.request_id,
      ...serializeSenderResults(latest, votes, recipients, { admin: true }),
    };
  }
  if (isSender) {
    return {
      ideaId: idea.id,
      requestId: latest.request_id,
      ...serializeSenderResults(latest, votes, recipients, { admin: false }),
    };
  }
  // Owner after close — counts only
  return {
    ideaId: idea.id,
    requestId: latest.request_id,
    ...serializeOwnerResults(latest, votes, recipients),
  };
}

function summaryFromLatest(latest, recipients, votes) {
  const c = countsFromVotes(votes);
  const noResponse = recipients.filter((r) => !r.voted_at).length;
  if (latest.status === STATUS.OPEN && new Date(latest.expires_at).getTime() > Date.now()) {
    return { status: "pending", go: c.go, nogo: c.nogo, noResponse };
  }
  return { status: "closed", go: c.go, nogo: c.nogo, noResponse };
}

/** Compact ghost summary for Logs rows. */
export async function ghostSummaryForIdea(ideaId) {
  await ensureGhostSchema();
  const reqs = await query(
    `SELECT * FROM sf_ghost_request WHERE idea_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [ideaId]
  );
  const latest = reqs[0];
  if (!latest) return null;
  const recipients = await query(`SELECT * FROM sf_ghost_recipient WHERE request_id = $1`, [latest.request_id]);
  const votes = await query(`SELECT vote FROM sf_ghost_vote WHERE request_id = $1`, [latest.request_id]);
  return summaryFromLatest(latest, recipients, votes);
}

/** Batch summaries keyed by idea_id (latest request only). */
export async function ghostSummariesByIdeaIds(ideaIds = []) {
  const ids = [...new Set((ideaIds || []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (!ids.length) return new Map();
  await ensureGhostSchema();
  const reqs = await query(
    `SELECT DISTINCT ON (idea_id) *
     FROM sf_ghost_request
     WHERE idea_id = ANY($1::text[])
     ORDER BY idea_id, created_at DESC`,
    [ids]
  );
  const map = new Map();
  for (const latest of reqs) {
    const recipients = await query(`SELECT * FROM sf_ghost_recipient WHERE request_id = $1`, [latest.request_id]);
    const votes = await query(`SELECT vote FROM sf_ghost_vote WHERE request_id = $1`, [latest.request_id]);
    map.set(latest.idea_id, summaryFromLatest(latest, recipients, votes));
  }
  return map;
}

/** Any signed-in person with an email may share ideas they can already see. */
export async function viewerCanGhostShare(user) {
  return Boolean(normalizeEmail(user?.email));
}

export async function closeExpiredGhostRequests(now = new Date()) {
  await ensureGhostSchema();
  const open = await query(
    `SELECT * FROM sf_ghost_request WHERE status = 'OPEN' AND expires_at <= $1`,
    [now.toISOString()]
  );
  for (const req of open) {
    await query(
      `UPDATE sf_ghost_request SET status = 'CLOSED', closed_at = NOW() WHERE request_id = $1 AND status = 'OPEN'`,
      [req.request_id]
    );
    await audit(req.idea_id, "ghost_close", "scheduler", { requestId: req.request_id, reason: "expired" });
  }
  return { closed: open.length };
}

/** List undelivered automatic reminders and hold them. Does not send Slack and does not rotate review links. */
export async function holdQueuedGhostReminders() {
  await ensureGhostSchema();
  const rows = await query(
    `SELECT q.request_id, q.idea_id, q.created_at, r.recipient_email, r.notified_at, r.voted_at, r.reminded_at
     FROM sf_ghost_request q
     JOIN sf_ghost_recipient r ON r.request_id = q.request_id
     WHERE q.status = 'OPEN'
       AND r.voted_at IS NULL
       AND r.reminded_at IS NULL
       AND r.remind_held_at IS NULL
     ORDER BY q.created_at, r.recipient_email`
  );
  const held = [];
  for (const row of rows) {
    const updated = await query(
      `UPDATE sf_ghost_recipient
       SET remind_held_at = NOW()
       WHERE request_id = $1 AND recipient_email = $2
         AND voted_at IS NULL AND reminded_at IS NULL AND remind_held_at IS NULL
       RETURNING request_id, recipient_email, remind_held_at`,
      [row.request_id, row.recipient_email]
    );
    if (!updated[0]) continue;
    held.push({
      requestId: row.request_id,
      ideaId: row.idea_id,
      recipient: row.recipient_email,
      createdAt: row.created_at,
      notifiedAt: row.notified_at,
      heldAt: updated[0].remind_held_at,
    });
    await audit(row.idea_id, "ghost_remind_held", "scheduler", {
      requestId: row.request_id,
      recipient: row.recipient_email,
      reason: "automatic Ghost Mode reminder paused; not sent",
    });
  }
  if (held.length) console.log(`[primus/ghost] held queued reminders count=${held.length} ${JSON.stringify(held)}`);
  return { reminded: 0, held: held.length, queued: held, paused: GHOST_REMINDER_SLACK_PAUSED };
}

export async function remindGhostNonVoters() {
  // Paused on purpose. Do not post the old 12-hour "Ghost Mode review" reminder.
  return holdQueuedGhostReminders();
}

export async function runGhostSchedulerTick(now = new Date()) {
  if (!usingPostgres()) return { skipped: true };
  const closed = await closeExpiredGhostRequests(now);
  const reminded = await remindGhostNonVoters(now);
  return { ...closed, ...reminded };
}

let started = false;
export function startGhostScheduler({ intervalMs = 15 * 60 * 1000 } = {}) {
  if (started) return;
  started = true;
  const tick = async () => {
    try {
      const out = await runGhostSchedulerTick(new Date());
      if (out.closed || out.reminded || out.held) {
        console.log(
          `[primus/ghost] tick closed=${out.closed || 0} reminded=${out.reminded || 0} held=${out.held || 0}`
        );
      }
    } catch (e) {
      console.warn(`[primus/ghost] tick failed: ${e.message}`);
    }
  };
  setTimeout(tick, 20_000);
  setInterval(tick, intervalMs);
}
