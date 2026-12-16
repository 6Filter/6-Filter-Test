import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { buildSkillDownload } from "../lib/skillIdeaDownloads.js";
const long = Array.from({ length: 6000 }, (_, i) => `Line ${i}: margin Rs 4.5 → ₹ 20 – “quoted” | table | cell |`).join("\n");
const mk = (n) => ({ proposition: `Herbal cooling hair oil ${n}`, submittedBy: "Tanmay", submittedTeam: "CIA", division: "Personal Care", recordedAt: "2026-12-08T10:00:00Z",
  verdict: "NO-GO", total: 23, totalMax: 100, filterScores: [5, 4, 4, 6, 4], biggestGap: "F2", resubmissions: 2, scoreChange: 12, trail: [{version:1,total:11,verdict:"NO-GO"},{version:3,total:23,verdict:"NO-GO"}],
  changeLog: [{ version: 2, verdict: "NO-GO", changedFields: [{ field: "COGS", old: "5", new: "4" }], notes: { COGS: "Cheaper supplier" } }],
  inputs: { "Proposition name": "x", "Idea description": "y\n".repeat(50), "Net margin %": "52" }, reportMarkdown: long, scores: {} });
let t = Date.now();
const o = await buildSkillDownload("output", [mk(1)]); assert.equal(o.body.subarray(0, 4).toString(), "%PDF"); assert.match(o.name, /_Report\.pdf$/);
const i = await buildSkillDownload("inputs", [mk(1)]); assert.equal(i.body.subarray(0, 4).toString(), "%PDF"); assert.match(i.name, /_Input\.pdf$/);
const x = await buildSkillDownload("inputs-xlsx", [mk(1)]); const wb = XLSX.read(x.body); assert.equal(XLSX.utils.sheet_to_json(wb.Sheets.Inputs, { header: 1 })[1][0], "Proposition name");
const docs = Array.from({ length: 30 }, (_, n) => mk(n));
const mo = await buildSkillDownload("month-output", docs, "2026-12"); assert.equal(mo.body.subarray(0, 4).toString(), "%PDF"); assert.match(mo.name, /month-2026-12-output/);
const mx = await buildSkillDownload("month-inputs-xlsx", docs, "2026-12"); assert.equal(XLSX.utils.sheet_to_json(XLSX.read(mx.body).Sheets.Inputs).length, 30);
await assert.rejects(buildSkillDownload("nope", [mk(1)]));
await assert.rejects(buildSkillDownload("output", []));
console.log("downloads ok", Date.now() - t, "ms; single output", o.body.length, "bytes; 30-idea month output", mo.body.length, "bytes");
