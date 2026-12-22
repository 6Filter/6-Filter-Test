/**
 * Logs Output PDF: one A4 scorecard page per idea, copied from the stored record.
 * Covers the longest and shortest current ideas, plus a cutoff record and a gate record.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractText } from "unpdf";
import * as XLSX from "xlsx";
import { buildSkillDownload, scorecardFromRecord } from "../lib/skillIdeaDownloads.js";

const ideas = JSON.parse(readFileSync(new URL("./fixtures/outputScorecardIdeas.json", import.meta.url), "utf8"));
ideas.gate ||= ideas.longest;
const squash = (s) => String(s || "").replace(/\s+/g, "");

async function pagesOf(buf) {
  const extracted = await extractText(new Uint8Array(buf), { mergePages: false });
  return extracted.text;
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
    card.why,
    card.improve,
    ...card.filters.flatMap((f) => [f.key, `${f.score}/${f.max}`, f.reason]),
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
  assert.equal(card.why, scorecardFromRecord(doc).why);
  const built = await buildSkillDownload("output", [doc]);
  assert.equal(built.body.subarray(0, 4).toString(), "%PDF");
  const pages = await pagesOf(built.body);
  assertScorecard(card, pages);
  if (name === "cutoff") assert.ok(card.cutoff.length, "cutoff line is present on the cutoff record");
  if (name === "gate") assert.ok(card.gate.length, "gate note is present on the gate record");
  if (name === "shortest" || name === "longest") {
    assert.ok(card.why && card.improve, `${name} idea has why and improve`);
    for (const f of card.filters) assert.ok(f.reason, `${name} ${f.key} has a reason`);
  }
}

const excel = await buildSkillDownload("inputs-xlsx", [ideas.shortest]);
const wb = XLSX.read(excel.body);
const rows = XLSX.utils.sheet_to_json(wb.Sheets.Inputs, { header: 1 });
assert.deepEqual(rows[0], ["Field", "Value"]);

console.log("PASS testOutputScorecardPdf");
