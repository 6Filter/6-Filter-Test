import assert from "node:assert/strict";
import { buildLogsPayload, buildHomePayload } from "../lib/skillLogsView.js";
const R = (email, name, team, role, boss) => [email, { email, name, team, orgRole: role, reportsToEmail: boss || null }];
const roster = new Map([
  R("bh@x.com", "Bhavna BH", "PC", "Business Head"), R("tl@x.com", "Tara Lead", "PC", "Team Lead", "bh@x.com"),
  R("a@x.com", "Asha", "PC", "Member", "tl@x.com"), R("b@x.com", "Ben", "PC", "Member", "tl@x.com"),
  R("r@x.com", "Ravi", "R&D", "Member", "bh2@x.com"), R("bh2@x.com", "Other BH", "R&D", "Business Head"),
]);
let n = 0;
const idea = (email, by, team, verdict, total, extra = {}) => ({ ideaId: "i" + n++, proposition: "P" + n, verdict, total, totalMax: 100, filterScores: [8, 9, 10, 11, 12], submittedBy: by, submittedTeam: team, effectiveOwner: email, category: "Hair oils", division: "Personal Care", recordedAt: "2026-12-0" + (1 + (n % 5)) + "T00:00:00Z", resubmissions: 0, scoreChange: 0, trail: [], verdictBasis: "skill", biggestGap: "F2: margin short", ...extra });
const rows = [idea("a@x.com", "Asha", "PC", "GO", 70), idea("a@x.com", "Asha", "PC", "NO-GO", 20), idea("b@x.com", "Ben", "PC", "WATCH", 50, { resubmissions: 2, scoreChange: 12 }), idea("tl@x.com", "Tara Lead", "PC", "NO-GO", 30), idea("r@x.com", "Ravi", "R&D", "NO-GO", 25)];
const sum = (h) => h.reduce((x, k) => x + k.n, 0);
// Business Head sees the whole PC tree plus the R&D person grouped under a team node (division view)
let p = buildLogsPayload({ rows, me: { name: "Bhavna", canSeeAll: false }, origin: "o", args: { view: "stats" }, roster, viewerEmail: "bh@x.com" });
let h = p.stats.hierarchy;
assert.equal(sum(h), 5);
const bh = h.find((x) => x.you); assert.equal(bh.name, "Bhavna BH"); assert.equal(bh.n, 4, "BH rollup = tl + a + b");
assert.equal(bh.kids[0].name, "Tara Lead"); assert.equal(bh.kids[0].n, 4); assert.equal(bh.kids[0].kids.length, 2);
assert.ok(h.some((x) => x.name === "R&D"), "person outside the reporting line grouped under the team");
// Team lead sees only their own subtree
p = buildLogsPayload({ rows: rows.slice(0, 4), me: { name: "Tara", canSeeAll: false }, origin: "o", args: { view: "stats" }, roster, viewerEmail: "tl@x.com" });
assert.equal(p.stats.hierarchy.length, 1); assert.equal(p.stats.hierarchy[0].you, true); assert.equal(p.stats.hierarchy[0].n, 4);
// a contributor sees just themselves
p = buildLogsPayload({ rows: rows.slice(0, 2), me: { name: "Asha", canSeeAll: false }, origin: "o", roster, viewerEmail: "a@x.com" });
assert.equal(p.stats.hierarchy.length, 1); assert.equal(p.stats.hierarchy[0].name, "Asha"); assert.equal(p.stats.hierarchy[0].kids.length, 0);
// admin: roots are the tops of the chains; nothing lost
p = buildLogsPayload({ rows, me: { name: "Admin", canSeeAll: true }, origin: "o", roster, viewerEmail: "admin@x.com" });
assert.equal(sum(p.stats.hierarchy), 5); assert.ok(p.stats.hierarchy.length >= 2);
// idea with a typed name that is not in the roster still appears
p = buildLogsPayload({ rows: [idea("", "Typed Name", "PC", "GO", 65)], me: { canSeeAll: true }, origin: "o", roster, viewerEmail: "x" });
assert.equal(sum(p.stats.hierarchy), 1);
// insights are plain sentences
assert.ok(p.stats.insights.length >= 3 && p.stats.insights.every((x) => typeof x === "string"));
// a reporting loop cannot hang it
const loop = new Map([R("l1@x.com", "L1", "PC", "M", "l2@x.com"), R("l2@x.com", "L2", "PC", "M", "l1@x.com")]);
p = buildLogsPayload({ rows: [idea("l1@x.com", "L1", "PC", "GO", 65)], me: { canSeeAll: true }, origin: "o", roster: loop, viewerEmail: "x" });
assert.equal(sum(p.stats.hierarchy), 1);
assert.equal(buildHomePayload({ me: null }).view, "verify"); assert.equal(buildHomePayload({ me: { name: "A" } }).view, "menu");
console.log("logs view ok");
