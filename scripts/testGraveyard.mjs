/**
 * Graveyard lists rejected skill ideas the viewer can already see in Logs.
 * Does not change a score, a verdict, or a gate.
 */
import assert from "node:assert/strict";
import { safeVerdictChange, VERDICT_CHANGE_FALLBACK, oneReasonSentence } from "../lib/graveyard.js";

assert.match(safeVerdictChange("Raise the net margin. Reach at least 12%."), /Raise the net margin/);
assert.doesNotMatch(safeVerdictChange("Raise the net margin. Reach at least 12%."), /12/);
assert.equal(oneReasonSentence("Margin is 8 out of 20. Costs are high."), "Margin is 8 out of 20.");

const url = process.env.TEST_DATABASE_URL || "";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.log("SKIP testGraveyard — set a local TEST_DATABASE_URL");
  process.exit(0);
}

process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret";
process.env.SKILL_IDEA_DELETE_EMAILS = "admin@t.test";
const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
const suite = await openSuiteDatabase(url);
process.env.DATABASE_URL = suite.url;
process.env.PRIMUS_SCHEMA = suite.name;

const { initDb, query } = await import("../lib/db.js");
const { callSkillTool, deleteSkillIdeaForWeb, getSkillIdeaForWeb } = await import("../lib/skillScreenings.js");
const { listGraveyardForWeb } = await import("../lib/graveyard.js");

const U = (id, role, team) => ({ id, name: id, email: `${id}@t.test`, role, team });
const users = {
  owner: U("owner", "BM", "R&D"),
  peer: U("peer", "BM", "R&D"),
  other: U("other", "BM", "CIA"),
  lead: U("lead", "BM", "R&D"),
  admin: U("admin", "ADMIN", "CIA"),
};
const scores = (parts) => Object.fromEntries(parts.map((s, i) => [`f${i + 1}`, { score: s, reason: "r" }]));

const submit = (user, extra) =>
  callSkillTool(user, "submit_idea", {
    proposition: extra.proposition,
    division: extra.division || "Personal Care",
    inputValues: { Idea: extra.proposition, Category: extra.category || "Hair oil" },
    scores: scores(extra.parts),
    total: extra.parts.reduce((a, b) => a + b, 0),
    verdict: extra.verdict,
    biggestGap: extra.biggestGap || "",
    verdictChange: extra.verdictChange,
    criticalGaps: extra.criticalGaps || [],
    skillVersion: "t1",
    ideaId: extra.ideaId,
  });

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

  const dead = await submit(users.owner, {
    proposition: "Cooling hair oil",
    parts: [4, 4, 4, 4, 4],
    verdict: "NO-GO",
    biggestGap: "Margin is 8 out of 20.",
    verdictChange: "Raise the net margin. Reach at least 12%.",
    criticalGaps: ["F2 margin is short"],
  });
  const older = await submit(users.peer, {
    proposition: "Older rejected soap",
    parts: [3, 3, 3, 3, 3],
    verdict: "NO-GO",
    biggestGap: "Revenue is 4 out of 20.",
    criticalGaps: ["F5 revenue is short"],
  });
  const watch = await submit(users.owner, {
    proposition: "Watch only balm",
    parts: [8, 8, 8, 8, 8],
    verdict: "WATCH",
    biggestGap: "Evidence is thin.",
    verdictChange: "Add a named source for the claim.",
    criticalGaps: ["F1 evidence is thin"],
  });
  const revivedFirst = await submit(users.owner, {
    proposition: "Revived face wash",
    parts: [5, 5, 5, 5, 5],
    verdict: "NO-GO",
    biggestGap: "Price is 6 out of 20.",
    verdictChange: "Reset the pack price against the leader.",
    criticalGaps: ["F3 price is short"],
  });
  await submit(users.owner, {
    proposition: "Revived face wash",
    ideaId: revivedFirst.ideaId,
    parts: [14, 14, 14, 14, 14],
    verdict: "GO",
    biggestGap: "",
    verdictChange: "Keep the current pack.",
  });
  const doomed = await submit(users.other, {
    proposition: "Deleted foods idea",
    division: "Foods",
    parts: [2, 2, 2, 2, 2],
    verdict: "NO-GO",
    biggestGap: "Risk is 3 out of 20.",
    verdictChange: "Remove the unproven claim.",
    criticalGaps: ["F4 risk is short"],
  });
  await deleteSkillIdeaForWeb(users.admin, doomed.ideaId, "Deleted from the Graveyard test.");

  const ownerView = await listGraveyardForWeb(users.owner);
  const deadCard = ownerView.cards.find((c) => c.ideaId === dead.ideaId);
  assert.ok(deadCard, "a NO-GO idea appears");
  assert.equal(deadCard.revived, false);
  assert.equal(deadCard.reason, "Margin is 8 out of 20.");
  assert.match(deadCard.verdictChange, /Raise the net margin/);
  assert.doesNotMatch(deadCard.verdictChange, /12/);
  assert.equal(deadCard.failedFilter, "F2 margin");
  assert.equal(deadCard.total, 20);

  const revived = ownerView.cards.find((c) => c.ideaId === revivedFirst.ideaId);
  assert.ok(revived, "a resubmitted idea that passed appears");
  assert.equal(revived.revived, true);
  assert.equal(revived.reason, "Price is 6 out of 20.");
  assert.equal(revived.linkVersion, 2);
  assert.equal(ownerView.cards.some((c) => c.ideaId === revivedFirst.ideaId && !c.revived), false);

  assert.equal(ownerView.cards.some((c) => c.ideaId === watch.ideaId), false);
  assert.equal(ownerView.watch.length, 0);
  const withWatch = await listGraveyardForWeb(users.owner, { includeWatch: true });
  assert.equal(withWatch.watch.some((c) => c.ideaId === watch.ideaId), true);

  const olderCard = (await listGraveyardForWeb(users.peer)).cards.find((c) => c.ideaId === older.ideaId);
  assert.ok(olderCard);
  assert.equal(olderCard.verdictChange, VERDICT_CHANGE_FALLBACK);

  const peerNames = (await listGraveyardForWeb(users.peer)).cards.map((c) => c.proposition);
  assert.equal(peerNames.includes("Cooling hair oil"), false);
  const leadNames = (await listGraveyardForWeb(users.lead)).cards.map((c) => c.proposition);
  assert.equal(leadNames.includes("Cooling hair oil"), true);
  const otherNames = (await listGraveyardForWeb(users.other)).cards.map((c) => c.proposition);
  assert.equal(otherNames.includes("Cooling hair oil"), false);
  const adminView = await listGraveyardForWeb(users.admin);
  assert.equal(adminView.cards.some((c) => c.proposition === "Cooling hair oil"), true);
  assert.equal(adminView.cards.some((c) => c.ideaId === doomed.ideaId), false);
  assert.equal((await listGraveyardForWeb(users.other)).cards.some((c) => c.ideaId === doomed.ideaId), false);

  const stored = await getSkillIdeaForWeb(users.owner, dead.ideaId);
  assert.equal(stored.total, 20);
  assert.equal(stored.verdict, "NO-GO");
  assert.match(stored.verdictChange, /Raise the net margin/);

  console.log("ok testGraveyard");
} finally {
  await suite.drop();
}
