/**
 * Load the owner's milkshake record into a scratch file store, Submit after a
 * net-margin change and after a Filter 4 view change. No live database.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.PRIMUS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "primus-milkshake-"));
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
process.env.REQUIRE_AUTH = "false";
process.env.ANTHROPIC_API_KEY = `sk-${"ant"}-stub-local-only`;

const { initDb, createProposition, getPropositionById, updateProposition, markResearchRun } =
  await import("../lib/db.js");
const { handlePropositionById } = await import("../lib/propositionsApi.js");
const { mergeProposition } = await import("../lib/propositionFields.js");
const { planResearch } = await import("../lib/researchProgress.js");
const { evaluationStatus } = await import("../lib/evaluationStatus.js");
const { lockedFloorForProposition } = await import("../lib/divisionMargin.js");
await initDb();

const raw = JSON.parse(
  readFileSync("D:\\Primus-safety\\idea-records\\idea-record-milkshake-AFTER.json", "utf8")
);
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
async function call(id, body) {
  const res = { statusCode: 0, body: null, end() {} };
  await handlePropositionById(
    { method: "PUT", user, headers: {} },
    res,
    id,
    { readBody: async () => body, sendJson, redactSecrets: (m) => m }
  );
  return res;
}
function pctOf(doc) {
  const g = doc?.goNoGo || {};
  const n = Number(g.output?.score?.pct ?? g.score?.pct);
  return Number.isFinite(n) ? n : null;
}

const row = await createProposition({
  createdByEmail: src.createdByEmail,
  submitterName: src.submitterName,
  submitterDepartment: src.submitterDepartment || "R&D",
});
const loaded = { ...src, id: row.id };
await updateProposition(row.id, loaded, {
  handler: "milkshake-load",
  writer: "server",
  allowFilterReset: true,
});
if (loaded.researchFindings) await markResearchRun(row.id, loaded.researchFindings);
if (loaded.goNoGo) {
  await updateProposition(
    row.id,
    { goNoGo: { ...loaded.goNoGo, allowRulesetRescore: true } },
    { handler: "milkshake-seal", writer: "server" }
  );
}

const opened = await getPropositionById(row.id);
const plan = planResearch(opened);
const evalSt = evaluationStatus(opened);
const floor = lockedFloorForProposition(opened);
const trigger = {
  commit: process.env.PROOF_COMMIT || "unknown",
  research_run_at: opened.researchRunAt || null,
  researchState: plan.researchState,
  stepsExpected: opened.researchFindings?.stepsExpected,
  stepsDone: opened.researchFindings?.stepsDone,
  stepsFailed: opened.researchFindings?.stepsFailed,
  evaluationState: evalSt.state,
  evaluationMissing: (evalSt.missing || []).map((m) => m.step || m.label),
  gstRatePct: opened.f2?.gstRatePct,
  mrpInr: opened.f2?.mrpInr,
  mrpOverride: opened.f2?.mrpOverride,
  evidence: opened.f1?.evidenceSourceDate || opened.f1?.evidenceSourceFile || null,
  netMarginAtScale: opened.f2?.netMarginAtScale,
  division: opened.division,
  divisionFloor: floor,
  sealedPct: pctOf(opened),
  sealedVerdict: opened.goNoGo?.classification || opened.goNoGo?.output?.classification,
  f4Credit: opened.goNoGo?.score?.byFilter?.f4?.credit ?? opened.goNoGo?.output?.score?.byFilter?.f4?.credit,
};
console.log("MILKSHAKE_TRIGGER", JSON.stringify(trigger, null, 2));

async function submit(label, patch) {
  const payload = mergeProposition({ ...opened, ...patch, id: row.id });
  if (patch.f2) payload.f2 = { ...opened.f2, ...patch.f2 };
  if (patch.f4) payload.f4 = { ...opened.f4, ...patch.f4 };
  const res = await call(row.id, {
    proposition: payload,
    forceResearch: false,
    forceReseal: true,
    confirmMissingSteps: false,
  });
  const stored = await getPropositionById(row.id);
  const out = {
    label,
    status: res.statusCode,
    needsConfirm: Boolean(res.body?.needsConfirm),
    pagePct: Number(res.body?.proposition?.goNoGo?.output?.score?.pct ?? res.body?.proposition?.goNoGo?.score?.pct ?? res.body?.goNoGo?.score?.pct),
    pageVerdict: res.body?.proposition?.goNoGo?.classification || res.body?.goNoGo?.classification,
    dbPct: pctOf(stored),
    dbVerdict: stored.goNoGo?.classification,
    dbMargin: stored.f2?.netMarginAtScale,
  };
  console.log("SUBMIT", JSON.stringify(out));
  return out;
}

const wouldFreeze =
  plan.researchState === "incomplete" && Boolean(opened.researchRunAt);
console.log("WOULD_HIT_NEEDSCONFIRM_ON_7db917d", wouldFreeze);

const marginBefore = Number(opened.f2?.netMarginAtScale);
const marginAfter = marginBefore >= 50 ? marginBefore + 10 : 55;
await submit("net-margin", { f2: { ...opened.f2, netMarginAtScale: marginAfter } });

const reason =
  opened.f4?.techShiftRisk?.dimensions?.functionalCoreStability?.reason ||
  "tetra-pack ready-to-drink format remains the scalable ambient milkshake format in India.";
const views = { ...(opened.f4?.userInputs || {}) };
for (const key of Object.keys(opened.f4?.techShiftRisk?.dimensions || views)) {
  const dim = opened.f4?.techShiftRisk?.dimensions?.[key];
  views[key] = {
    ...(views[key] || {}),
    pov: dim?.reason || views[key]?.pov || reason,
    rating: dim?.risk || views[key]?.rating || "",
  };
}
await submit("f4-view-match", {
  f4: {
    ...opened.f4,
    userInputs: views,
    f4MitigationResponses: Object.fromEntries(
      Object.entries(views).map(([k, v]) => [k, v.pov])
    ),
  },
});

const variantRow = await createProposition({
  createdByEmail: src.createdByEmail,
  submitterName: src.submitterName,
  submitterDepartment: src.submitterDepartment || "R&D",
});
const findings = { ...(src.researchFindings || {}) };
const expected = Array.isArray(findings.stepsExpected) ? [...findings.stepsExpected] : ["F1", "F2", "F3", "F4"];
const done = (Array.isArray(findings.stepsDone) ? findings.stepsDone : []).filter((s) => s !== "F3" && s !== "f3");
const incompleteSrc = {
  ...src,
  id: variantRow.id,
  researchFindings: { ...findings, stepsExpected: expected, stepsDone: done, stepsFailed: [] },
};
await updateProposition(variantRow.id, incompleteSrc, {
  handler: "milkshake-incomplete",
  writer: "server",
  allowFilterReset: true,
});
if (src.researchFindings) await markResearchRun(variantRow.id, src.researchFindings);
if (incompleteSrc.researchFindings) await markResearchRun(variantRow.id, incompleteSrc.researchFindings);
if (incompleteSrc.goNoGo) {
  await updateProposition(
    variantRow.id,
    { goNoGo: { ...incompleteSrc.goNoGo, allowRulesetRescore: true } },
    { handler: "milkshake-incomplete-seal", writer: "server" }
  );
}
const incompleteOpened = await getPropositionById(variantRow.id);
const incompletePlan = planResearch(incompleteOpened);
console.log("INCOMPLETE_VARIANT", JSON.stringify({
  researchState: incompletePlan.researchState,
  research_run_at: incompleteOpened.researchRunAt || null,
  stepsExpected: incompleteOpened.researchFindings?.stepsExpected,
  stepsDone: incompleteOpened.researchFindings?.stepsDone,
  stepsFailed: incompleteOpened.researchFindings?.stepsFailed,
  sealedPct: pctOf(incompleteOpened),
  sealedVerdict: incompleteOpened.goNoGo?.classification,
}));

async function submitVariant(label, patch) {
  const payload = mergeProposition({ ...incompleteOpened, ...patch, id: variantRow.id });
  if (patch.f2) payload.f2 = { ...incompleteOpened.f2, ...patch.f2 };
  if (patch.f4) payload.f4 = { ...incompleteOpened.f4, ...patch.f4 };
  const res = await call(variantRow.id, {
    proposition: payload,
    forceResearch: false,
    forceReseal: true,
    confirmMissingSteps: false,
  });
  const stored = await getPropositionById(variantRow.id);
  const out = {
    label,
    status: res.statusCode,
    needsConfirm: Boolean(res.body?.needsConfirm),
    pagePct: Number(res.body?.proposition?.goNoGo?.output?.score?.pct ?? res.body?.proposition?.goNoGo?.score?.pct ?? res.body?.goNoGo?.score?.pct),
    pageVerdict: res.body?.proposition?.goNoGo?.classification || res.body?.goNoGo?.classification,
    dbPct: pctOf(stored),
    dbVerdict: stored.goNoGo?.classification,
    dbMargin: stored.f2?.netMarginAtScale,
    f4Credit: stored.goNoGo?.score?.byFilter?.f4?.credit ?? stored.goNoGo?.output?.score?.byFilter?.f4?.credit,
  };
  console.log("SUBMIT_INCOMPLETE_VARIANT", JSON.stringify(out));
  return out;
}

await submitVariant("incomplete-net-margin", {
  f2: { ...incompleteOpened.f2, netMarginAtScale: 10 },
});
await submitVariant("incomplete-f4-view-match", {
  f4: {
    ...incompleteOpened.f4,
    userInputs: views,
    f4MitigationResponses: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.pov])),
  },
});

writeFileSync(
  path.join(process.env.PRIMUS_DATA_DIR, "milkshake-replay.json"),
  JSON.stringify({ trigger, commit: trigger.commit }, null, 2)
);
console.log("DONE scratch=", process.env.PRIMUS_DATA_DIR);
