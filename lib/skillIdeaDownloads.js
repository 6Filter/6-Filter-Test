/** Server-side downloads for skill screenings (PDF and Excel). The browser only receives a finished file,
 *  so a long report can never freeze the Logs page. Reads the same data the Logs page shows. */
import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";

const latin = (v) =>
  String(v ?? "")
    .replace(/₹/g, "Rs ")
    .replace(/[–—−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/→/g, "->")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/×/g, "x")
    .replace(/✓/g, "ok")
    .replace(/[•·]/g, "-")
    .replace(/[^\x09\x0a\x0d\x20-\x7e -ÿ]/g, "");
const show = (v) => (v == null || v === "" ? "-" : typeof v === "string" ? v : JSON.stringify(v));
const flat = (v) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : v);
export const safeName = (s) => String(s || "idea").trim().replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 48) || "idea";

/** Letters and digits only, max 40 — for 6F_<slug>_… filenames. */
export function propositionSlug(s) {
  return String(s || "idea").replace(/[^a-zA-Z0-9]+/g, "").slice(0, 40) || "idea";
}

export function fileDate(iso) {
  const t = iso ? new Date(iso).getTime() : Date.now();
  if (isNaN(t)) return new Date().toISOString().slice(0, 10);
  return new Date(t + 19800000).toISOString().slice(0, 10);
}

function newDoc(margin = 40) {
  const doc = new PDFDocument({ size: "A4", margin, bufferPages: true });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  return { doc, done };
}

function head(doc, d, kind) {
  doc.font("Helvetica").fontSize(8).fillColor("#777").text(latin(`CAVINKARE - 6 FILTERS - ${kind}`), { characterSpacing: 1 });
  doc.moveDown(0.2).font("Helvetica-Bold").fontSize(16).fillColor("#222").text(latin(d.proposition || "Untitled idea"));
  doc.font("Helvetica").fontSize(9).fillColor("#555").text(
    latin(
      [
        d.submittedBy || d.ownerName || "",
        d.submittedTeam || d.team || "",
        d.division || "",
        d.version != null ? `v${d.version}` : "",
        d.recordedAt ? `recorded ${fileDate(d.recordedAt)}` : "",
      ]
        .filter(Boolean)
        .join(" - ")
    )
  );
  doc.moveDown(0.6);
}

function footers(doc, d) {
  const id = d.ideaId || d.id || "";
  const ver = d.version != null ? d.version : "";
  const line = latin(`Generated from the saved record ${id}${ver !== "" ? ` v${ver}` : ""}`);
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font("Helvetica").fontSize(7).fillColor("#888").text(line, 40, 800, { width: 400, lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, 40, 812, { align: "right", width: 515, lineBreak: false });
  }
}

function inputsBody(doc, d) {
  const entries = Object.entries(d.inputs || {});
  if (!entries.length) {
    doc.font("Helvetica").fontSize(10).fillColor("#b3261e").text("Input not stored for this version.");
    return;
  }
  for (const [k, v] of entries) {
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#222").text(latin(k), { continued: false });
    doc.font("Helvetica").fontSize(9).fillColor("#333").text(latin(show(v)), { indent: 10 });
    doc.moveDown(0.25);
  }
}

