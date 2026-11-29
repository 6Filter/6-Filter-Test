/**
 * FIRST failing test on live 7db917d.
 *
 * Not research_run_at null (that is a draft; planResearch = "draft"; Submit reseals).
 * The freeze is: research_run_at SET, ledger INCOMPLETE, research hash UNCHANGED
 * (net margin / F4 views are not in researchHashFor), forceResearch false,
 * confirmMissingSteps false, forceReseal true (Form Submit).
 *
 * 7db917d handlePropositionById ~1374-1398 returns { proposition: opened, needsConfirm: true }
 * and the percent does not move. The fix skips that return when forceReseal is set.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.PRIMUS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "primus-incomplete-ledger-"));
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
process.env.REQUIRE_AUTH = "false";
process.env.ANTHROPIC_API_KEY = `sk-${"ant"}-stub-local-only`;

const { initDb, createProposition, getPropositionById, updateProposition, markResearchRun } =
  await import("../lib/db.js");
const { handlePropositionById, handlePropositionDraft } = await import("../lib/propositionsApi.js");
const { emptyPropositionDoc } = await import("../lib/propositionFields.js");
const { planResearch } = await import("../lib/researchProgress.js");
const { evaluationStatus } = await import("../lib/evaluationStatus.js");
const { TECH_SHIFT_DIMENSIONS } = await import("../lib/techShiftRisk.js");
const { computeAllAdvisoryChecks, computeGoNoGo, scoreAdvisoryChecks } = await import(
  "../lib/propositionScoring.js"
);
const { sealGoNoGoOutput } = await import("../lib/sealOutput.js");
await initDb();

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

const finding =
  "Whey protein isolate remains the dominant functional core for RTD protein drinks in India with enough words here to pass.";
const dims = Object.fromEntries(
  TECH_SHIFT_DIMENSIONS.map((k) => [k, { risk: "Low", reason: finding }])
);
const assessments = Object.fromEntries(
  TECH_SHIFT_DIMENSIONS.map((k) => [
    k,
    {
      status: "ok",
      searchUsed: true,
      raw: { rating: "Low", supported: true, quote: finding, reason: finding },
    },
  ])
);

function baseDoc(id, margin) {
  const doc = emptyPropositionDoc(id);
  doc.submitterName = "Incomplete Ledger Tester";
  doc.submitterDepartment = "R&D";
  doc.name = "Incomplete ledger serum";
  doc.category = "Hair oils";
  doc.division = "Personal Care";
  doc.ideaDescription = "Cooling herbal scalp serum used to prove the incomplete-ledger Submit freeze.";
  doc.screeningDifficulty = 2;
  doc.f1 = {
    declaredAttribute: "softness",
    benchmark: "Brand Soft Serum 100 ml",
    declaredGap: 2.5,
    gapDerivation: "lasts longer than the named serum on the 10-point scale",
    parityExceptions: "same fragrance family as the named serum",
    growthRoute: "penetration",
    growthArgument: "more households buying a second pack of scalp serum each month",
  };
  doc.f2 = { cogsAtScale: 40, netMarginAtScale: margin, gstRatePct: 18, grammage: "100 ml" };
  doc.f3 = {
    volumeLossJustification:
      "Shelf price is held flat for five years including inflation so volume loss stays inside 10%.",
  };
  doc.f4 = { techShiftRisk: { dimensions: dims, overallRisk: "Low" } };
  doc.researchFindings = {
    stepsExpected: ["F1", "F2", "F3", "F4"],
    stepsDone: ["F1", "F2", "F4"],
    // Empty failed list is required. Any failed expected step makes
    // planResearch return "failed", which never enters the freeze.
    stepsFailed: [],
    screeningDifficulty: 2,
    f1: {
      assessments: {
        benchmark: { status: "ok", raw: { relevance: "strong", source_url: "https://example.com/bench" } },
        derivation: { status: "ok", raw: { relevance: "adequate", source_url: "https://example.com/gap" } },
        argument: { status: "ok", raw: { relevance: "adequate", source_url: "https://example.com/growth" } },
        attributes: { status: "ok", raw: { relevance: "strong" } },
        route: { status: "ok", raw: { relevance: "strong" } },
      },
    },
    f3: { priceEventsFound: true, marginElasticityFound: true },
    f4: { assessments },
  };
  return doc;
}

function pctOf(body) {
  const g = body?.proposition?.goNoGo || body?.goNoGo || {};
  const n = Number(g.output?.score?.pct ?? g.score?.pct);
  return Number.isFinite(n) ? n : null;
}

const row = await createProposition({ submitterDepartment: "R&D" });
const low = baseDoc(row.id, 20);
await call(handlePropositionDraft, "POST", row.id, { proposition: low });
await updateProposition(row.id, low, { handler: "incomplete-ledger-seed", writer: "server", allowFilterReset: true });
// research_run_at is stamped only when every expected step is done or failed.
// Live leftover: a finished pass stamped it, then the ledger was rewritten with a hole.
const finishedFindings = {
  ...low.researchFindings,
  stepsDone: ["F1", "F2", "F3", "F4"],
  stepsFailed: [],
};
await markResearchRun(row.id, finishedFindings);
await markResearchRun(row.id, low.researchFindings);

const opened = await getPropositionById(row.id);
const plan = planResearch(opened);
const evalSt = evaluationStatus(opened);
console.log("TRIGGER_STATE", {
  research_run_at: opened.researchRunAt || null,
  researchState: plan.researchState,
  stepsExpected: opened.researchFindings?.stepsExpected,
  stepsDone: opened.researchFindings?.stepsDone,
  stepsFailed: opened.researchFindings?.stepsFailed,
  evaluationState: evalSt.state,
  evaluationMissing: (evalSt.missing || []).map((m) => m.step || m.label),
  gstRatePct: opened.f2?.gstRatePct,
  mrpInr: opened.f2?.mrpInr,
  evidence: opened.f1?.evidenceSourceDate || opened.f1?.evidenceSourceFile || null,
});
assert.equal(plan.researchState, "incomplete", "this test is the incomplete-ledger state, not a draft");
assert.ok(opened.researchRunAt, "research_run_at must be set");

const checks = await computeAllAdvisoryChecks(opened);
const liveScore = scoreAdvisoryChecks(checks);
const liveClass = computeGoNoGo(checks);
const seeded = sealGoNoGoOutput(
  {
    classification: liveClass,
    score: liveScore,
    hardLocked: false,
    allowRulesetRescore: true,
  },
  { advisoryChecks: checks, doc: opened }
);
await updateProposition(
  row.id,
  { goNoGo: seeded },
  { handler: "incomplete-ledger-seal", writer: "server" }
);
const sealed = await getPropositionById(row.id);
const beforePct = pctOf(sealed);
assert.ok(Number.isFinite(beforePct), `seed must seal a percent, got ${beforePct}`);
assert.equal(planResearch(sealed).researchState, "incomplete", "seed seal must not rewrite the ledger");

const raised = {
  ...sealed,
  f2: { ...sealed.f2, netMarginAtScale: 55 },
};
const second = await call(handlePropositionById, "PUT", row.id, {
  proposition: raised,
  forceResearch: false,
  forceReseal: true,
  confirmMissingSteps: false,
});
const afterPct = pctOf(second.body);
const stored = await getPropositionById(row.id);
const storedPct = Number(stored?.goNoGo?.output?.score?.pct ?? stored?.goNoGo?.score?.pct);

console.log("FINAL_LINE", JSON.stringify({
  beforePct,
  afterPct,
  storedPct,
  needsConfirm: Boolean(second.body?.needsConfirm),
  status: second.statusCode,
}));

assert.equal(second.statusCode, 200, second.body?.error || "second submit failed");
assert.notEqual(
  second.body?.needsConfirm,
  true,
  "7db917d freeze: handlePropositionById returned the old sealed idea (needsConfirm) instead of resealing"
);
assert.ok(Number.isFinite(afterPct), `second submit must seal a percent, got ${afterPct}`);
assert.ok(
  afterPct > beforePct,
  `raising net margin from 20% to 55% must raise the percent (${beforePct} → ${afterPct})`
);
assert.equal(storedPct, afterPct, "page must equal the database");
assert.equal(Number(stored?.f2?.netMarginAtScale), 55, "typed margin must persist");

console.log("PASS testIncompleteLedgerResubmitReseals", { beforePct, afterPct });
