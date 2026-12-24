/**
 * Side-by-side compare reads two stored versions. Totals match the records.
 * A person who cannot see the idea cannot compare it. Scratch Postgres only.
 */
import assert from "node:assert/strict";

const url = process.env.TEST_DATABASE_URL || "";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.log("SKIP testVersionCompare — set a local TEST_DATABASE_URL");
  process.exit(0);
}
process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret";
const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
const suite = await openSuiteDatabase(url);
process.env.DATABASE_URL = suite.url;
process.env.PRIMUS_SCHEMA = suite.name;

const { initDb, query } = await import("../lib/db.js");
const { callSkillTool, compareSkillIdeaVersions, listSkillIdeasForWeb } = await import("../lib/skillScreenings.js");
const { handleSkillIdeas } = await import("../lib/skillIdeasApi.js");

const U = (id, name, role, team) => ({ id, name, email: `${id}@t.test`, role, team });
const users = {
  owner: U("owner", "Owner Ow", "BM", "R&D"),
  peer: U("peer", "Peer Pe", "BM", "CIA"),
  lead: U("lead", "Lead Le", "BM", "R&D"),
  admin: U("admin", "Admin Ad", "ADMIN", "CIA"),
};
const sc = (a, b, c, d, e) => Object.fromEntries([a, b, c, d, e].map((s, i) => [`f${i + 1}`, { score: s, reason: `r${i + 1}` }]));
const payload = (o = {}) => ({
  proposition: "Compare oil",
  division: "Personal Care",
  inputValues: {
    "Proposition name": "Compare oil",
    Division: "Personal Care",
    Category: "Hair oils",
    Benchmark: "Dabur",
    "Declared gap (points, floor 2)": "2",
    "COGS (Rs/unit at scale)": "5.5",
  },
  scores: sc(8, 8, 8, 12, 12),
  total: 48,
  verdict: "WATCH",
  biggestGap: "F1",
  skillVersion: "t1",
  ...o,
});

function mockRes() {
  const o = { statusCode: 200, body: null };
  const res = {
    o,
    get statusCode() { return o.statusCode; },
    set statusCode(code) { o.statusCode = code; },
    status(code) { o.statusCode = code; return this; },
    setHeader() {},
    end(text) { o.body = text ? JSON.parse(text) : null; },
  };
  return res;
}

try {
  await initDb();
  for (const u of Object.values(users)) {
    await query(`INSERT INTO users (id,name,email,role,team) VALUES ($1,$2,$3,$4,$5)`, [u.id, u.name, u.email, u.role, u.team]);
  }
  await query(`INSERT INTO org_roster (email,name,team,org_role,reports_to_email) VALUES
    ('lead@t.test','Lead Le','R&D','TEAM_LEAD',null),
    ('owner@t.test','Owner Ow','R&D','MEMBER','lead@t.test'),
    ('peer@t.test','Peer Pe','CIA','MEMBER',null)`);

  const v1 = await callSkillTool(users.owner, "submit_idea", payload());
  const notes = {
    "Declared gap (points, floor 2)": "Reformulated with a stronger menthol blend",
    "COGS (Rs/unit at scale)": "Cheaper coconut oil supplier at scale",
  };
  const v2 = await callSkillTool(users.owner, "submit_idea", payload({
    ideaId: v1.ideaId,
    inputValues: { ...payload().inputValues, "Declared gap (points, floor 2)": "3", "COGS (Rs/unit at scale)": "4.8" },
    changeNotes: notes,
    scores: sc(12, 10, 9, 12, 10),
    total: 53,
    verdict: "WATCH",
  }));
  assert.equal(v2.version, 2);

  const cmp = await compareSkillIdeaVersions(users.owner, v1.ideaId);
  assert.equal(cmp.left.version, 1);
  assert.equal(cmp.right.version, 2);
  assert.equal(cmp.left.total, 48);
  assert.equal(cmp.right.total, 53);
  assert.equal(cmp.scoreChange.total.from, 48);
  assert.equal(cmp.scoreChange.total.to, 53);
  assert.equal(cmp.left.filterScores[4], 12);
  assert.equal(cmp.right.filterScores[4], 10);
  const gap = cmp.fields.find((f) => f.field === "Declared gap (points, floor 2)");
  const cogs = cmp.fields.find((f) => f.field === "COGS (Rs/unit at scale)");
  const bench = cmp.fields.find((f) => f.field === "Benchmark");
  assert.equal(gap.changed, true);
  assert.equal(gap.reason, notes["Declared gap (points, floor 2)"]);
  assert.equal(cogs.changed, true);
  assert.equal(cogs.reason, notes["COGS (Rs/unit at scale)"]);
  assert.equal(bench.changed, false);
  assert.equal(bench.left, "Dabur");

  const stored = await query(`SELECT version, total FROM sf_idea_version WHERE idea_id = $1 ORDER BY version`, [v1.ideaId]);
  assert.equal(Number(stored[0].total), cmp.left.total);
  assert.equal(Number(stored[1].total), cmp.right.total);

  const leadCmp = await compareSkillIdeaVersions(users.lead, v1.ideaId);
  assert.equal(leadCmp.right.total, 53);
  const adminCmp = await compareSkillIdeaVersions(users.admin, v1.ideaId);
  assert.equal(adminCmp.left.total, 48);
  await assert.rejects(() => compareSkillIdeaVersions(users.peer, v1.ideaId), /not found/i);
  const visible = await listSkillIdeasForWeb(users.peer);
  assert.equal(visible.some((r) => r.ideaId === v1.ideaId), false);

  const res = mockRes();
  await handleSkillIdeas(
    { method: "GET", url: `/api/skill-ideas?id=${v1.ideaId}&compare=1`, user: users.owner },
    res
  );
  assert.equal(res.o.statusCode, 200);
  assert.equal(res.o.body.scoreChange.total.to, 53);
  assert.equal(res.o.body.fields.find((f) => f.field === "Benchmark").changed, false);

  const denied = mockRes();
  await handleSkillIdeas(
    { method: "GET", url: `/api/skill-ideas?id=${v1.ideaId}&compare=1`, user: users.peer },
    denied
  );
  assert.equal(denied.o.statusCode, 404);

  console.log("ok testVersionCompare");
} finally {
  await suite.drop();
}