const FILTER_NAMES = {
  f1: "F1",
  f2: "F2",
  f3: "F3",
  f4: "F4",
  f5: "F5",
};
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const LEFT = 36;
const WIDTH = PAGE_W - LEFT * 2;
const CONTENT_BOTTOM = 786;
const STYLES = [
  { title: 18, meta: 10, score: 34, badge: 16, label: 9, body: 10, filter: 10, gap: 8, cardGap: 6, pad: 6 },
  { title: 16, meta: 9, score: 30, badge: 15, label: 9, body: 10, filter: 9, gap: 6, cardGap: 4, pad: 5 },
  { title: 15, meta: 9, score: 26, badge: 14, label: 8, body: 9, filter: 9, gap: 4, cardGap: 3, pad: 4 },
  { title: 14, meta: 8, score: 24, badge: 13, label: 8, body: 8, filter: 8, gap: 3, cardGap: 2, pad: 3 },
  { title: 13, meta: 8, score: 22, badge: 12, label: 8, body: 8, filter: 8, gap: 2, cardGap: 1, pad: 2 },
  { title: 12, meta: 7, score: 18, badge: 10, label: 7, body: 7, filter: 7, gap: 1, cardGap: 1, pad: 2 },
  { title: 11, meta: 7, score: 16, badge: 9, label: 6, body: 6, filter: 6, gap: 1, cardGap: 0, pad: 1 },
];
const IMPROVE_FALLBACK = "No improvement recorded. Resubmit the idea to get one.";
const NEXT_LABEL = "SCORE|VERDICT|WHY|IMPROVE|F[1-5]|CUTOFF|GATE|Gates?|Assumptions|Biggest gap|All input|What to fix|Do this|Why it will fail|Why it will pass(?: or fail)?|How to improve(?: the score)?|Why|Improve";

