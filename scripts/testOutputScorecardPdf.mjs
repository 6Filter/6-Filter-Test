/**
 * Logs Output PDF: one A4 scorecard page per idea, copied from the stored record.
 * WHY and IMPROVE come from the saved report and are not rewritten.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { extractText } from "unpdf";
import * as XLSX from "xlsx";
import { buildSkillDownload, scorecardFromRecord } from "../lib/skillIdeaDownloads.js";

const ideas = JSON.parse(readFileSync(new URL("./fixtures/outputScorecardIdeas.json", import.meta.url), "utf8"));
ideas.gate ||= ideas.longest;
const squash = (s) => String(s || "").replace(/\s+/g, "");
const FALLBACK = "No improvement recorded. Resubmit the idea to get one.";

async function pagesOf(buf) {
  const extracted = await extractText(new Uint8Array(buf), { mergePages: false });
  return extracted.text;
}

function pdfinfoBin() {
  const probe = spawnSync("pdfinfo", ["-v"], { encoding: "utf8" });
  if (!probe.error) return "pdfinfo";
  const roots = [
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Packages"),
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links"),
  ];
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.name.toLowerCase() === "pdfinfo.exe") return full;
      }
    }
  }
  return "";
}

function pdfinfoPages(buf, name) {
  const bin = pdfinfoBin();
  assert.ok(bin, "pdfinfo is required to check the page count");
  const dir = mkdtempSync(path.join(tmpdir(), "scorecard-pdf-"));
  const file = path.join(dir, name);
  writeFileSync(file, buf);
  const result = spawnSync(bin, [file], { encoding: "utf8" });
  assert.equal(result.status, 0, `pdfinfo failed for ${name}: ${result.stderr || result.error || ""}`);
  const match = String(result.stdout || "").match(/Pages:\s+(\d+)/);
  assert.ok(match, `pdfinfo did not report a page count for ${name}`);
  return Number(match[1]);
}

function reportLine(md, label) {
  const re = new RegExp(`(?:^|\\n)\\s*${label}\\s*:\\s*([^\\n]+)`, "i");
  const match = String(md || "").match(re);
  return match ? match[1].trim() : "";
}

function assertScorecard(card, pages) {
  assert.equal(pages.length, 1, "each idea PDF has exactly 1 page");
  const flat = squash(pages.join("\n"));
  assert.ok(flat.length >= 100, "the page holds the scorecard, not a footer alone");
  const lines = [
    card.proposition,
    card.division,
    card.owner,
    card.team,
    card.date,
    String(card.score),
    card.verdict,
    card.whyTitle,
    card.why,
    "What to do to improve",
    ...(card.improvePoints.length ? card.improvePoints : [FALLBACK]),
    ...card.filters.flatMap((f) => [f.key, `${f.score}/${f.max}`, f.reason]),
    card.biggestGap,
    card.assumptions,
    ...card.cutoff,
    ...card.gate,
    `Generated from the saved record ${card.ideaId} v${card.version}`,
    "Page 1 of 1",
  ];
  for (const line of lines) {
    const piece = squash(line);
    if (!piece) continue;
    assert.ok(flat.includes(piece), `scorecard line missing from PDF: ${String(line).slice(0, 80)}`);
  }
  assert.equal(card.filters.length, 5);
}

for (const name of ["longest", "shortest", "cutoff", "gate"]) {
  const doc = ideas[name];
  assert.ok(doc, `fixture ${name}`);
  const card = scorecardFromRecord(doc);
  const built = await buildSkillDownload("output", [doc]);
  assert.equal(built.body.subarray(0, 4).toString(), "%PDF");
  const pages = await pagesOf(built.body);
  assertScorecard(card, pages);
  assert.equal(pdfinfoPages(built.body, `${name}.pdf`), 1, `${name} PDF is exactly 1 page`);
  if (name === "cutoff") assert.ok(card.cutoff.length, "cutoff line is present on the cutoff record");
  if (name === "gate") assert.ok(card.gate.length, "gate note is present on the gate record");
  if (name === "shortest" || name === "longest") {
    assert.ok(card.why && card.improve, `${name} idea has why and improve`);
    for (const f of card.filters) assert.ok(f.reason, `${name} ${f.key} has a reason`);
  }
}

const saved = ideas.shortest;
const savedWhy = reportLine(saved.reportMarkdown, "WHY");
const savedImprove = reportLine(saved.reportMarkdown, "IMPROVE");
const savedPdf = await buildSkillDownload("output", [saved]);
const savedText = (await pagesOf(savedPdf.body)).join("\n");
assert.ok(savedWhy && savedImprove, "the saved report has WHY and IMPROVE lines");
assert.match(savedText, /Why it failed/);
assert.match(savedText, /What to do to improve/);
assert.ok(squash(savedText).includes(squash(savedWhy)), "PDF why text matches the Logs report");
assert.ok(squash(savedText).includes(squash(savedImprove)), "PDF improve text matches the Logs report");
assert.equal(pdfinfoPages(savedPdf.body, "saved.pdf"), 1);

const older = {
  ...ideas.shortest,
  ideaId: "sf_older_no_improve",
  proposition: "Older idea without improve",
  verdict: "WATCH",
  skillVerdict: "WATCH",
  reportMarkdown: "SCORE: 49/100\nVERDICT: WATCH\nWHY: The upgrade has no stated benefit against the benchmark.\nF1: 9/20. Benefit is thin.\nF2: 12/20. Margin holds.\nF3: 8/20. Price is close.\nF4: 10/20. Format is stable.\nF5: 10/20. Reach is estimated.\nAssumptions: evaluator estimates.",
};
const olderCard = scorecardFromRecord(older);
assert.equal(olderCard.improve, "");
const olderPdf = await buildSkillDownload("output", [older]);
const olderText = (await pagesOf(olderPdf.body)).join("\n");
assert.match(olderText, /Why it failed/);
assert.ok(squash(olderText).includes(squash("The upgrade has no stated benefit against the benchmark.")));
assert.match(olderText, /What to do to improve/);
assert.ok(olderText.includes(FALLBACK), "older record shows the improvement fallback");
assert.equal((await pagesOf(olderPdf.body)).length, 1);
assert.equal(pdfinfoPages(olderPdf.body, "older.pdf"), 1);

const bulk = await buildSkillDownload("output", [ideas.cutoff]);
assert.equal(pdfinfoPages(bulk.body, "bulk-one.pdf"), 1);
const bulkPoints = scorecardFromRecord(ideas.cutoff).improvePoints;
assert.equal(bulkPoints.length, 3, "each improve point is kept");
const bulkText = (await pagesOf(bulk.body)).join("\n");
for (const point of bulkPoints) assert.ok(squash(bulkText).includes(squash(point)), `improve point missing: ${point}`);

const excel = await buildSkillDownload("inputs-xlsx", [ideas.shortest]);
const wb = XLSX.read(excel.body);
const rows = XLSX.utils.sheet_to_json(wb.Sheets.Inputs, { header: 1 });
assert.deepEqual(rows[0], ["Field", "Value"]);

console.log("PASS testOutputScorecardPdf");
