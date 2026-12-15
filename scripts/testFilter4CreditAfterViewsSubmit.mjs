/**
 * Milkshake-shaped Submit: views in f4.userInputs, no f4.techShiftRisk, client
 * baseVersion (as the live form sends). After forceResearch Submit, research
 * ratings must land on f4.techShiftRisk and the seal must not stay F4_NOT_RUN.
 *
 * Fails on 823090f when persistAutoFilledFields reuses the client's stale
 * baseVersion and the server writer is demoted to client (techShiftRisk skipped)
 * while autofillStatus still records "filled".
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.PRIMUS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "primus-f4-credit-views-"));
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
process.env.REQUIRE_AUTH = "false";
process.env.ANTHROPIC_API_KEY = `sk-${"ant"}-stub-local-only`;

const { TECH_SHIFT_DIMENSIONS, isTechShiftRiskUnfilled } = await import("../lib/techShiftRisk.js");
const { emptyPropositionDoc } = await import("../lib/propositionFields.js");
const { initDb, createProposition, updateProposition, getPropositionById } = await import("../lib/db.js");
const { handlePropositionById, handlePropositionDraft } = await import("../lib/propositionsApi.js");
await initDb();

const QUOTES = Object.fromEntries(
  TECH_SHIFT_DIMENSIONS.map((k, i) => [k, `Unique Filter 4 quote ${i + 1} for ${k} in Indian ambient dairy.`])
);
const URLS = TECH_SHIFT_DIMENSIONS.map((k, i) => `https://allowed.example/f4-credit-${i + 1}`);

function f4Json() {
  const dimensions = {};
  for (const [i, k] of TECH_SHIFT_DIMENSIONS.entries()) {
    dimensions[k] = {
      risk: "Low",
      reason: QUOTES[k],
      source_url: URLS[i],
      quote: QUOTES[k],
    };
  }
  return JSON.stringify({
    dimensions,
    sources: URLS.map((url) => ({ title: url, url })),
  });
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
  const blob = `${JSON.stringify(j.system || "")} ${JSON.stringify(j.messages || [])} ${body}`;
  const isF4 = /Survives Technology|filter4|seven dimensions|structural obsolescence/i.test(blob);
  const text =
    isF4 && /Return the seven dimensions|Return ONLY minified JSON/i.test(blob)
      ? f4Json()
      : isF4
        ? `Filter 4 research. ${Object.values(QUOTES).join(" ")}`
        : JSON.stringify({ fields: [] });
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
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        server_tool_use: search ? { web_search_requests: 2 } : undefined,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
};

const user = { department: "R&D", role: "NPD", email: "tester@example.com" };
function sendJson(res, status, body) {
  res.statusCode = status;
  res.body = body;
}
async function call(handler, method, id, body) {
  const res = { statusCode: 0, body: null, end() {} };
  await handler(
    { method, user, headers: {} },
    res,
    id,
    { readBody: async () => body, sendJson, redactSecrets: (m) => m }
  );
  return res;
}

function milkshakeShapedDoc(id) {
  const doc = emptyPropositionDoc(id);
  doc.submitterName = "Filter 4 Credit Tester";
  doc.submitterDepartment = "R&D";
  doc.name = "Views-only Filter 4 ambient dairy drink";
  doc.category = "Milkshake";
  doc.division = "Ambient Dairy";
  doc.ideaDescription = "No-added-sugar ambient dairy drink used to prove Filter 4 ratings persist after Submit.";
  doc.screeningDifficulty = 1;
  doc.f1 = {
    declaredAttribute: "No Added Sugar",
    benchmark: "Brand Thick Milkshake 180 ml",
    declaredGap: 3,
    gapDerivation: "first-mover no-added-sugar claim in tetra milkshake",
    parityExceptions: "same calcium claim as the named milkshake",
    growthRoute: "new-market",
    growthArgument: "households buying a healthier milkshake for the first time",
  };
  doc.f2 = { cogsAtScale: 17.73, netMarginAtScale: 40, gstRatePct: 5, grammage: "100g", mrpInr: 50 };
  doc.f3 = {
    volumeLossJustification: "Shelf price stays flat for five years including inflation so volume loss stays inside 10%.",
  };
  // Live milkshake shape: person views in userInputs, no techShiftRisk shell on the row.
  doc.f4 = {
    forumVerdict: "",
    verdictNote: "",
    userInputs: Object.fromEntries(
      TECH_SHIFT_DIMENSIONS.map((k) => [
        k,
        { rating: "", pov: `My view on ${k} for this ambient dairy drink format.`, at: "2026-11-30T04:00:00.000Z" },
      ])
    ),
  };
  doc.f5 = {
    householdsReachedY3Mn: 8.5,
    trialRatePct: 3.5,
    repeatConversionPct: 28,
    purchaseFrequencyYr: 6,
    avgPackValueInr: 25,
  };
  return doc;
}

const row = await createProposition({ submitterDepartment: "R&D" });
const doc = milkshakeShapedDoc(row.id);
await call(handlePropositionDraft, "POST", row.id, { proposition: doc });
await updateProposition(row.id, doc, { handler: "f4-credit-seed", writer: "server", allowFilterReset: true });
const seeded = await getPropositionById(row.id);
assert.equal(isTechShiftRiskUnfilled(seeded.f4?.techShiftRisk), true, "seed must have no techShiftRisk");

// Live form always sends baseVersion = version at click time. Research bumps version
// before auto-fill; a stale baseVersion must not block the server-owned fill.
const clickVersion = Number(seeded.version) || 1;
const changed = {
  ...doc,
  version: clickVersion,
  baseVersion: clickVersion,
  f1: { ...doc.f1, gapDerivation: `${doc.f1.gapDerivation} revised` },
  f4: doc.f4,
};

const res = await call(handlePropositionById, "PUT", row.id, {
  proposition: changed,
  forceResearch: true,
  forceReseal: true,
  confirmMissingSteps: false,
  provider: "claude",
});
assert.equal(res.statusCode, 200, res.body?.error || "Submit failed");

const sealed = await getPropositionById(row.id);
const autofill = sealed.researchFindings?.autofillStatus?.["f4.techShiftRisk"];
const reasons = sealed.goNoGo?.output?.filters?.f4?.items?.[0]?.reasons || [];
const credit = sealed.goNoGo?.score?.byFilter?.f4?.credit;

console.log("DIAG", {
  autofill,
  hasTechShiftRisk: !isTechShiftRiskUnfilled(sealed.f4?.techShiftRisk),
  dimCount: Object.keys(sealed.f4?.techShiftRisk?.dimensions || {}).length,
  credit,
  reasons,
  pct: sealed.goNoGo?.score?.pct,
});

assert.equal(
  autofill?.status,
  "filled",
  "auto-fill must record filled when research returned dimensions"
);
assert.equal(
  isTechShiftRiskUnfilled(sealed.f4?.techShiftRisk),
  false,
  "f4.techShiftRisk must be persisted after Submit (live milkshake bug: autofill said filled but field missing)"
);
assert.equal(
  Object.keys(sealed.f4.techShiftRisk.dimensions || {}).length,
  7,
  "all seven dimensions must be stored"
);
// Person views must survive the research fill.
for (const key of TECH_SHIFT_DIMENSIONS) {
  assert.equal(
    String(sealed.f4.userInputs?.[key]?.pov || "").includes(key),
    true,
    `userInputs.${key}.pov must be kept`
  );
}
assert.ok(
  !reasons.includes("F4_NOT_RUN"),
  `sealed Filter 4 must not stay F4_NOT_RUN after research; got ${JSON.stringify(reasons)}`
);
assert.ok(
  Number(credit) > 0,
  `Filter 4 must earn credit after research ratings land; got credit=${credit}`
);

console.log("PASS testFilter4CreditAfterViewsSubmit");
