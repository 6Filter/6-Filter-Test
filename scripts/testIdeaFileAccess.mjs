import assert from "node:assert/strict";
import {
  signIdeaFileToken,
  verifyIdeaFileToken,
  mintIdeaFileLinks,
  hasStoredInputs,
  viewerKey,
  handleIdeaFileRequest,
  mintBulkFileLink,
  verifyBulkFileToken,
} from "../lib/ideaFileAccess.js";
import { buildSkillDownload, propositionSlug, fileDate } from "../lib/skillIdeaDownloads.js";
import { buildLogsPayload } from "../lib/skillLogsView.js";

process.env.SESSION_SECRET = process.env.SESSION_SECRET || "test-secret-for-idea-files-xxxxxx";

function mockRes() {
  const out = { statusCode: 0, headers: {}, body: null, json: null };
  return {
    out,
    setHeader(k, v) {
      out.headers[k] = v;
    },
    end(b) {
      out.body = b;
    },
  };
}
async function hit(url) {
  const res = mockRes();
  const jsons = [];
  const sendJson = (r, status, obj) => {
    r.statusCode = status;
    r.out.json = obj;
    r.end(JSON.stringify(obj));
  };
  const handled = await handleIdeaFileRequest({ method: "GET", url }, res, { sendJson });
  return { handled, status: res.statusCode || res.out.json && (res.out.json.error ? 403 : 200), out: res.out };
}

assert.equal(propositionSlug("Herbal cooling hair oil!"), "Herbalcoolinghairoil");
assert.ok(propositionSlug("x".repeat(80)).length <= 40);
assert.match(fileDate("2026-12-16T05:30:00Z"), /^\d{4}-\d{2}-\d{2}$/);

const viewer = { id: "u1", email: "asha@x.com" };
const tok = signIdeaFileToken({ viewer, ideaId: "sf_abc", kind: "output" });
assert.ok(!tok.includes("@") && !tok.toLowerCase().includes("asha"));
const ok = verifyIdeaFileToken(tok);
assert.equal(ok.ideaId, "sf_abc");
assert.equal(ok.kind, "output");
assert.equal(ok.viewer, viewerKey(viewer));

const expired = signIdeaFileToken({ viewer, ideaId: "sf_abc", kind: "input", exp: Math.floor(Date.now() / 1000) - 10 });
assert.equal(verifyIdeaFileToken(expired), null);

assert.equal(hasStoredInputs({}), false);
assert.equal(hasStoredInputs({ Idea: "x" }), true);
assert.equal(hasStoredInputs({ Idea: "  " }), false);

const links = mintIdeaFileLinks(viewer, { ideaId: "sf_abc", version: 2, proposition: "Oil", hasInput: true }, { origin: "https://example.test" });
assert.match(links.output, /^https:\/\/example\.test\/files\/idea\/sf_abc\/output\?t=/);
assert.match(links.input, /^https:\/\/example\.test\/files\/idea\/sf_abc\/input\?t=/);
assert.ok(!links.output.includes("asha") && !links.input.includes("@"));

const noIn = mintIdeaFileLinks(viewer, { ideaId: "sf_abc", hasInput: false }, { origin: "https://example.test" });
assert.equal(noIn.input, null);
assert.ok(noIn.output);

const doc = {
  ideaId: "sf_old",
  proposition: "Legacy idea",
  version: 1,
  submittedBy: "Asha",
  submittedTeam: "PC",
  division: "Personal Care",
  recordedAt: "2026-12-16T10:00:00Z",
  verdict: "WATCH",
  total: 57,
  totalMax: 100,
  filterScores: [10, 11, 12, 12, 12],
  biggestGap: "F1",
  routedReason: "Hard cutoff on net margin",
  scores: { f1: { score: 10, reason: "weak", parameters: { growth: 2 } }, f2: { score: 11, reason: "ok" } },
  inputs: { "Proposition name": "Legacy idea", "Net margin %": "18", Division: "Personal Care" },
  reportMarkdown: "# Why\nNeeds work.\n# Improve\nRaise margin.",
};
const out = await buildSkillDownload("output", [doc]);
assert.equal(out.body.subarray(0, 4).toString(), "%PDF");
assert.match(out.name, /^6F_Legacyidea_\d{4}-\d{2}-\d{2}_Report\.pdf$/);
const inn = await buildSkillDownload("inputs", [doc]);
assert.match(inn.name, /_Input\.pdf$/);
const emptyIn = await buildSkillDownload("inputs", [{ ...doc, inputs: {} }]);
assert.equal(emptyIn.body.subarray(0, 4).toString(), "%PDF");

