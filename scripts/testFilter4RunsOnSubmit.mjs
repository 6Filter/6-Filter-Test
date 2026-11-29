/**
 * FA / FB — Filter 4 research must run on Submit even when the section is filled.
 *
 * The owner's zip (primus-supplied-files.zip) did not contain this file (re-extracted
 * 29 Nov). This is the test the advisor described: FA fails on 7db917d; FB passes.
 *
 * FA  Filter 4 section filled (AI-prefilled dimensions), a changed input, Submit:
 *     the filter4 step must run.
 * FB  Filter 4 emptied: it runs.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.PRIMUS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "primus-f4-submit-"));
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
process.env.REQUIRE_AUTH = "false";
process.env.ANTHROPIC_API_KEY = `sk-${"ant"}-stub-local-only`;

const { TECH_SHIFT_DIMENSIONS } = await import("../lib/techShiftRisk.js");
const { shouldRunStep, handEntered } = await import("../lib/researchProgress.js");
const { emptyPropositionDoc } = await import("../lib/propositionFields.js");
const { initDb, createProposition, updateProposition, getPropositionById } = await import("../lib/db.js");
const { handlePropositionById, handlePropositionDraft } = await import("../lib/propositionsApi.js");
await initDb();

const QUOTES = Object.fromEntries(
  TECH_SHIFT_DIMENSIONS.map((k, i) => [k, `Unique Filter 4 quote ${i + 1} for ${k} in Indian ambient dairy.`])
);
const URLS = TECH_SHIFT_DIMENSIONS.map((k, i) => `https://allowed.example/f4-${i + 1}`);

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

const filter4Calls = [];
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
  if (isF4) filter4Calls.push({ label: /json|Return the seven dimensions/i.test(blob) ? "filter4-json" : "filter4" });
  const text = isF4 && /Return the seven dimensions|Return ONLY minified JSON/i.test(blob) ? f4Json() : isF4 ? `Filter 4 research. ${Object.values(QUOTES).join(" ")}` : JSON.stringify({ fields: [] });
  const search = Boolean(j.tools && JSON.stringify(j.tools).includes("web_search"));
  const content = [
    ...(search
      ? [
          {
            type: "web_search_tool_result",
            content: URLS.map((u) => ({ type: "web_search_result", url: u, title: u })),
          },
        ]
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

function filledF4() {
  const dimensions = Object.fromEntries(
    TECH_SHIFT_DIMENSIONS.map((k) => [k, { risk: "Low", reason: "Filled by AI — format looks stable." }])
  );
  return { techShiftRisk: { dimensions, overallRisk: "Low" } };
}

function baseDoc(id, { emptyF4 = false } = {}) {
  const doc = emptyPropositionDoc(id);
  doc.submitterName = "Filter 4 Submit Tester";
  doc.submitterDepartment = "R&D";
  doc.name = emptyF4 ? "Empty F4 serum" : "Filled F4 serum";
  doc.category = "Hair oils";
  doc.division = "Personal Care";
  doc.ideaDescription = "Cooling herbal scalp serum used to prove Filter 4 still runs on Submit.";
  doc.screeningDifficulty = 1;
  doc.f1 = {
    declaredAttribute: "softness",
    benchmark: "Brand Soft Serum 100 ml",
    declaredGap: 2.5,
    gapDerivation: "lasts longer than the named serum on the 10-point scale",
    parityExceptions: "same fragrance family as the named serum",
    growthRoute: "penetration",
    growthArgument: "more households buying a second pack of scalp serum each month",
  };
  doc.f2 = { cogsAtScale: 40, netMarginAtScale: 55, gstRatePct: 18, grammage: "100 ml" };
  doc.f3 = {
    volumeLossJustification: "Shelf price is held flat for five years including inflation so volume loss stays inside 10%.",
  };
  doc.f4 = emptyF4 ? { techShiftRisk: { dimensions: null, overallRisk: "" } } : filledF4();
  return doc;
}

async function submitChanged(emptyF4) {
  filter4Calls.length = 0;
  const row = await createProposition({ submitterDepartment: "R&D" });
  const doc = baseDoc(row.id, { emptyF4 });
  await call(handlePropositionDraft, "POST", row.id, { proposition: doc });
  await updateProposition(row.id, doc, { handler: "f4-submit-seed", writer: "server", allowFilterReset: true });
  const changed = {
    ...doc,
    f1: { ...doc.f1, benchmark: "Dove Scalp Serum 100 ml" },
  };
  const res = await call(handlePropositionById, "PUT", row.id, {
    proposition: changed,
    forceResearch: true,
    forceReseal: true,
    confirmMissingSteps: false,
  });
  const stored = await getPropositionById(row.id);
  const f4 = stored?.researchFindings?.f4 || {};
  const assessments = f4.assessments && typeof f4.assessments === "object" ? f4.assessments : {};
  const ran = f4.techShiftFound === true || Object.keys(assessments).length >= 7;
  return {
    res,
    ran,
    techShiftFound: f4.techShiftFound === true,
    assessmentKeys: Object.keys(assessments),
    calls: [...filter4Calls],
    doc,
    stored,
  };
}

const filled = baseDoc("probe");
console.log("DIAG", {
  handEnteredF4: handEntered(filled, "F4"),
  shouldRunFilledFresh: shouldRunStep(filled, "f4", { forceFresh: true }),
  shouldRunFilled: shouldRunStep(filled, "f4", { forceFresh: false }),
});

const fa = await submitChanged(false);
console.log("FA", {
  status: fa.res.statusCode,
  ran: fa.ran,
  techShiftFound: fa.techShiftFound,
  assessmentKeys: fa.assessmentKeys,
});
assert.equal(fa.res.statusCode, 200, fa.res.body?.error || "FA submit failed");
assert.equal(
  fa.ran,
  true,
  "FA: Filter 4 section filled, a changed input, Submit — the filter4 step must run"
);
console.log("PASS  FA  Filter 4 section filled, a changed input, Submit: the filter4 step ran");

const fb = await submitChanged(true);
console.log("FB", {
  status: fb.res.statusCode,
  ran: fb.ran,
  techShiftFound: fb.techShiftFound,
  assessmentKeys: fb.assessmentKeys,
});
assert.equal(fb.res.statusCode, 200, fb.res.body?.error || "FB submit failed");
assert.equal(fb.ran, true, "FB: Filter 4 emptied — it must run");
console.log("PASS  FB  Filter 4 emptied: it runs");

console.log("PASS testFilter4RunsOnSubmit");
