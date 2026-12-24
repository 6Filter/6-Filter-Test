/**
 * verify_identity_code: leading zeros, specific errors, resend, and single use.
 * The form and the chat both call this same step. Scratch Postgres only.
 */
import assert from "node:assert/strict";

const url = process.env.TEST_DATABASE_URL || "";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.log("SKIP testIdentityCodeVerify — set a local TEST_DATABASE_URL");
  process.exit(0);
}
process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret";
process.env.LOGIN_CODE_SECRET ||= "test-login-code-secret";
process.env.SLACK_BOT_TOKEN = "xoxb-test";
const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
const suite = await openSuiteDatabase(url);
process.env.DATABASE_URL = suite.url;
process.env.PRIMUS_SCHEMA = suite.name;

const slackPosts = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (target, opts = {}) => {
  const u = String(target);
  const j = (o) => ({ ok: true, status: 200, headers: new Headers(), json: async () => o, text: async () => JSON.stringify(o) });
  if (u.includes("users.lookupByEmail")) return j({ ok: true, user: { id: "U_form", profile: { real_name: "Asha Rao" } } });
  if (u.includes("conversations.open")) return j({ ok: true, channel: { id: "D1" } });
  if (u.includes("chat.postMessage")) {
    slackPosts.push(JSON.parse(opts.body).text);
    return j({ ok: true });
  }
  return realFetch(target, opts);
};

const { initDb, query } = await import("../lib/db.js");
const { callSkillTool } = await import("../lib/skillScreenings.js");
const { hmacLoginCode } = await import("../lib/loginCodes.js");

try {
await initDb();
const account = { id: "form-host", name: "Claude Shared", email: "form-host@t.test", role: "BM", team: "CIA" };
await query(
  `INSERT INTO users (id, name, email, role, team) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
  [account.id, account.name, account.email, account.role, account.team]
);

const email = "asha.form@cavinkare.com";
const lastCode = () => {
  const match = String(slackPosts.at(-1) || "").match(/code is (\d{6})/);
  assert.ok(match, "Slack message carries a 6-digit code");
  return match[1];
};
const rejects = (p, re) => assert.rejects(p, re);

await callSkillTool(account, "request_identity_code", { email });
const first = lastCode();
await rejects(callSkillTool(account, "verify_identity_code", { email, code: "000000" }), /That code is wrong/);

await query(`UPDATE login_codes SET code_hmac = $2 WHERE lower(email) = $1`, [email, hmacLoginCode("012345")]);
const leading = await callSkillTool(account, "verify_identity_code", { email, code: " 012345 " });
assert.equal(leading.verified, true);
assert.equal(leading.name, "Asha Rao");
assert.ok(leading.identityToken);
await rejects(callSkillTool(account, "verify_identity_code", { email, code: "012345" }), /already used/);

await callSkillTool(account, "request_identity_code", { email });
const resent = lastCode();
assert.notEqual(resent, first);
await rejects(callSkillTool(account, "verify_identity_code", { email, code: first }), /wrong|already used|expired/);
await query(`UPDATE login_codes SET code_hmac = $2 WHERE lower(email) = $1`, [email, hmacLoginCode("012345")]);
const fromNumber = await callSkillTool(account, "verify_identity_code", { email, code: 12345 });
assert.equal(fromNumber.verified, true);

await callSkillTool(account, "request_identity_code", { email });
await query(`UPDATE login_codes SET expires_at = NOW() - INTERVAL '1 minute' WHERE lower(email) = $1`, [email]);
await rejects(callSkillTool(account, "verify_identity_code", { email, code: lastCode() }), /expired/);

await callSkillTool(account, "request_identity_code", { email });
const live = lastCode();
for (let i = 0; i < 5; i++) {
  await rejects(callSkillTool(account, "verify_identity_code", { email, code: "000000" }), /wrong|Too many attempts/);
}
await rejects(callSkillTool(account, "verify_identity_code", { email, code: live }), /Too many attempts/);

const chat = await callSkillTool(account, "request_identity_code", { email });
assert.equal(chat.sent, true);
const chatCode = lastCode();
const chatOk = await callSkillTool(account, "verify_identity_code", { email, code: chatCode });
assert.equal(chatOk.verified, true);
await rejects(callSkillTool(account, "verify_identity_code", { email, code: chatCode }), /already used/);

const home = await callSkillTool(account, "open_home", { identityToken: chatOk.identityToken });
assert.equal(home.__ui.view, "menu");
assert.equal(home.__ui.me.name, "Asha Rao");

console.log("PASS testIdentityCodeVerify");
} finally {
  await suite.drop();
}
