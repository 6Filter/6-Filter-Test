/**
 * Admin soft-delete: tanmay ADMIN only, bulk, restore, audit, and a fast single delete.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canDeleteIdeas } from "../lib/ideaDeleteAccess.js";

assert.equal(canDeleteIdeas({ email: "tanmay.v@cavinkare.com", role: "ADMIN" }), true);
assert.equal(canDeleteIdeas({ email: "other@cavinkare.com", role: "ADMIN" }), false);
assert.equal(canDeleteIdeas({ email: "tanmay.v@cavinkare.com", role: "BM" }), false);
assert.equal(canDeleteIdeas(null), false);

const api = readFileSync(new URL("../lib/ideasDeleteApi.js", import.meta.url), "utf8");
const router = readFileSync(new URL("../lib/apiRouter.js", import.meta.url), "utf8");
const db = readFileSync(new URL("../lib/db.js", import.meta.url), "utf8");
const skill = readFileSync(new URL("../lib/skillScreenings.js", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/LogPage.jsx", import.meta.url), "utf8");
const skillUi = readFileSync(new URL("../src/SkillIdeasLog.jsx", import.meta.url), "utf8");

assert.match(router, /\/api\/ideas\/bulk-delete/);
assert.match(router, /\/restore/);
assert.match(api, /canDeleteIdeas/);
assert.match(api, /ideaIds/);
assert.match(api, /skipped/);
assert.match(db, /ideas_deleted_at_idx/);
assert.match(db, /propositions_deleted_at_idx/);
assert.match(db, /UPDATE propositions/);
assert.match(db, /deleted_at IS NULL/);
assert.doesNotMatch(db, /DELETE FROM propositions WHERE id = \$1 RETURNING id/);
assert.match(skill, /delete_ideas/);
assert.match(skill, /sf_idea_deleted_at_idx/);
assert.match(skill, /withPgTransaction/);
assert.match(page, /Do you want to delete these/);
assert.match(page, /Deleted ideas/);
assert.match(skillUi, /\/api\/ideas\/bulk-delete/);
assert.match(skillUi, /Undo/);

const testUrl = String(process.env.TEST_DATABASE_URL || "").trim();
if (!testUrl) {
  console.log("PASS testAdminBulkDelete (source; set TEST_DATABASE_URL for live checks)");
  process.exit(0);
}

const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
const suite = await openSuiteDatabase(testUrl);
process.env.DATABASE_URL = suite.url;
process.env.PRIMUS_SCHEMA = suite.name;
const live = await import("../lib/db.js");
await live.initDb();
const admin = { email: "tanmay.v@cavinkare.com", role: "ADMIN" };
const member = { email: "member@cavinkare.com", role: "BM" };

const a = await live.createProposition({ submitterDepartment: "CIA", submitterName: "bulk-a" });
const b = await live.createProposition({ submitterDepartment: "CIA", submitterName: "bulk-b" });
const c = await live.createProposition({ submitterDepartment: "CIA", submitterName: "bulk-c" });
await live.updateProposition(a.id, { ...a, name: "bulk-a", ideaDescription: "a" });
await live.updateProposition(b.id, { ...b, name: "bulk-b", ideaDescription: "b" });
await live.updateProposition(c.id, { ...c, name: "bulk-c", ideaDescription: "c" });

const t0 = Date.now();
assert.equal(await live.deleteProposition(a.id, admin.email, "speed check"), true);
assert.ok(Date.now() - t0 < 1000, `single delete took ${Date.now() - t0}ms`);
assert.equal(await live.getPropositionById(a.id), null);
assert.ok((await live.getPropositionByIdIncludingDeleted(a.id))?.deletedAt);

const bulk = await live.deletePropositionsByIds([b.id, c.id, "missing-id"], admin.email, "bulk");
assert.deepEqual(new Set(bulk.ids), new Set([b.id, c.id]));
assert.ok(bulk.skipped.some((s) => s.id === "missing-id"));
const again = await live.deletePropositionsByIds([b.id], admin.email, "bulk");
assert.ok(again.skipped.some((s) => s.id === b.id && /already deleted/.test(s.reason)));

const listed = await live.listPropositions(2000);
assert.ok(!listed.some((r) => [a.id, b.id, c.id].includes(r.id)), "gone from Logs list");
const stats = (await live.listPropositions(2000)).filter((row) => !row.probe);
assert.ok(!stats.some((r) => [a.id, b.id, c.id].includes(r.id)), "gone from Stats list");

for (const id of [a.id, b.id, c.id]) {
  const n = (await live.query(`SELECT COUNT(*)::int AS n FROM proposition_audit WHERE ids_json LIKE $1 AND action = 'delete'`, [`%${id}%`]))[0].n;
  assert.equal(n, 1, `one audit row for ${id}`);
}

assert.equal(await live.restoreDeletedProposition(a.id, admin.email, "undo"), a.id);
assert.ok(await live.getPropositionById(a.id));
const restoredAudit = (await live.query(`SELECT COUNT(*)::int AS n FROM proposition_audit WHERE ids_json LIKE $1 AND action = 'restore'`, [`%${a.id}%`]))[0].n;
assert.equal(restoredAudit, 1, "restore writes one audit row");

const { handleIdeasBulkDelete, handleIdeaRestore, softDeleteOneIdea } = await import("../lib/ideasDeleteApi.js");
const { handleIdeaById } = await import("../lib/ideasApi.js");
const mock = (method, url, user, body) => {
  const chunks = [];
  const req = {
    method,
    url,
    user,
    on(ev, fn) {
      if (ev === "data") fn(body == null ? "" : JSON.stringify(body));
      if (ev === "end") fn();
      return this;
    },
    destroy() {},
  };
  const res = { statusCode: 0, setHeader() {}, end: (x) => chunks.push(x), locals: {} };
  return {
    req,
    res,
    read: () => JSON.parse(Buffer.concat(chunks.map((c) => Buffer.from(c || ""))).toString() || "{}"),
  };
};
const call = async (user, body) => {
  const m = mock("POST", "/api/ideas/bulk-delete", user, body);
  await handleIdeasBulkDelete(m.req, m.res, { redactSecrets: (s) => s });
  return { status: m.res.statusCode, body: m.read() };
};
assert.equal((await call(member, { ideaIds: [a.id] })).status, 403);
assert.equal((await call(null, { ideaIds: [a.id] })).status, 403);
assert.equal((await call({ email: "other.admin@cavinkare.com", role: "ADMIN" }, { ideaIds: [a.id] })).status, 403);

const restoreCall = async (user, id) => {
  const m = mock("POST", `/api/ideas/${id}/restore`, user, {});
  await handleIdeaRestore(m.req, m.res, id, { redactSecrets: (s) => s });
  return { status: m.res.statusCode, body: m.read() };
};
assert.equal((await restoreCall(member, b.id)).status, 403);
assert.equal((await restoreCall({ email: "other.admin@cavinkare.com", role: "ADMIN" }, b.id)).status, 403);

const deleteCall = async (user, id) => {
  const m = mock("DELETE", `/api/ideas/${id}`, user, {});
  await handleIdeaById(m.req, m.res, id, { sendJson: (res, status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); }, redactSecrets: (s) => s });
  return { status: m.res.statusCode, body: m.read() };
};
assert.equal((await deleteCall(member, a.id)).status, 403);

const speed = await live.createProposition({ submitterDepartment: "CIA", submitterName: "speed" });
await live.updateProposition(speed.id, { ...speed, name: "speed", ideaDescription: "s" });
const t1 = Date.now();
await softDeleteOneIdea(admin, speed.id, "");
assert.ok(Date.now() - t1 < 1000, `single delete took ${Date.now() - t1}ms`);

await live.deleteProposition(a.id, admin.email);
await live.closeDatabase().catch(() => {});
await suite.drop();
const pg = (await import("pg")).default;
const reset = new pg.Client({ connectionString: testUrl });
await reset.connect();
await reset.query("SET search_path TO public");
await reset.end();
console.log("PASS testAdminBulkDelete (live)");