function scorecardDate(iso) {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (isNaN(t)) return "";
  const d = new Date(t + 19800000);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function cleanText(v) {
  return latin(v).replace(/\s+/g, " ").trim();
}

function reportOf(d) {
  return String(d.reportMarkdown || "").replace(/\r/g, "");
}

function escapeLabel(label) {
  return label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Saved report text, kept as written apart from PDF-safe characters and outer trim. */
function savedText(v) {
  return latin(v).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function labeledBlock(md, labels) {
  const names = labels.map(escapeLabel).join("|");
  const re = new RegExp(
    `(?:^|\\n)\\s*(?:#{1,3}\\s*)?(?:\\*\\*)?(?:${names})(?:\\*\\*)?\\s*(?::|\\n)\\s*([\\s\\S]*?)(?=\\n\\s*(?:#{1,3}\\s*)?(?:\\*\\*)?(?:${NEXT_LABEL})\\b|$)`,
    "i"
  );
  const m = md.match(re);
  return m ? savedText(m[1]) : "";
}

function reportScore(md) {
  const m = md.match(/(?:\*\*)?(?:SCORE|Score)(?:\*\*)?\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*\/\s*([0-9]+)/);
  return m ? { score: m[1], max: m[2] } : null;
}

function reportVerdict(md) {
  const m = md.match(/(?:\*\*)?(?:VERDICT|Verdict)(?:\*\*)?\s*:\s*(GO|WATCH|NO-GO)\b/i);
  return m ? m[1] : "";
}

function reportFilterLine(md, n) {
  for (const line of String(md || "").split("\n")) {
    const m = line.match(new RegExp(`^\\s*F${n}\\s*[:\\s]\\s*([0-9]+(?:\\.[0-9]+)?)\\s*/\\s*([0-9]+)\\s*[.:]?\\s*(.*)$`, "i"));
    if (m && !new RegExp(`F${n}\\s*:\\s*[0-9.]+\\s*/\\s*20\\.?\\s*F[1-5]\\b`, "i").test(line)) {
      return { score: m[1], max: m[2], reason: savedText(m[3]) };
    }
  }
  return null;
}

function improvePoints(text) {
  const raw = savedText(text);
  if (!raw) return [];
  const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length > 1) return lines;
  const numbered = raw.split(/(?:^|\s+)(?=\d+\.\s)/).map((part) => part.trim()).filter(Boolean);
  return numbered.length > 1 ? numbered : [raw];
}

function whyTitle(verdict) {
  return String(verdict || "").toUpperCase() === "GO" ? "Why it passes" : "Why it failed";
}

function reportFilterReason(md, n) {
  const line = md.split("\n").find((l) => new RegExp(`^\\s*F${n}\\s*[:\\s]`, "i").test(l) && !new RegExp(`F${n}\\s*:\\s*[0-9.]+\\s*/\\s*20\\.?\\s*F[1-5]\\b`, "i").test(l));
  if (!line) return "";
  const m = line.match(new RegExp(`F${n}\\s*[:\\s]\\s*[0-9]+(?:\\.[0-9]+)?\\s*/\\s*20\\.?\\s*(.*)$`, "i"));
  return m ? cleanText(m[1]) : "";
}

function reportFilterScore(md, n) {
  const m = md.match(new RegExp(`F${n}\\s*[:\\s]\\s*([0-9]+(?:\\.[0-9]+)?)\\s*/\\s*20`, "i"));
  return m ? Number(m[1]) : null;
}

function sentencesOf(text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => cleanText(s))
    .filter(Boolean);
}

/** Scorecard fields copied from the saved report. Text is not rescored or rewritten. */
export function scorecardFromRecord(d) {
  const md = reportOf(d);
  const scores = d.scores && typeof d.scores === "object" ? d.scores : {};
  const why = labeledBlock(md, ["WHY", "Why it will fail", "Why it will pass", "Why it will pass or fail", "Why"]);
  const improve = labeledBlock(md, ["IMPROVE", "Improve"]) || labeledBlock(md, ["What to fix", "How to improve the score", "How to improve"]) || labeledBlock(md, ["Do this"]);
  const savedScore = reportScore(md);
  const filters = ["f1", "f2", "f3", "f4", "f5"].map((key, i) => {
    const n = i + 1;
    const stored = scores[key] && typeof scores[key] === "object" ? scores[key] : {};
    const fromReport = reportFilterLine(md, n);
    const score = fromReport ? fromReport.score : stored.score != null && stored.score !== "" ? stored.score : reportFilterScore(md, n) ?? d.filterScores?.[i] ?? "";
    const reason = fromReport ? fromReport.reason : savedText(stored.reason) || reportFilterReason(md, n);
    const max = fromReport ? fromReport.max : stored.max != null && stored.max !== "" ? stored.max : 20;
    return { key: FILTER_NAMES[key], score, max, reason };
  });
  const cutoff = [];
  const gate = [];
  const pushUnique = (list, line) => {
    const text = cleanText(line);
    if (text && !list.includes(text)) list.push(text);
  };
  for (const line of md.split("\n")) {
    if (/^\s*CUTOFF\s*:/i.test(line)) pushUnique(cutoff, line.replace(/^\s*CUTOFF\s*:\s*/i, ""));
    if (/^\s*gates?\s*:/i.test(line) || /^\s*GATE\s*:/i.test(line)) pushUnique(gate, line.replace(/^\s*(GATE|Gates?)\s*:\s*/i, ""));
  }
  if (filters.some((f) => Number(f.score) < 5)) {
    for (const sentence of sentencesOf(why || md)) {
      if (/cutoff|below the 5|below 5/i.test(sentence)) pushUnique(cutoff, sentence);
    }
    if (!cutoff.length) {
      for (const f of filters) {
        if (Number(f.score) < 5) pushUnique(cutoff, `${f.key} ${f.score} / ${f.max}. ${f.reason}`);
      }
    }
  }
  if (!gate.length) {
    for (const sentence of sentencesOf(md)) {
      if (/gate fail|gate failed|failed gate|calculator flag|contradict/i.test(sentence)) pushUnique(gate, sentence);
    }
  }
  const totalMax = savedScore ? savedScore.max : d.totalMax != null && d.totalMax !== "" ? d.totalMax : 100;
  const verdict = reportVerdict(md) || cleanText(d.skillVerdict || d.verdict || "");
  return {
    proposition: cleanText(d.proposition || "Untitled idea"),
    division: cleanText(d.division || ""),
    owner: cleanText(d.submittedBy || d.ownerName || d.owner || ""),
    team: cleanText(d.submittedTeam || d.team || ""),
    date: scorecardDate(d.recordedAt),
    score: savedScore ? savedScore.score : d.total,
    totalMax,
    verdict,
    why,
    whyTitle: whyTitle(verdict),
    improve,
    improvePoints: improvePoints(improve),
    improveFallback: !improve,
    biggestGap: labeledBlock(md, ["Biggest gap"]) || savedText(d.biggestGap || d.biggest_gap || ""),
    assumptions: labeledBlock(md, ["Assumptions"]),
    filters,
    cutoff,
    gate,
    ideaId: d.ideaId || d.id || "",
    version: d.version != null ? d.version : "",
  };
}

function textHeight(doc, text, font, size, width) {
  if (!text) return 0;
  doc.font(font).fontSize(size);
  return doc.heightOfString(String(text), { width });
}

function measureCard(doc, card, style) {
  let y = 32;
  y += textHeight(doc, card.proposition, "Helvetica-Bold", style.title, WIDTH) + 2;
  const meta = [card.division, card.owner, card.team, card.date].filter(Boolean).join("   ");
  y += textHeight(doc, meta, "Helvetica", style.meta, WIDTH) + style.gap;
  y += Math.max(style.score, style.badge + 10) + style.gap;
  y += style.label + 2;
  y += textHeight(doc, card.why, "Helvetica", style.body, WIDTH) + style.gap;
  y += style.label + 2;
  const points = card.improvePoints.length ? card.improvePoints : [IMPROVE_FALLBACK];
  for (const point of points) y += textHeight(doc, point, "Helvetica", style.body, WIDTH) + 1;
  y += style.gap;
  for (const f of card.filters) {
    const reasonH = textHeight(doc, f.reason, "Helvetica", style.filter, WIDTH - style.pad * 2);
    y += style.pad + style.filter + 2 + reasonH + style.pad + style.cardGap;
  }
  if (card.biggestGap) {
    y += style.label + 2 + textHeight(doc, card.biggestGap, "Helvetica", style.body, WIDTH) + style.gap;
  }
  if (card.assumptions) {
    y += style.label + 2 + textHeight(doc, card.assumptions, "Helvetica", style.body, WIDTH) + style.gap;
  }
  for (const line of card.cutoff) {
    y += style.label + 2 + textHeight(doc, line, "Helvetica", style.body, WIDTH) + style.gap;
  }
  for (const line of card.gate) {
    y += style.label + 2 + textHeight(doc, line, "Helvetica", style.body, WIDTH) + style.gap;
  }
  return y;
}

function drawWrapped(doc, text, x, y, width, font, size, color) {
  if (!text) return y;
  doc.font(font).fontSize(size).fillColor(color).text(String(text), x, y, { width, lineBreak: true });
  return doc.y;
}

function drawScorecard(doc, card, style) {
  let y = 32;
  y = drawWrapped(doc, card.proposition, LEFT, y, WIDTH, "Helvetica-Bold", style.title, "#1a1a1a") + 2;
  const meta = [
    card.division ? `Division ${card.division}` : "",
    card.owner ? `Owner ${card.owner}` : "",
    card.team ? `Team ${card.team}` : "",
    card.date ? `Date ${card.date}` : "",
  ].filter(Boolean).join("    ");
  y = drawWrapped(doc, meta, LEFT, y, WIDTH, "Helvetica", style.meta, "#555555") + style.gap;

  const scoreText = card.score == null || card.score === "" ? "" : String(card.score);
  doc.font("Helvetica-Bold").fontSize(style.score).fillColor("#1a1a1a").text(scoreText, LEFT, y, { lineBreak: false });
  const scoreW = doc.widthOfString(scoreText || "0");
  doc.font("Helvetica").fontSize(style.body).fillColor("#555555").text(`/ ${card.totalMax}`, LEFT + scoreW + 6, y + style.score - style.body - 2, { lineBreak: false });
  const verdict = card.verdict || "";
  const badgeColor = { GO: "#1f7a3d", WATCH: "#b7791f", "NO-GO": "#b3261e" }[verdict] || "#333333";
  doc.font("Helvetica-Bold").fontSize(style.badge);
  const badgeW = Math.max(72, doc.widthOfString(verdict) + 22);
  const badgeH = style.badge + 10;
  const badgeX = LEFT + Math.max(160, scoreW + 70);
  doc.roundedRect(badgeX, y + 2, badgeW, badgeH, 6).fill(badgeColor);
  doc.fillColor("#ffffff").text(verdict, badgeX, y + 7, { width: badgeW, align: "center", lineBreak: false });
  y += Math.max(style.score, badgeH) + style.gap;

  doc.font("Helvetica-Bold").fontSize(style.label).fillColor("#555555").text(card.whyTitle, LEFT, y, { lineBreak: false });
  y += style.label + 2;
  if (card.why) y = drawWrapped(doc, card.why, LEFT, y, WIDTH, "Helvetica", style.body, "#222222");
  y += style.gap;
  doc.font("Helvetica-Bold").fontSize(style.label).fillColor("#555555").text("What to do to improve", LEFT, y, { lineBreak: false });
  y += style.label + 2;
  const points = card.improvePoints.length ? card.improvePoints : [IMPROVE_FALLBACK];
  for (const point of points) y = drawWrapped(doc, point, LEFT, y, WIDTH, "Helvetica", style.body, "#222222") + 1;
  y += style.gap;
  for (const f of card.filters) {
    const reasonH = textHeight(doc, f.reason, "Helvetica", style.filter, WIDTH - style.pad * 2);
    const cardH = style.pad + style.filter + 2 + reasonH + style.pad;
    doc.roundedRect(LEFT, y, WIDTH, cardH, 4).lineWidth(0.6).strokeColor("#dddddd").stroke();
    doc.font("Helvetica-Bold").fontSize(style.filter).fillColor("#1a1a1a").text(`${f.key}   ${f.score} / ${f.max}`, LEFT + style.pad, y + style.pad, { lineBreak: false });
    if (f.reason) drawWrapped(doc, f.reason, LEFT + style.pad, y + style.pad + style.filter + 2, WIDTH - style.pad * 2, "Helvetica", style.filter, "#333333");
    y += cardH + style.cardGap;
  }
  if (card.biggestGap) {
    doc.font("Helvetica-Bold").fontSize(style.label).fillColor("#555555").text("Biggest gap", LEFT, y, { lineBreak: false });
    y += style.label + 2;
    y = drawWrapped(doc, card.biggestGap, LEFT, y, WIDTH, "Helvetica", style.body, "#222222") + style.gap;
  }
  if (card.assumptions) {
    doc.font("Helvetica-Bold").fontSize(style.label).fillColor("#555555").text("Assumptions", LEFT, y, { lineBreak: false });
    y += style.label + 2;
    y = drawWrapped(doc, card.assumptions, LEFT, y, WIDTH, "Helvetica", style.body, "#222222") + style.gap;
  }
  for (const line of card.cutoff) {
    doc.font("Helvetica-Bold").fontSize(style.label).fillColor("#b3261e").text("Cutoff", LEFT, y, { lineBreak: false });
    y += style.label + 2;
    y = drawWrapped(doc, line, LEFT, y, WIDTH, "Helvetica", style.body, "#b3261e") + style.gap;
  }
  for (const line of card.gate) {
    doc.font("Helvetica-Bold").fontSize(style.label).fillColor("#b3261e").text("Gate", LEFT, y, { lineBreak: false });
    y += style.label + 2;
    y = drawWrapped(doc, line, LEFT, y, WIDTH, "Helvetica", style.body, "#333333") + style.gap;
  }
  return y;
}

function drawOutputFooter(doc, card) {
  const id = card.ideaId || "";
  const ver = card.version !== "" && card.version != null ? ` v${card.version}` : "";
  const line = latin(`Generated from the saved record ${id}${ver}`);
  const savedBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  doc.font("Helvetica").fontSize(8).fillColor("#666666").text(line, LEFT, 808, { width: 360, lineBreak: false });
  doc.text("Page 1 of 1", LEFT, 808, { width: WIDTH, align: "right", lineBreak: false });
  doc.page.margins.bottom = savedBottom;
}

function paintScorecard(doc, d) {
  const card = scorecardFromRecord(d);
  let chosen = STYLES[STYLES.length - 1];
  for (const style of STYLES) {
    if (measureCard(doc, card, style) <= CONTENT_BOTTOM) {
      chosen = style;
      break;
    }
  }
  const savedBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  drawScorecard(doc, card, chosen);
  doc.page.margins.bottom = savedBottom;
  drawOutputFooter(doc, card);
}

async function outputPdfFor(docs) {
  const { doc, done } = newDoc(28);
  docs.forEach((d, i) => {
    if (i > 0) doc.addPage();
    paintScorecard(doc, d);
  });
  doc.end();
  return done;
}

async function pdfFor(docs, kind) {
  if (kind !== "inputs") return outputPdfFor(docs);
  const { doc, done } = newDoc();
  docs.forEach((d, i) => {
    if (i > 0) doc.addPage();
    head(doc, d, "ENTERED INPUTS");
    inputsBody(doc, d);
  });
  footers(doc, docs[docs.length - 1] || {});
  doc.end();
  return done;
}

function xlsxFor(docs, single) {
  const wb = XLSX.utils.book_new();
  if (single) {
    const d = docs[0];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Field", "Value"], ...Object.entries(d.inputs || {}).map(([k, v]) => [k, v == null || v === "" ? "Not provided" : flat(v)])]), "Inputs");
  } else {
    const rows = docs.map((d) => ({
      Proposition: d.proposition, "Submitted by": d.submittedBy, Team: d.submittedTeam, Recorded: d.recordedAt,
      ...Object.fromEntries(Object.entries(d.inputs || {}).map(([k, v]) => [k, flat(v)])),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Inputs");
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function singlePdfName(one, kind) {
  const slug = propositionSlug(one.proposition);
  const day = fileDate(one.recordedAt);
  if (kind === "inputs") return `6F_${slug}_${day}_Input.pdf`;
  return `6F_${slug}_${day}_Report.pdf`;
}

/** kind: output | inputs | inputs-xlsx | month-output | month-inputs | month-inputs-xlsx */
export async function buildSkillDownload(kind, docs, monthKey = "") {
  if (!docs.length) throw Object.assign(new Error("Nothing to export."), { userFacing: true });
  const month = safeName(monthKey || "month");
  const one = docs[0];
  switch (kind) {
    case "output":
      return { type: "application/pdf", name: singlePdfName(one, "output"), body: await pdfFor([one], "output") };
    case "inputs":
      return { type: "application/pdf", name: singlePdfName(one, "inputs"), body: await pdfFor([one], "inputs") };
    case "inputs-xlsx":
      return { type: XLSX_TYPE, name: `inputs_${safeName(one.proposition)}.xlsx`, body: xlsxFor([one], true) };
    case "month-output":
      return { type: "application/pdf", name: `6-filter-month-${month}-output.pdf`, body: await pdfFor(docs, "output") };
    case "month-inputs":
      return { type: "application/pdf", name: `6-filter-month-${month}-inputs.pdf`, body: await pdfFor(docs, "inputs") };
    case "month-inputs-xlsx":
      return { type: XLSX_TYPE, name: `skill-inputs-${month}.xlsx`, body: xlsxFor(docs, false) };
    default:
      throw Object.assign(new Error("Unknown download."), { userFacing: true });
  }
}
