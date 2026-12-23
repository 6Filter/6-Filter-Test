/**
 * ChatGPT connector sign-in.
 * ChatGPT identifies itself with a client metadata URL and one of two callback URLs.
 * This server does not advertise issuer identification, so ChatGPT uses
 * https://chatgpt.com/connector/oauth/{callback_id}.
 */
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";

const testUrl = String(process.env.TEST_DATABASE_URL || "").trim();
if (!testUrl) {
  console.log("SKIP ChatGPT OAuth: TEST_DATABASE_URL not set");
  process.exit(process.env.REQUIRE_POSTGRES_TESTS === "1" ? 1 : 0);
}
if (!/(localhost|127\.0\.0\.1|\[::1\])/.test(testUrl)) {
  console.error("Refusing non-local TEST_DATABASE_URL.");
  process.exit(1);
}

const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
const suite = await openSuiteDatabase(testUrl);
process.env.DATABASE_URL = suite.url;
process.env.PRIMUS_SCHEMA = suite.name;
process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET = "chatgpt-oauth-session";
process.env.LOGIN_CODE_SECRET = "chatgpt-oauth-login";
process.env.SLACK_BOT_TOKEN = "xoxb-stub-local-only";
process.env.MCP_ENABLED = "true";

const slack = { dms: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const target = String(url);
  if (target.includes("slack.com/api/users.lookupByEmail")) {
    const email = new URL(target).searchParams.get("email");
    return new Response(JSON.stringify({ ok: true, user: { id: `U_${email.split("@")[0]}`, profile: { real_name: email, email } } }), { status: 200 });
  }
  if (target.includes("slack.com/api/conversations.open")) {
    const body = JSON.parse(opts.body || "{}");
    return new Response(JSON.stringify({ ok: true, channel: { id: `D_${body.users}` } }), { status: 200 });
  }
  if (target.includes("slack.com/api/chat.postMessage")) {
    slack.dms.push(JSON.parse(opts.body || "{}"));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (target === "https://chatgpt.com/oauth/client.json") {
    return new Response(JSON.stringify({
      client_id: target,
      client_name: "ChatGPT",
      redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      token_endpoint_auth_method: "none",
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  const callback = target.match(/^https:\/\/chatgpt\.com\/oauth\/([A-Za-z0-9_-]+)\/client\.json$/);
  if (callback) {
    return new Response(JSON.stringify({
      client_id: target,
      client_name: "ChatGPT",
      redirect_uris: [`https://chatgpt.com/connector/oauth/${callback[1]}`],
      token_endpoint_auth_method: "none",
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(url, opts);
};

const db = await import("../lib/db.js");
const { handleMcpHttp } = await import("../lib/mcpHttp.js");
await db.initDb();

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  [" + detail + "]" : ""}`);
  if (!ok) failed += 1;
};

function http({ method, url, body, headers = {} }) {
  const raw = body == null ? "" : typeof body === "string" ? body : JSON.stringify(body);
  const req = Object.assign(Readable.from(raw ? [Buffer.from(raw)] : []), {
    method,
    url,
    headers: { host: "127.0.0.1", "x-forwarded-proto": "http", "content-type": typeof body === "string" ? "application/x-www-form-urlencoded" : "application/json", ...headers },
    socket: { remoteAddress: "127.0.0.1" },
  });
  const o = { statusCode: 200, headers: {}, raw: "" };
  const res = {
    get statusCode() { return o.statusCode; },
    set statusCode(v) { o.statusCode = v; },
    setHeader(k, v) { o.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return o.headers[String(k).toLowerCase()]; },
    writeHead(s) { o.statusCode = s; return res; },
    write(c) { if (c != null) o.raw += Buffer.isBuffer(c) ? c.toString("utf8") : String(c); return true; },
    end(c) { if (c != null) o.raw += Buffer.isBuffer(c) ? c.toString("utf8") : String(c); },
  };
  return handleMcpHttp(req, res).then(() => o);
}

const member = await db.findOrCreateSlackUser({ email: "member.chatgpt@cavinkare.com", name: "Member Chatgpt", role: "BM", externalId: "U_chatgpt" });
process.env.MCP_ALLOWED_EMAILS = member.email;

const live = {
  host: "ck-6-filter-test-88wu.onrender.com",
  "x-forwarded-host": "ck-6-filter-test-88wu.onrender.com",
  "x-forwarded-proto": "https",
};
const discovered = JSON.parse((await http({ method: "GET", url: "/.well-known/oauth-authorization-server", headers: live })).raw || "{}");
const resource = JSON.parse((await http({ method: "GET", url: "/.well-known/oauth-protected-resource", headers: live })).raw || "{}");
const origin = "https://ck-6-filter-test-88wu.onrender.com";
check(
  "discovery stays on the live https origin",
  discovered.issuer === origin
    && discovered.authorization_endpoint === `${origin}/mcp/oauth/authorize`
    && discovered.token_endpoint === `${origin}/mcp/oauth/token`
    && discovered.registration_endpoint === `${origin}/mcp/oauth/register`
    && resource.resource === `${origin}/mcp`
    && resource.authorization_servers?.[0] === origin
);

const callbackId = "callback-probe";
const clientId = `https://chatgpt.com/oauth/${callbackId}/client.json`;
const redirectUri = `https://chatgpt.com/connector/oauth/${callbackId}`;
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const start = new URLSearchParams({
  response_type: "code",
  client_id: clientId,
  redirect_uri: redirectUri,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "chatgpt-state",
});

const page = await http({ method: "GET", url: `/mcp/oauth/authorize?${start}` });
check(
  "a ChatGPT authorize request shows the email sign-in page",
  page.statusCode === 200 && /name="email"/.test(page.raw) && /Slack Direct Message/.test(page.raw) && !/not valid/.test(page.raw),
  `HTTP ${page.statusCode}`
);

const stable = new URLSearchParams({
  response_type: "code",
  client_id: "https://chatgpt.com/oauth/client.json",
  redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "chatgpt-stable",
});
const stablePage = await http({ method: "GET", url: `/mcp/oauth/authorize?${stable}` });
check("the stable ChatGPT client also shows the email sign-in page", stablePage.statusCode === 200 && /name="email"/.test(stablePage.raw), `HTTP ${stablePage.statusCode}`);

const badRedirect = new URLSearchParams(start);
badRedirect.set("redirect_uri", "https://chatgpt.com/api/mcp/auth_callback");
badRedirect.set("state", "chatgpt-bad-redirect");
const refused = await http({ method: "GET", url: `/mcp/oauth/authorize?${badRedirect}` });
check(
  "a bad ChatGPT redirect URI shows the reason",
  refused.statusCode === 400 && /redirect URI not allowed/.test(refused.raw) && !refused.headers.location,
  `HTTP ${refused.statusCode}`
);

const noPkce = new URLSearchParams(start);
noPkce.delete("code_challenge");
noPkce.set("state", "chatgpt-no-pkce");
const pkcePage = await http({ method: "GET", url: `/mcp/oauth/authorize?${noPkce}` });
check("a ChatGPT request without PKCE shows the reason", pkcePage.statusCode === 400 && /missing PKCE/.test(pkcePage.raw), `HTTP ${pkcePage.statusCode}`);

const unknown = new URLSearchParams(start);
unknown.set("client_id", "https://evil.example/oauth/client.json");
unknown.set("state", "chatgpt-unknown");
const unknownPage = await http({ method: "GET", url: `/mcp/oauth/authorize?${unknown}` });
check("an unknown client id shows the reason", unknownPage.statusCode === 400 && /unknown client/.test(unknownPage.raw), `HTTP ${unknownPage.statusCode}`);

const expired = new URLSearchParams(start);
expired.set("state", "chatgpt-expired");
expired.set("code_challenge", createHash("sha256").update("expired-verifier").digest("base64url"));
const opened = await http({ method: "GET", url: `/mcp/oauth/authorize?${expired}` });
const expiredId = createHash("sha256").update(JSON.stringify([
  expired.get("client_id") || "",
  expired.get("redirect_uri") || "",
  expired.get("response_type") || "",
  expired.get("code_challenge") || "",
  expired.get("code_challenge_method") || "",
  expired.get("state") || "",
])).digest("hex");
await db.query(`UPDATE mcp_oauth_requests SET expires_at = NOW() - INTERVAL '1 minute' WHERE request_id = $1`, [expiredId]);
const expiredPage = await http({ method: "GET", url: `/mcp/oauth/authorize?${expired}` });
check(
  "an expired authorization request shows the reason",
  opened.statusCode === 200 && expiredPage.statusCode === 400 && /expired request/.test(expiredPage.raw),
  `open=${opened.statusCode} expired=${expiredPage.statusCode}`
);

await http({
  method: "POST",
  url: `/mcp/oauth/authorize?${start}`,
  body: `step=email&email=${encodeURIComponent(member.email)}`,
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
const slackCode = (slack.dms.at(-1)?.text || "").match(/\b(\d{6})\b/)?.[1] || "";
const signed = await http({
  method: "POST",
  url: `/mcp/oauth/authorize?${start}`,
  body: `step=code&email=${encodeURIComponent(member.email)}&code=${slackCode}`,
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
const location = String(signed.headers.location || "");
let returned = null;
try { returned = new URL(location); } catch { returned = null; }
const oauthCode = returned?.searchParams.get("code") || "";
check(
  "ChatGPT sign-in returns to the callback with the state",
  signed.statusCode === 302 && returned?.origin + returned?.pathname === redirectUri && returned?.searchParams.get("state") === "chatgpt-state" && Boolean(oauthCode),
  `HTTP ${signed.statusCode}`
);

const tokenBody = new URLSearchParams({
  grant_type: "authorization_code",
  code: oauthCode,
  client_id: clientId,
  redirect_uri: redirectUri,
  code_verifier: verifier,
}).toString();
const first = await http({
  method: "POST",
  url: "/mcp/oauth/token",
  body: tokenBody,
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
const second = await http({
  method: "POST",
  url: "/mcp/oauth/token",
  body: tokenBody,
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
const firstJson = JSON.parse(first.raw || "{}");
check("the first code exchange succeeds", first.statusCode === 200 && typeof firstJson.access_token === "string");
check("a reused code fails", second.statusCode === 400 && /invalid_grant/.test(second.raw) && !/"access_token"/.test(second.raw), `HTTP ${second.statusCode}`);

const reusedRequest = await http({ method: "GET", url: `/mcp/oauth/authorize?${start}` });
check("a finished authorization request cannot be used again", reusedRequest.statusCode === 400 && /request already used/.test(reusedRequest.raw), `HTTP ${reusedRequest.statusCode}`);

await suite.drop();
if (failed) {
  console.error(`\n${failed} ChatGPT OAuth check(s) failed`);
  process.exit(1);
}
console.log("\nChatGPT OAuth checks passed");
