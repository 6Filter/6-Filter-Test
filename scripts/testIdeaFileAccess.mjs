import assert from "node:assert/strict";
import {
  signIdeaFileToken,
  verifyIdeaFileToken,
  mintIdeaFileLinks,
  hasStoredInputs,
  viewerKey,
} from "../lib/ideaFileAccess.js";
import { buildSkillDownload, propositionSlug, fileDate } from "../lib/skillIdeaDownloads.js";

process.env.SESSION_SECRET = process.env.SESSION_SECRET || "test-secret-for-idea-files-xxxxxx";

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

console.log("idea file access ok");
