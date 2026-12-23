/**
 * Logs Output PDF: one A4 screening-report page per idea, copied from the stored record.
 * WHY, IMPROVE and Weight come from the saved record and are not rewritten.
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

function assertLayout(card, pages) {
  assert.equal(pages.length, 1, "each idea PDF has exactly 1 page");
  const text = pages.join("\n");
  const flat = squash(text);
  assert.ok(flat.length >= 100, "the page holds the screening report");
  const order = [
    "SIX-FILTER SCREENING REPORT",
    card.proposition,
    card.weight ? `Weight:${card.weight}` : "",
    card.division ? `Division${card.division}` : "",
    String(card.score),
    card.verdict,
    "WHY",
    card.why,
    "HOWTOIMPROVE",
    ...(card.improvePoints.length ? card.improvePoints : [FALLBACK]),
    card.biggestGap ? "BIGGESTGAP" : "",
    card.biggestGap,
    "SCOREBYFILTER",
    ...card.filters.flatMap((f) => [
      f.key,
      `${f.score}/${f.max}`,
      f.reason,
      f.wrong ? `Why it failed:${f.wrong}` : "",
      f.fix ? `How to improve:${f.fix}` : "",
    ]),
  ].filter((line) => squash(line));
  let cursor = 0;
  for (const line of order) {
    const piece = squash(line);
    const at = flat.indexOf(piece, cursor);
    assert.ok(at >= 0, `layout line missing or out of order: ${String(line).slice(0, 80)}`);
    cursor = at + piece.length;
  }
  assert.equal(card.filters.length, 5);
  if (card.weight) {
    const weightAt = flat.indexOf(squash(`Weight:${card.weight}`));
    const titleAt = flat.indexOf(squash(card.proposition));
    const divisionAt = card.division ? flat.indexOf(squash(`Division${card.division}`)) : flat.length;
    assert.ok(weightAt > titleAt && weightAt < divisionAt, "weight line sits under the title and above the metadata row");
  } else {
    assert.equal(flat.includes("Weight:"), false, "a record with no weight omits the weight line");
  }
}

for (const name of ["longest", "shortest", "cutoff", "gate"]) {
  const doc = ideas[name];
  assert.ok(doc, `fixture ${name}`);
  const card = scorecardFromRecord(doc);
  const built = await buildSkillDownload("output", [doc]);
  assert.equal(built.body.subarray(0, 4).toString(), "%PDF");
  const pages = await pagesOf(built.body);
  assertLayout(card, pages);
  assert.equal(pdfinfoPages(built.body, `${name}.pdf`), 1, `${name} PDF is exactly 1 page`);
  if (name === "shortest" || name === "longest") {
    assert.ok(card.why && card.improve, `${name} idea has why and improve`);
    for (const f of card.filters) assert.ok(f.reason, `${name} ${f.key} has a reason`);
  }
}

const weighted = { ...ideas.shortest, gramClass: "100g" };
const weightedCard = scorecardFromRecord(weighted);
assert.equal(weightedCard.weight, "100g");
const weightedPdf = await buildSkillDownload("output", [weighted]);
const weightedPages = await pagesOf(weightedPdf.body);
assertLayout(weightedCard, weightedPages);
assert.equal(pdfinfoPages(weightedPdf.body, "weighted.pdf"), 1);

const reportWeight = {
  ...ideas.shortest,
  gramClass: "",
  reportMarkdown: `${ideas.shortest.reportMarkdown}\nWeight: 10g`,
};
assert.equal(scorecardFromRecord(reportWeight).weight, "10g");
const reportWeightPdf = await buildSkillDownload("output", [reportWeight]);
assertLayout(scorecardFromRecord(reportWeight), await pagesOf(reportWeightPdf.body));
assert.equal(pdfinfoPages(reportWeightPdf.body, "report-weight.pdf"), 1);

const saved = ideas.shortest;
const savedWhy = reportLine(saved.reportMarkdown, "WHY");
const savedImprove = reportLine(saved.reportMarkdown, "IMPROVE");
const savedPdf = await buildSkillDownload("output", [saved]);
const savedText = (await pagesOf(savedPdf.body)).join("\n");
assert.ok(savedWhy && savedImprove, "the saved report has WHY and IMPROVE lines");
assert.ok(squash(savedText).includes(squash("WHY")));
assert.ok(squash(savedText).includes(squash("HOW TO IMPROVE")));
assert.ok(squash(savedText).includes(squash(savedWhy)), "PDF why text matches the saved report");
assert.ok(squash(savedText).includes(squash(savedImprove)), "PDF improve text matches the saved report");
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
assert.equal(olderCard.weight, "");
const olderPdf = await buildSkillDownload("output", [older]);
const olderPages = await pagesOf(olderPdf.body);
assertLayout(olderCard, olderPages);
assert.ok(squash(olderPages.join("\n")).includes(squash(FALLBACK)), "older record shows the improvement fallback");
assert.equal(pdfinfoPages(olderPdf.body, "older.pdf"), 1);

const cutoffCard = scorecardFromRecord(ideas.cutoff);
assert.equal(cutoffCard.filters[0].wrong, "no benefit or benchmark");
assert.equal(cutoffCard.filters[0].fix, "define them.");
assert.equal(cutoffCard.filters[0].reason, "No benefit, no benchmark; a small single-dose serum.");
const cutoffPdf = await buildSkillDownload("output", [ideas.cutoff]);
const cutoffText = squash((await pagesOf(cutoffPdf.body)).join("\n"));
assert.ok(cutoffText.includes(squash("Why it failed: no benefit or benchmark")));
assert.ok(cutoffText.includes(squash("How to improve: define them.")));
assert.ok(cutoffText.includes(squash("No benefit, no benchmark; a small single-dose serum.")));
assert.equal(pdfinfoPages(cutoffPdf.body, "cutoff-advice.pdf"), 1);

const kept = {
  ...ideas.longest,
  ideaId: "sf_keep_as_is",
  proposition: "Long report with unchanged filters",
  reportMarkdown: `${ideas.longest.reportMarkdown}\nF1: 13/20. Wrong: niche warm occasion. Fix: keep as is.\nF2: 1/20. Wrong: margin gate fails. Fix: declare COGS and margin.\nF3: 6.5/20. Wrong: price is unproven. Fix: state why volume holds.\nF4: 12.5/20. Wrong: seasonal occasion. Fix: keep as is.\nF5: 2.5/20. Wrong: no revenue bridge. Fix: build the funnel.`,
};
const keptCard = scorecardFromRecord(kept);
assert.equal(keptCard.filters[0].fix, "Nothing to fix");
assert.equal(keptCard.filters[0].wrong, "niche warm occasion.");
assert.equal(keptCard.filters[1].fix, "declare COGS and margin.");
const keptPdf = await buildSkillDownload("output", [kept]);
const keptPages = await pagesOf(keptPdf.body);
assert.equal(keptPages.length, 1, "keep-as-is report stays on one page");
const keptText = squash(keptPages.join("\n"));
assert.ok(keptText.includes(squash("Why it failed: niche warm occasion.")));
assert.ok(keptText.includes(squash("How to improve: Nothing to fix")));
assert.equal(keptText.includes(squash("keep as is")), false, "Keep as is is shown as Nothing to fix");
assert.equal(pdfinfoPages(keptPdf.body, "keep-as-is.pdf"), 1);

const mixed = {
  ...ideas.shortest,
  ideaId: "sf_mixed_fix",
  proposition: "Mixed reason and fix",
  reportMarkdown: "SCORE: 58/100. VERDICT: WATCH.\nWHY: Margin clears the floor, but revenue is an estimate.\nIMPROVE: Name one attribute.\nF1: 9.5/20. Growth fine, differentiation 0.5/4. Fix: name a benchmark-beating attribute.\nF2: 14/20. Margin 63.8% calculated at Rs 349. Fix: keep as is, add a costed lever.\nF3: 7/20. Crowded segment, no volume-loss reasoning. Fix: state why volume holds.\nF4: 14/20. Format stable. Fix: keep as is.\nF5: 14.5/20. Estimated Year-3 Rs 26.8 Cr against Rs 25 Cr target. Fix: declare your own reach model.",
};
const mixedCard = scorecardFromRecord(mixed);
assert.equal(mixedCard.filters[0].reason, "Growth fine, differentiation 0.5/4.");
assert.equal(mixedCard.filters[0].fix, "name a benchmark-beating attribute.");
assert.equal(mixedCard.filters[1].fix, "keep as is, add a costed lever.");
assert.equal(mixedCard.filters[3].reason, "Format stable.");
assert.equal(mixedCard.filters[3].fix, "Nothing to fix");
const mixedPdf = await buildSkillDownload("output", [mixed]);
const mixedPages = await pagesOf(mixedPdf.body);
assert.equal(mixedPages.length, 1, "mixed reason report stays on one page");
const mixedText = squash(mixedPages.join("\n"));
assert.ok(mixedText.includes(squash("Format stable.")));
assert.ok(mixedText.includes(squash("How to improve: Nothing to fix")));
assert.equal(mixedText.includes(squash("Fix: keep as is")), false, "the bar reason does not repeat the saved fix");
assert.equal(pdfinfoPages(mixedPdf.body, "mixed.pdf"), 1);

const bulkDocs = [ideas.longest, ideas.shortest, ideas.cutoff];
for (const [i, doc] of bulkDocs.entries()) {
  const built = await buildSkillDownload("output", [doc]);
  assert.equal(pdfinfoPages(built.body, `bulk-${i}.pdf`), 1, "each bulk Output PDF is exactly 1 page");
}
const month = await buildSkillDownload("month-output", bulkDocs, "2026-12");
assert.equal(pdfinfoPages(month.body, "month-output.pdf"), bulkDocs.length, "month Output PDF keeps one page per idea");
const bulkPoints = scorecardFromRecord(ideas.cutoff).improvePoints;
assert.equal(bulkPoints.length, 3, "each improve point is kept");
const bulkText = (await pagesOf((await buildSkillDownload("output", [ideas.cutoff])).body)).join("\n");
for (const point of bulkPoints) assert.ok(squash(bulkText).includes(squash(point)), `improve point missing: ${point}`);

const excel = await buildSkillDownload("inputs-xlsx", [ideas.shortest]);
const wb = XLSX.read(excel.body);
const rows = XLSX.utils.sheet_to_json(wb.Sheets.Inputs, { header: 1 });
assert.deepEqual(rows[0], ["Field", "Value"]);

console.log("PASS testOutputScorecardPdf");