// NO-GO with cutoff banner + old-format (empty inputs) PDFs
const nogo = {
  ...doc,
  ideaId: "sf_nogo",
  proposition: "Cutoff NOGO",
  verdict: "NO-GO",
  total: 28,
  routedReason: "Hard cutoff: F2 below floor",
  reportMarkdown: "Cutoff banner case.",
};
const nogoPdf = await buildSkillDownload("output", [nogo]);
assert.equal(nogoPdf.body.subarray(0, 4).toString(), "%PDF");
assert.match(nogoPdf.name, /_Report\.pdf$/);

// Route: expired / mismatched token → 403 (no names in URL)
const bad1 = await hit(`/files/idea/sf_abc/output?t=${encodeURIComponent(expired)}`);
assert.equal(bad1.handled, true);
assert.equal(bad1.out.json?.error, "Forbidden.");
const other = signIdeaFileToken({ viewer, ideaId: "sf_other", kind: "output" });
const bad2 = await hit(`/files/idea/sf_abc/output?t=${encodeURIComponent(other)}`);
assert.equal(bad2.out.json?.error, "Forbidden.");
const bad3 = await hit(`/files/idea/sf_abc/input?t=${encodeURIComponent(tok)}`); // kind mismatch
assert.equal(bad3.out.json?.error, "Forbidden.");
assert.equal(await handleIdeaFileRequest({ method: "GET", url: "/api/other" }, mockRes(), { sendJson: () => {} }), false);

// Logs payload: 0 / 1 / 20 ideas (presentation fields present)
const me = { name: "A", canSeeAll: true };
const empty = buildLogsPayload({ rows: [], me, origin: "o", args: { view: "logs" } });
assert.equal(empty.ideas.length, 0);
assert.equal(empty.stats.total, 0);
const oneRow = {
  ideaId: "i1",
  proposition: "One",
  verdict: "WATCH",
  total: 57,
  totalMax: 100,
  filterScores: [8, 9, 10, 11, 12],
  submittedBy: "A",
  submittedTeam: "PC",
  category: "Hair",
  division: "Personal Care",
  recordedAt: "2026-12-16T00:00:00Z",
  version: 1,
  hasInput: true,
  mine: true,
  trail: [],
};
const one = buildLogsPayload({ rows: [oneRow], me, origin: "o", args: { view: "logs" } });
assert.equal(one.ideas.length, 1);
assert.equal(one.ideas[0].v, "WATCH");
assert.ok("files" in one.ideas[0] && "hasInput" in one.ideas[0]);
const many = Array.from({ length: 20 }, (_, i) => ({
  ...oneRow,
  ideaId: "i" + i,
  proposition: "P" + i,
  verdict: i % 3 === 0 ? "GO" : i % 3 === 1 ? "WATCH" : "NO-GO",
  total: 40 + (i % 40),
}));
const twenty = buildLogsPayload({ rows: many, me, origin: "o", args: { view: "logs" } });
assert.equal(twenty.ideas.length, 20);
assert.equal(twenty.stats.total, 20);
assert.equal(twenty.stats.go + twenty.stats.watch + twenty.stats.nogo, 20);

const bulkLink = new URL(mintBulkFileLink({ id: "u1" }, ["sf_a", "sf_b", "other"], "output_pdf", { origin: "https://x.test" }));
const bulkTok = bulkLink.searchParams.get("t");
assert.deepEqual(verifyBulkFileToken(bulkTok), { viewer: "u1", ideaIds: ["sf_a", "sf_b"], kind: "output_pdf" });
assert.equal(verifyIdeaFileToken(bulkTok), null, "bulk token is not a single-file token");
assert.equal(verifyBulkFileToken(signIdeaFileToken({ viewer: { id: "u1" }, ideaId: "sf_a", kind: "output" })), null);
assert.throws(() => mintBulkFileLink({ id: "u1" }, ["sf_a"], "nope"));

console.log("idea file access ok");
