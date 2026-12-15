/**
 * Replay the owner's milkshake record with a real Filter 4 stub (seven dimensions,
 * each with a different quote). Scratch file store only.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.PRIMUS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "primus-milkshake-f4-"));
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
process.env.REQUIRE_AUTH = "false";
process.env.ANTHROPIC_API_KEY = `sk-${"ant"}-stub-local-only`;

const { TECH_SHIFT_DIMENSIONS } = await import("../lib/techShiftRisk.js");
const QUOTES = Object.fromEntries(
  TECH_SHIFT_DIMENSIONS.map((k, i) => [k, `Milkshake Filter 4 quote ${i + 1} for ${k}.`])
);
const URLS = TECH_SHIFT_DIMENSIONS.map((_, i) => `https://allowed.example/ms-f4-${i + 1}`);
function f4Json() {
  const dimensions = {};
  for (const [i, k] of TECH_SHIFT_DIMENSIONS.entries()) {
    dimensions[k] = { risk: "Low", reason: QUOTES[k], source_url: URLS[i], quote: QUOTES[k] };
  }
  return JSON.stringify({ dimensions, sources: URLS.map((url) => ({ title: url, url })) });
}
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  if (!String(url).includes("api.anthropic.com")) return origFetch(url, opts);
  const body = String(opts.body || "");
  let j = {};
  try {
    j = JSON.parse(body);
  } catch {
    j = {};
  }
  const blob = `${JSON.stringify(j.system || "")} ${JSON.stringify(j.messages || [])}`;
  const isF4json = /Return the seven dimensions|Return ONLY minified JSON/i.test(blob);
  const isF4 = /Survives Technology|structural obsolescence/i.test(blob);
  const text = isF4json ? f4Json() : isF4 ? `Filter 4 research. ${Object.values(QUOTES).join(" ")}` : JSON.stringify({ fields: [] });
  const search = Boolean(j.tools && JSON.stringify(j.tools).includes("web_search"));
  const content = [
    ...(search
      ? [{ type: "web_search_tool_result", content: URLS.map((u) => ({ type: "web_search_result", url: u, title: u })) }]
      : []),
    { type: "text", text },
  ];
  return new Response(
    JSON.stringify({
      content,
      stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1, server_tool_use: search ? { web_search_requests: 2 } : undefined },
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
};

const { initDb, createProposition, getPropositionById, updateProposition, markResearchRun } =
  await import("../lib/db.js");
const { handlePropositionById } = await import("../lib/propositionsApi.js");
const { mergeProposition } = await import("../lib/propositionFields.js");
await initDb();

const raw = JSON.parse(readFileSync("D:\\Primus-safety\\idea-records\\idea-record-milkshake-AFTER.json", "utf8"));
const src = mergeProposition(raw.proposition || raw);
const user = {
  department: src.submitterDepartment || "R&D",
  role: "NPD",
  email: src.createdByEmail || "tester@example.com",
};
function sendJson(res, status, body) {
  res.statusCode = status;
  res.body = body;
}
function pctOf(doc) {
  const g = doc?.goNoGo || {};
  const n = Number(g.output?.score?.pct ?? g.score?.pct);
  return Number.isFinite(n) ? n : null;
}
function f4CreditOf(doc) {
  return Number(doc?.goNoGo?.score?.byFilter?.f4?.credit ?? doc?.goNoGo?.output?.score?.byFilter?.f4?.credit ?? 0);
}

const row = await createProposition({
  createdByEmail: src.createdByEmail,
  submitterName: src.submitterName,
  submitterDepartment: src.submitterDepartment || "R&D",
});
const loaded = { ...src, id: row.id };
await updateProposition(row.id, loaded, { handler: "milkshake-f4-load", writer: "server", allowFilterReset: true });
if (loaded.researchFindings) await markResearchRun(row.id, loaded.researchFindings);
if (loaded.goNoGo) {
  await updateProposition(row.id, { goNoGo: { ...loaded.goNoGo, allowRulesetRescore: true } }, { handler: "milkshake-f4-seal", writer: "server" });
}
const before = await getPropositionById(row.id);
const beforePct = pctOf(before);
const beforeCredit = f4CreditOf(before);
console.log("BEFORE", { pct: beforePct, verdict: before.goNoGo?.classification, f4Credit: beforeCredit });

const payload = mergeProposition({ ...before, id: row.id });
payload.f1 = { ...before.f1, benchmark: `${before.f1?.benchmark || "Cavin's"} 170 ml` };
const t0 = Date.now();
const res = { statusCode: 0, body: null, end() {} };
await handlePropositionById(
  { method: "PUT", user, headers: {} },
  res,
  row.id,
  {
    readBody: async () => ({
      proposition: payload,
      forceResearch: true,
      forceReseal: true,
      confirmMissingSteps: false,
    }),
    sendJson,
    redactSecrets: (m) => m,
  }
);
const ms = Date.now() - t0;
const after = await getPropositionById(row.id);
const afterPct = pctOf(after);
const afterCredit = f4CreditOf(after);
const f4 = after.researchFindings?.f4 || {};
console.log("AFTER", {
  status: res.statusCode,
  pct: afterPct,
  verdict: after.goNoGo?.classification,
  f4Credit: afterCredit,
  techShiftFound: f4.techShiftFound === true,
  quotes: Object.fromEntries(
    TECH_SHIFT_DIMENSIONS.map((k) => [k, f4.assessments?.[k]?.raw?.quote || null])
  ),
  stubMs: ms,
});
if (!(afterPct > beforePct)) {
  throw new Error(`milkshake percent must rise from ${beforePct} after Filter 4 clears, got ${afterPct}`);
}
if (!(afterCredit > beforeCredit)) {
  throw new Error(`Filter 4 credit must rise from ${beforeCredit}, got ${afterCredit}`);
}
console.log("PASS replayMilkshakeFilter4Submit", { beforePct, afterPct, beforeCredit, afterCredit, stubMs: ms });
