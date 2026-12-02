/** Skill screenings: recording, visibility, Business Head decision. Scratch Postgres only. */
import assert from "node:assert/strict";
const url = process.env.TEST_DATABASE_URL || "";
// Opt-in: this test clears org_roster and business_head_teams on the scratch database.
// The regression suite must not run it against the shared local Postgres.
if (process.env.RUN_SKILL_SCREENINGS !== "1" || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.log("SKIP testSkillScreenings — set RUN_SKILL_SCREENINGS=1 and a local TEST_DATABASE_URL");
  process.exit(0);
}
process.env.DATABASE_URL = url;
process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret";
const { initDb, query } = await import("../lib/db.js");
const { callSkillTool } = await import("../lib/skillScreenings.js");
await initDb();
for (const t of ["sf_filter6","sf_decision","sf_idea_version","sf_idea"]) await query(`DROP TABLE IF EXISTS ${t}`);
await query(`DELETE FROM org_roster`); await query(`DELETE FROM business_head_teams`); await query(`DELETE FROM users WHERE email LIKE '%@t.test'`);
const U = (id, name, role, team) => ({ id, name, email: `${id}@t.test`, role, team });
const users = {
  owner: U("owner","Owner Ow","BM","R&D"), peer: U("peer","Peer Pe","BM","R&D"), other: U("other","Other Ot","BM","CIA"),
  lead: U("lead","Lead Le","BM","R&D"), bh: U("bh","Head He","BH FORUM","R&D"), bhcia: U("bhcia","Head Ci","BH FORUM","CIA"),
  admin: U("admin","Admin Ad","ADMIN","CIA"), dm: U("dm","Dm Em","BM","Digital Marketing"),
};
for (const u of Object.values(users)) await query(`INSERT INTO users (id,name,email,role,team) VALUES ($1,$2,$3,$4,$5)`, [u.id,u.name,u.email,u.role,u.team]);
await query(`INSERT INTO business_head_teams (email,team) VALUES ('bh@t.test','R&D'),('bhcia@t.test','CIA')`);
const ro = (e,n,t,r,m) => query(`INSERT INTO org_roster (email,name,team,org_role,reports_to_email) VALUES ($1,$2,$3,$4,$5)`, [e,n,t,r,m]);
await ro("bh@t.test","Head He","R&D","BUSINESS_HEAD",null);
await ro("lead@t.test","Lead Le","R&D","TEAM_LEAD","bh@t.test");
await ro("owner@t.test","Owner Ow","R&D","MEMBER","lead@t.test");
await ro("peer@t.test","Peer Pe","R&D","MEMBER","lead@t.test");

const sc = (a,b,c,d,e) => Object.fromEntries([a,b,c,d,e].map((s,i)=>[`f${i+1}`,{score:s,reason:`r${i+1}`}]));
const payload = (o={}) => ({ proposition:"Herbal cooling hair oil", division:"Personal Care", inputValues:{Idea:"x"}, scores:sc(12,10,8,14,6), total:50, verdict:"NO-GO", biggestGap:"No evidence", skillVersion:"t1", ...o });
const run = (u,n,a) => callSkillTool(u,n,a);
const rejects = async (p, re) => assert.rejects(p, re);

// shape and arithmetic only
await rejects(run(users.owner,"submit_idea",payload({total:51})), /does not equal/);
await rejects(run(users.owner,"submit_idea",payload({verdict:"MAYBE"})), /verdict/);
await rejects(run(users.owner,"submit_idea",payload({scores:{...sc(1,1,1,1,1),f3:{score:"x"}}, total:4})), /f3/);
// platform does not judge: a verdict that does not match any band is stored as the skill sent it
const odd = await run(users.owner,"submit_idea",payload({verdict:"GO"}));
assert.equal(odd.verdict,"GO");

const a = await run(users.owner,"submit_idea",payload({scores:sc(14,12,12,12,12),total:62,verdict:"WATCH",idempotencyKey:"k1",submitted_by:"x"===1}));
assert.equal(a.version,1); assert.equal(a.team,"R&D"); assert.equal(a.routing.to,"business_head"); assert.equal(a.routing.businessHeads[0].email,"bh@t.test");
const dup = await run(users.owner,"submit_idea",payload({scores:sc(14,12,12,12,12),total:62,verdict:"WATCH",idempotencyKey:"k1"}));
assert.equal(dup.duplicate,true); assert.equal(dup.ideaId,a.ideaId);

