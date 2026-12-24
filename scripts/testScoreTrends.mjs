/**
 * Trends use the same visible Logs rows. Band counts match those rows for the
 * same team and period. A person only sees ideas they are allowed to see.
 */
import assert from "node:assert/strict";

const url = process.env.TEST_DATABASE_URL || "";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.log("SKIP testScoreTrends — set a local TEST_DATABASE_URL");
  process.exit(0);
}
process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret";
const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
const suite = await openSuiteDatabase(url);
process.env.DATABASE_URL = suite.url;
process.env.PRIMUS_SCHEMA = suite.name;

const { initDb, query } = await import("../lib/db.js");
const { callSkillTool, listSkillIdeasForWeb } = await import("../lib/skillScreenings.js");
const { scoreTrends, BANDS } = await import("../lib/skillLogsView.js");

const U = (id, role, team) => ({ id, name: id, email: `${id}@t.test`, role, team });
const users = {
  owner: U("owner", "BM", "R&D"),
  peer: U("peer", "BM", "R&D"),
  other: U("other", "BM", "CIA"),
  lead: U("lead", "BM", "R&D"),
  admin: U("admin", "ADMIN", "CIA"),
};
const scores = (n) => Object.fromEntries([n, n, n, n, n].map((s, i) => [`f${i + 1}`, { score: Math.min(20, s), reason: "r" }]));

try {
  await initDb();
  for (const u of Object.values(users)) {
    await query(`INSERT INTO users (id,name,email,role,team) VALUES ($1,$2,$3,$4,$5)`, [u.id, u.name, u.email, u.role, u.team]);
  }
  await query(`INSERT INTO org_roster (email,name,team,org_role,reports_to_email) VALUES
    ('lead@t.test','lead','R&D','TEAM_LEAD',null),
    ('owner@t.test','owner','R&D','MEMBER','lead@t.test'),
    ('peer@t.test','peer','R&D','MEMBER','lead@t.test'),
    ('other@t.test','other','CIA','MEMBER',null)`);

  const submit = (user, name, total, division) => callSkillTool(user, "submit_idea", {
    proposition: name,
    division,
    inputValues: { Idea: name },
    scores: scores(Math.round(total / 5)),
    total,
    verdict: total > 60 ? "GO" : total >= 40 ? "WATCH" : "NO-GO",
    skillVersion: "t1",
  });
  await submit(users.owner, "Owner high", 85, "Personal Care");
  await submit(users.owner, "Owner mid", 55, "Personal Care");
  await submit(users.peer, "Peer low", 25, "Foods");
  await submit(users.other, "Other idea", 70, "Foods");

  const year = new Date(Date.now() + 19800000).toISOString().slice(0, 4);
  const month = new Date(Date.now() + 19800000).toISOString().slice(0, 7);
  const pct = (r) => (r.totalMax ? Math.round((Number(r.total) / Number(r.totalMax)) * 100) : 0);

  const leadRows = await listSkillIdeasForWeb(users.lead);
  const leadMonth = leadRows.filter((r) => r.submittedTeam === "R&D" && new Date(new Date(r.recordedAt).getTime() + 19800000).toISOString().slice(0, 7) === month);
  const trend = scoreTrends(leadRows, { team: "R&D", period: "monthly", year });
  const bucket = trend.periods.find((p) => p.key === month);
  assert.ok(bucket, "current month is present");
  assert.equal(bucket.n, leadMonth.length);
  for (const band of BANDS) {
    const n = leadMonth.filter((r) => band.test(pct(r))).length;
    assert.equal(bucket.bands.find((b) => b.key === band.key).n, n);
  }
  assert.equal(bucket.lowSample, leadMonth.length < 5);
  const avg = leadMonth.length ? Math.round((leadMonth.reduce((s, r) => s + pct(r), 0) / leadMonth.length) * 10) / 10 : 0;
  assert.equal(bucket.avgScore, avg);

  const division = scoreTrends(leadRows, { division: "Foods", period: "monthly", year });
  assert.equal(division.ideas, leadRows.filter((r) => r.division === "Foods" && new Date(new Date(r.recordedAt).getTime() + 19800000).toISOString().slice(0, 4) === year).length);

  const ownerRows = await listSkillIdeasForWeb(users.owner);
  assert.equal(ownerRows.length, 2);
  assert.equal(scoreTrends(ownerRows, { year }).ideas, 2);
  const otherRows = await listSkillIdeasForWeb(users.other);
  assert.equal(otherRows.length, 1);
  assert.equal(scoreTrends(otherRows, { year }).ideas, 1);
  const adminRows = await listSkillIdeasForWeb(users.admin);
  assert.equal(scoreTrends(adminRows, { year }).ideas, 4);

  const quarterly = scoreTrends(leadRows, { team: "R&D", period: "quarterly", year });
  assert.ok(quarterly.periods.every((p) => p.key.includes("-Q")));

  console.log("ok testScoreTrends");
} finally {
  await suite.drop();
}
