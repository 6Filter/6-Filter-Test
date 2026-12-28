/**
 * A what-if draft is scored with the skill calculator, leaves the saved idea alone,
 * and can be discarded. Saving as a resubmission is a separate click.
 */
import assert from "node:assert/strict";

const url = process.env.TEST_DATABASE_URL || "";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.log("SKIP testWhatIfSandbox — set a local TEST_DATABASE_URL");
  process.exit(0);
}
process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret";
const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
const suite = await openSuiteDatabase(url);
process.env.DATABASE_URL = suite.url;
process.env.PRIMUS_SCHEMA = suite.name;

const { initDb, query } = await import("../lib/db.js");
const { callSkillTool, handleIdeaDraft, listSkillIdeasForWeb } = await import("../lib/skillScreenings.js");
const { calcSixFilter, calculatorInputFromForm } = await import("../lib/sixFilterCalc.js");

const owner = { id: "owner", name: "Owner Ow", email: "owner@t.test", role: "BM", team: "R&D" };
const inputs = {
  "Proposition name": "Draft oil",
  Division: "Personal Care",
  Category: "Hair oils",
  Benchmark: "Dabur",
  "Declared gap (points, floor 2)": "3",
  "Functional core stability": "Stable format",
  "COGS (Rs/unit at scale)": "5",
  "Net margin % at scale": "52",
  "GST rate %": "18",
  "MRP after tax (Rs)": "20",
  "Your name": "Typed Name",
  "Select your team": "Sales",
  "Trade / channel deductions % of ex-GST value": "30",
  "Net realisation per unit (Rs, company revenue - not MRP)": "11.5",
  "Channel route": "All channels",
  "Method B - outlet universe": "1000000",
  "Method B - % category-relevant outlets": "60",
  "Method B - listing %": "50",
  "Method B - productive outlets": "250000",
  "Method B - units per outlet per month": "40",
};
const scores = Object.fromEntries([14, 14, 14, 14, 16].map((s, i) => [`f${i + 1}`, { score: s, reason: `r${i + 1}` }]));

try {
  await initDb();
  await query(`INSERT INTO users (id,name,email,role,team) VALUES ($1,$2,$3,$4,$5)`, [owner.id, owner.name, owner.email, owner.role, owner.team]);
  await query(`INSERT INTO org_roster (email,name,team,org_role,reports_to_email) VALUES ($1,$2,$3,$4,$5)`, [owner.email, owner.name, owner.team, "MEMBER", null]);

  const saved = await callSkillTool(owner, "submit_idea", {
    proposition: "Draft oil",
    division: "Personal Care",
    inputValues: inputs,
    scores,
    total: 72,
    verdict: "GO",
    skillVersion: "t1",
    fundamentals: { f4: [3, 3, 3, 3, 2], categoryGrowth: 3 },
  });

  const changed = { ...inputs, "Your name": "Someone Else", "Select your team": "Finance", "Declared gap (points, floor 2)": "1", "Functional core stability": "Changed by the draft" };
  const draft = await handleIdeaDraft(owner, { ideaId: saved.ideaId, action: "save", inputValues: changed });
  assert.equal(draft.draft.inputs["Your name"], owner.name);
  assert.equal(draft.draft.inputs["Select your team"], owner.team);
  assert.equal(draft.identity.name, owner.name);
  assert.equal(draft.identity.team, owner.team);
  assert.ok(draft.fixedFields.includes("Your name"));
  assert.ok(draft.fixedFields.includes("Select your team"));
  const expected = calcSixFilter(calculatorInputFromForm({ ...changed, "Functional core stability": "Stable format" }));
  assert.equal(draft.draft.result.calculator.fingerprint, expected.fingerprint);
  assert.equal(draft.draft.result.calculator.caps.F1_max, expected.caps.F1_max);
  assert.equal(draft.draft.inputs["Functional core stability"], "Stable format");
  assert.ok(draft.draft.changed.includes("Declared gap (points, floor 2)"));
  assert.ok(draft.draft.result.total <= 72);
  assert.equal(draft.draft.result.filterScores[3], 14);

  const idea = await query(`SELECT current_version FROM sf_idea WHERE id = $1`, [saved.ideaId]);
  assert.equal(Number(idea[0].current_version), 1);
  const versions = await query(`SELECT COUNT(*)::int AS n FROM sf_idea_version WHERE idea_id = $1`, [saved.ideaId]);
  assert.equal(versions[0].n, 1);
  const row = (await listSkillIdeasForWeb(owner)).find((r) => r.ideaId === saved.ideaId);
  assert.equal(row.total, 72);
  assert.equal(row.resubmissions, 0);

  const { createHash } = await import("node:crypto");
  const shared = { id: "shared", name: "Shared Account", email: "shared@t.test", role: "BM", team: "Sales" };
  await query(
    `INSERT INTO sf_identity_session (token_hash, account_email, verified_email, verified_name, verified_team, expires_at)
     VALUES ($1,$2,$3,$4,$5, NOW() + INTERVAL '1 hour')`,
    [createHash("sha256").update("draft-token").digest("hex"), shared.email, owner.email, owner.name, owner.team]
  );
  const viaToken = await callSkillTool(shared, "idea_draft", { identityToken: "draft-token", ideaId: saved.ideaId, action: "save", inputValues: changed });
  assert.equal(viaToken.identity.name, owner.name);
  assert.equal(viaToken.draft.inputs["Your name"], owner.name);
  assert.equal(viaToken.draft.inputs["Select your team"], owner.team);
  assert.equal(viaToken.draft.result.calculator.fingerprint, expected.fingerprint);

  const gone = await handleIdeaDraft(owner, { ideaId: saved.ideaId, action: "discard" });
  assert.equal(gone.draft, null);
  const left = await query(`SELECT COUNT(*)::int AS n FROM sf_idea_draft WHERE idea_id = $1`, [saved.ideaId]);
  assert.equal(left[0].n, 0);
  const again = (await listSkillIdeasForWeb(owner)).find((r) => r.ideaId === saved.ideaId);
  assert.equal(again.resubmissions, 0);
  assert.equal(again.total, 72);

  await handleIdeaDraft(owner, { ideaId: saved.ideaId, action: "save", inputValues: changed });
  const resubmitted = await handleIdeaDraft(owner, {
    ideaId: saved.ideaId,
    action: "submit",
    changeNotes: { "Declared gap (points, floor 2)": "The declared gap was revised after testing." },
  });
  assert.equal(resubmitted.savedAsResubmission, true);
  const v2 = await query(`SELECT input_json FROM sf_idea_version WHERE idea_id = $1 AND version = 2`, [saved.ideaId]);
  assert.equal(JSON.parse(v2[0].input_json)["Your name"], owner.name);

  console.log("ok testWhatIfSandbox");
} finally {
  await suite.drop();
}