// visibility
assert.equal((await run(users.owner,"get_idea",{ideaId:a.ideaId})).untrusted,true);
for (const u of [users.lead, users.bh, users.admin]) assert.equal((await run(u,"get_idea",{ideaId:a.ideaId})).ideaId,a.ideaId);
for (const u of [users.peer, users.other, users.bhcia]) await rejects(run(u,"get_idea",{ideaId:a.ideaId}), /not found/);
const bhList = (await run(users.bh,"list_my_ideas",{})).ideas.map(i=>i.ideaId);
assert.ok(bhList.includes(a.ideaId));
assert.ok(!(await run(users.other,"list_my_ideas",{})).ideas.some(i=>i.ideaId===a.ideaId));

// pending queue and decisions
assert.ok((await run(users.bh,"list_pending_decisions",{})).pending.some(i=>i.ideaId===a.ideaId));
assert.equal((await run(users.bhcia,"list_pending_decisions",{})).pending.length,0);
assert.equal((await run(users.peer,"list_pending_decisions",{})).pending.length,0);
await rejects(run(users.owner,"decide_watch",{ideaId:a.ideaId,decision:"GO",comment:"approving my own"}), /own idea/);
await rejects(run(users.bhcia,"decide_watch",{ideaId:a.ideaId,decision:"GO",comment:"not my team at all"}), /not found/);
await rejects(run(users.admin,"decide_watch",{ideaId:a.ideaId,decision:"GO",comment:"admin but team has a head"}), /not found/);
await rejects(run(users.bh,"decide_watch",{ideaId:a.ideaId,decision:"GO",comment:"short"}), /at least 10/);
const d = await run(users.bh,"decide_watch",{ideaId:a.ideaId,decision:"GO",comment:"Strong case, proceed to Filter 6"});
assert.equal(d.scoreChanged,false);
await rejects(run(users.bh,"decide_watch",{ideaId:a.ideaId,decision:"NO-GO",comment:"changing my mind later"}), /already/);
const g = await run(users.owner,"get_idea",{ideaId:a.ideaId});
assert.equal(g.skillVerdict,"WATCH"); assert.equal(g.verdict,"GO"); assert.equal(g.total,62); assert.equal(g.decision.by,"bh@t.test");
await rejects(run(users.bh,"decide_watch",{ideaId:odd.ideaId,decision:"GO",comment:"not a watch idea here"}), /(WATCH|not found)/);

// new version resets the decision; improve-and-resubmit by owner only
const v2 = await run(users.owner,"submit_idea",payload({ideaId:a.ideaId,scores:sc(15,12,12,12,12),total:63,verdict:"WATCH"}));
assert.equal(v2.version,2);
assert.equal((await run(users.owner,"get_idea",{ideaId:a.ideaId})).verdict,"WATCH");
assert.ok((await run(users.bh,"list_pending_decisions",{})).pending.some(i=>i.ideaId===a.ideaId));
await rejects(run(users.peer,"submit_idea",payload({ideaId:a.ideaId})), /not found/);
assert.equal((await run(users.owner,"get_idea",{ideaId:a.ideaId,version:1})).verdict,"GO");

// no business head for the team: admin decides
const o = await run(users.dm,"submit_idea",payload({verdict:"WATCH",scores:sc(14,12,12,12,12),total:62}));
assert.equal(o.routing.to,"admin");
assert.ok((await run(users.admin,"list_pending_decisions",{})).pending.some(i=>i.ideaId===o.ideaId));
assert.equal((await run(users.admin,"decide_watch",{ideaId:o.ideaId,decision:"NO-GO",comment:"No head mapped, admin call"})).decision,"NO_GO_BH_DECISION");

// filter 6: owner only, stored as submitted, readable by those who can see the idea
await rejects(run(users.bh,"submit_filter6",{ideaId:a.ideaId,verdict:"GO",payload:{n:30},skillVersion:"t1"}), /not found/);
await run(users.owner,"submit_filter6",{ideaId:a.ideaId,verdict:"NO-GO",payload:{lab:{n:30,beat:12}},skillVersion:"t1"});
assert.equal((await run(users.bh,"get_filter6",{ideaId:a.ideaId})).records[0].payload.lab.beat,12);
await rejects(run(users.peer,"get_filter6",{ideaId:a.ideaId}), /not found/);

// profile and directory come from the platform
const p = await run(users.owner,"get_my_profile",{});
assert.equal(p.team,"R&D"); assert.equal(p.orgRole,"MEMBER"); assert.equal(p.reportsTo.email,"lead@t.test"); assert.equal(p.businessHeads[0].email,"bh@t.test");
const dir = await run(users.owner,"get_directory",{});
assert.equal(dir.teams.length,18); assert.equal(dir.teams.find(t=>t.team==="Digital Marketing").businessHeads.length,0);

// untouched platform tables
assert.equal((await query(`SELECT COUNT(*)::int n FROM propositions`))[0].n,0);
console.log("skill screenings: all checks passed");
process.exit(0);
