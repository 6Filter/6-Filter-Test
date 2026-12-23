/** Server-side downloads for skill screenings (PDF and Excel). The browser only receives a finished file,
 *  so a long report can never freeze the Logs page. Reads the same data the Logs page shows. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fonts", "fraunces");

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
const CONTENT_BOTTOM = 808;
const CREAM = "#F4EFE6";
const INK = "#1C1917";
const GREY = "#8A8175";
const RULE = "#D3C8B6";
const GOLD = "#A6844A";
const TRACK = "#E6DACA";
const BAR = "#2C2824";
const GOLD_BAR = "#C4A265";
const STYLES = [
  { kicker: 8.5, title: 32, meta: 10, score: 70, slash: 13, badge: 10, label: 8.5, body: 11, filter: 12, reason: 9, gap: 14, rowPad: 12, barH: 8 },
  { kicker: 8, title: 26, meta: 9, score: 56, slash: 11, badge: 9, label: 8, body: 9.5, filter: 10, reason: 8, gap: 10, rowPad: 8, barH: 6.5 },
  { kicker: 7.5, title: 24, meta: 8.5, score: 50, slash: 11, badge: 8, label: 7.5, body: 9, filter: 10, reason: 7.5, gap: 8, rowPad: 6, barH: 6 },
  { kicker: 7, title: 22, meta: 8, score: 44, slash: 10, badge: 8, label: 7, body: 8.5, filter: 9, reason: 7, gap: 7, rowPad: 5, barH: 5.5 },
  { kicker: 7, title: 20, meta: 8, score: 40, slash: 10, badge: 7.5, label: 7, body: 8, filter: 9, reason: 6.5, gap: 6, rowPad: 4, barH: 5 },
  { kicker: 6.5, title: 18, meta: 7.5, score: 34, slash: 9, badge: 7, label: 6.5, body: 7.5, filter: 8, reason: 6, gap: 5, rowPad: 3, barH: 4.5 },
  { kicker: 6, title: 16, meta: 7, score: 30, slash: 8, badge: 6.5, label: 6, body: 7, filter: 8, reason: 5.5, gap: 4, rowPad: 2, barH: 4 },
  { kicker: 6, title: 14, meta: 6.5, score: 26, slash: 8, badge: 6, label: 6, body: 6.5, filter: 7, reason: 5, gap: 3, rowPad: 2, barH: 3.5 },
  { kicker: 5.5, title: 13, meta: 6, score: 22, slash: 7, badge: 5.5, label: 5.5, body: 6, filter: 6.5, reason: 4.5, gap: 2, rowPad: 1.5, barH: 3 },
  { kicker: 5, title: 12, meta: 5.5, score: 20, slash: 7, badge: 5, label: 5, body: 5.5, filter: 6, reason: 4, gap: 2, rowPad: 1, barH: 3 },
];
const IMPROVE_FALLBACK = "No improvement recorded. Resubmit the idea to get one.";
const NEXT_LABEL = "SCORE|VERDICT|WHY|IMPROVE|WEIGHT|F[1-5]|CUTOFF|GATE|Gates?|Assumptions|Biggest gap|All input|What to fix|Do this|Why it will fail|Why it will pass(?: or fail)?|How to improve(?: the score)?|Why|Improve|Weight";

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
  let fallback = null;
  for (const line of String(md || "").split("\n")) {
    const m = line.match(new RegExp(`^\\s*F${n}\\s*[:\\s]\\s*([0-9]+(?:\\.[0-9]+)?)\\s*/\\s*([0-9]+)\\s*[.:]?\\s*(.*)$`, "i"));
    if (m && !new RegExp(`F${n}\\s*:\\s*[0-9.]+\\s*/\\s*20\\.?\\s*F[1-5]\\b`, "i").test(line)) {
      const found = { score: m[1], max: m[2], reason: savedText(m[3]), line };
      if (/(?:^|[\s.;])(?:Wrong|Fix)\s*:/i.test(line)) return found;
      if (!fallback) fallback = found;
    }
  }
  return fallback;
}

function clauseText(line, label) {
  const re = new RegExp(`(?:^|[\\s.;])${label}\\s*:\\s*([\\s\\S]*?)(?=\\s*(?:;\\s*)?(?:Right|Wrong|Fix)\\s*:|$)`, "i");
  const match = String(line || "").match(re);
  return match ? savedText(match[1]) : "";
}

/** Saved Wrong and Fix clauses for one filter. The words stay as the skill wrote them. */
function filterAdvice(line) {
  const wrong = clauseText(line, "Wrong");
  const fix = clauseText(line, "Fix");
  const fixShown = /^keep as is\.?$/i.test(fix) ? "Nothing to fix" : fix;
  return { wrong, fix, fixShown };
}

function reasonIsAdviceOnly(reason) {
  const text = String(reason || "").trim();
  if (!text) return false;
  const stripped = text
    .replace(/^\(capped\)\.?\s*/i, "")
    .replace(/(?:^|[\s.;])(?:Right|Wrong|Fix)\s*:\s*[\s\S]*?(?=\s*(?:;\s*)?(?:Right|Wrong|Fix)\s*:|$)/gi, "")
    .replace(/[.;\s]+/g, "")
    .trim();
  return stripped === "";
}

/** Keep the saved filter reason. Drop Right, Wrong, and Fix clauses so they are not repeated beside the bar. */
function reasonWithoutAdvice(reason) {
  const text = savedText(reason);
  const at = text.search(/(?:^|[\s.;])(?:Right|Wrong|Fix)\s*:/i);
  if (at < 0) return text;
  let head = text.slice(0, at).trim();
  if (/[.;]/.test(text.charAt(at))) head = `${head}${text.charAt(at)}`.trim();
  return head;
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

function weightText(v) {
  const text = cleanText(v);
  if (!text) return "";
  const grams = text.match(/^([0-9]+(?:\.[0-9]+)?)\s*g$/i);
  return grams ? `${grams[1]}g` : text;
}

/** Saved weight only. A missing value stays blank so the PDF can omit the line. */
function recordWeight(d, md) {
  const inputs = d.inputs && typeof d.inputs === "object" ? d.inputs : {};
  const report = md.match(/(?:^|\n)\s*(?:\*\*)?(?:WEIGHT|Weight)(?:\*\*)?\s*:\s*([^\n]+)/);
  const candidates = [
    d.weight,
    d.gramClass,
    d.ideaWeight,
    d.ideaScale,
    report ? report[1] : "",
    inputs.Weight,
    inputs.weight,
    inputs["Idea weight"],
    inputs.gramClass,
  ];
  for (const value of candidates) {
    const text = weightText(value);
    if (text) return text;
  }
  return "";
}

function filterAlert(score, reason, stored) {
  if (stored && (stored.failed || stored.capped || stored.cap)) return true;
  const n = Number(score);
  if (Number.isFinite(n) && n < 5) return true;
  return /\b(cap(?:ped)?|fail(?:ed|s)?|fatal|cutoff)\b/i.test(String(reason || ""));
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
    const advice = filterAdvice(fromReport ? fromReport.line : "");
    const reportReason = fromReport ? fromReport.reason : "";
    const chosenReason = fromReport && !reasonIsAdviceOnly(reportReason)
      ? reportReason
      : savedText(stored.reason) || reportFilterReason(md, n);
    const reason = reasonWithoutAdvice(chosenReason) || reasonWithoutAdvice(stored.reason) || reasonWithoutAdvice(reportReason);
    const max = fromReport ? fromReport.max : stored.max != null && stored.max !== "" ? stored.max : 20;
    return {
      key: FILTER_NAMES[key],
      score,
      max,
      reason,
      wrong: advice.wrong,
      fix: advice.fixShown,
      alert: filterAlert(score, `${reason} ${advice.wrong}`, stored),
    };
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
    weight: recordWeight(d, md),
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

const LEFT_COL = 188;
const RIGHT_X = LEFT + LEFT_COL + 18;
const RIGHT_W = LEFT + WIDTH - RIGHT_X;
const CODE_W = 28;
const SCORE_W = 46;
const BAR_W = 78;
const REASON_X = LEFT + CODE_W + SCORE_W + BAR_W + 16;
const REASON_W = LEFT + WIDTH - REASON_X;

function registerReportFonts(doc) {
  doc.registerFont("Display", path.join(FONT_DIR, "Fraunces72pt-Regular.otf"));
  doc.registerFont("DisplayBold", path.join(FONT_DIR, "Fraunces72pt-Bold.otf"));
  doc.registerFont("Body", path.join(FONT_DIR, "Fraunces9pt-Regular.otf"));
  doc.registerFont("BodyBold", path.join(FONT_DIR, "Fraunces9pt-SemiBold.otf"));
}

function improveLines(card) {
  return card.improvePoints.length ? card.improvePoints : [IMPROVE_FALLBACK];
}

function rightColumnHeight(doc, card, style) {
  let h = style.label + 4;
  h += textHeight(doc, card.why, "Body", style.body, RIGHT_W) + style.gap;
  h += style.label + 4;
  for (const point of improveLines(card)) h += textHeight(doc, point, "Body", style.body, RIGHT_W) + 2;
  return h;
}

function leftColumnHeight(style) {
  return style.score + 10 + style.badge + 12;
}

function adviceLines(filter) {
  const lines = [];
  if (filter.wrong) lines.push(`Why it failed: ${filter.wrong}`);
  if (filter.fix) lines.push(`How to improve: ${filter.fix}`);
  return lines;
}

function filterRowHeight(doc, filter, style, rowPad) {
  const reasonH = textHeight(doc, filter.reason, "Body", style.reason, REASON_W);
  let adviceH = 0;
  for (const line of adviceLines(filter)) adviceH += textHeight(doc, line, "Body", style.reason, WIDTH) + 1;
  return rowPad + Math.max(style.filter, style.reason, reasonH, style.barH) + (adviceH ? adviceH + 2 : 0) + rowPad;
}

function measureCard(doc, card, style, rowPad = style.rowPad) {
  let y = 32;
  y += style.kicker + 10;
  y += textHeight(doc, card.proposition, "Display", style.title, WIDTH) + 8;
  y += 10;
  if (card.weight) y += style.meta + 6;
  y += style.meta + 12;
  y += Math.max(leftColumnHeight(style), rightColumnHeight(doc, card, style)) + style.gap;
  if (card.biggestGap) {
    y += style.label + 3 + textHeight(doc, card.biggestGap, "Body", style.reason, WIDTH) + style.gap;
  }
  y += style.label + 10;
  for (const filter of card.filters) y += filterRowHeight(doc, filter, style, rowPad);
  return y;
}

function drawWrapped(doc, text, x, y, width, font, size, color) {
  if (!text) return y;
  doc.font(font).fontSize(size).fillColor(color).text(String(text), x, y, { width, lineBreak: true });
  return doc.y;
}

function drawRule(doc, y) {
  doc.moveTo(LEFT, y).lineTo(LEFT + WIDTH, y).lineWidth(0.4).strokeColor(RULE).stroke();
}

function drawMetaPair(doc, label, value, x, y, style) {
  if (!value) return x;
  doc.font("Body").fontSize(style.meta).fillColor(GREY).text(label, x, y, { lineBreak: false });
  const labelW = doc.widthOfString(label);
  doc.fillColor(INK).text(String(value), x + labelW + 4, y, { lineBreak: false });
  return x + labelW + 4 + doc.widthOfString(String(value)) + 16;
}

function drawScorecard(doc, card, style, rowPad) {
  doc.rect(0, 0, PAGE_W, PAGE_H).fill(CREAM);
  let y = 32;
  doc.font("Body").fontSize(style.kicker).fillColor(GREY).text("SIX-FILTER SCREENING REPORT", LEFT, y, {
    characterSpacing: 1.5,
    lineBreak: false,
  });
  y += style.kicker + 10;
  y = drawWrapped(doc, card.proposition, LEFT, y, WIDTH, "Display", style.title, INK) + 8;
  drawRule(doc, y);
  y += 10;
  if (card.weight) {
    drawMetaPair(doc, "Weight:", card.weight, LEFT, y, style);
    y += style.meta + 6;
  }
  let metaX = LEFT;
  metaX = drawMetaPair(doc, "Division", card.division, metaX, y, style);
  metaX = drawMetaPair(doc, "Owner", card.owner, metaX, y, style);
  metaX = drawMetaPair(doc, "Team", card.team, metaX, y, style);
  drawMetaPair(doc, "Date", card.date, metaX, y, style);
  y += style.meta + 8;
  drawRule(doc, y);
  y += 12;

  const blockTop = y;
  const scoreText = card.score == null || card.score === "" ? "" : String(card.score);
  doc.font("Display").fontSize(style.score).fillColor(INK).text(scoreText, LEFT, y, { lineBreak: false });
  const scoreW = doc.widthOfString(scoreText || "0");
  const slash = `/ ${card.totalMax || 100}`;
  doc.font("Body").fontSize(style.slash).fillColor(GREY).text(slash, LEFT + scoreW + 6, y + style.score - style.slash - 6, { lineBreak: false });
  const verdict = String(card.verdict || "").toUpperCase();
  const badgeY = y + style.score + 8;
  doc.font("BodyBold").fontSize(style.badge);
  const badgeW = Math.max(78, doc.widthOfString(verdict) + 22);
  const badgeH = style.badge + 10;
  doc.roundedRect(LEFT, badgeY, badgeW, badgeH, 1).lineWidth(0.8).strokeColor(GOLD).stroke();
  doc.fillColor(INK).text(verdict, LEFT, badgeY + 5, { width: badgeW, align: "center", characterSpacing: 1.2, lineBreak: false });

  let rightY = blockTop;
  doc.font("Body").fontSize(style.label).fillColor(GREY).text("WHY", RIGHT_X, rightY, { characterSpacing: 1.4, lineBreak: false });
  rightY += style.label + 4;
  if (card.why) rightY = drawWrapped(doc, card.why, RIGHT_X, rightY, RIGHT_W, "Body", style.body, INK);
  rightY += style.gap;
  doc.font("Body").fontSize(style.label).fillColor(GREY).text("HOW TO IMPROVE", RIGHT_X, rightY, { characterSpacing: 1.4, lineBreak: false });
  rightY += style.label + 4;
  for (const point of improveLines(card)) rightY = drawWrapped(doc, point, RIGHT_X, rightY, RIGHT_W, "Body", style.body, INK) + 2;

  y = Math.max(badgeY + badgeH, rightY) + style.gap;
  if (card.biggestGap) {
    doc.font("Body").fontSize(style.label).fillColor(GREY).text("BIGGEST GAP", LEFT, y, { characterSpacing: 1.4, lineBreak: false });
    y += style.label + 3;
    y = drawWrapped(doc, card.biggestGap, LEFT, y, WIDTH, "Body", style.reason, INK) + style.gap;
  }

  doc.font("Body").fontSize(style.label).fillColor(GREY).text("SCORE BY FILTER", LEFT, y, { characterSpacing: 1.4, lineBreak: false });
  y += style.label + 6;
  drawRule(doc, y);
  y += 2;
  card.filters.forEach((filter, index) => {
    const rowH = filterRowHeight(doc, filter, style, rowPad);
    const textY = y + rowPad;
    doc.font("DisplayBold").fontSize(style.filter).fillColor(INK).text(filter.key, LEFT, textY, { lineBreak: false });
    doc.font("Body").fontSize(style.reason).fillColor(INK).text(`${filter.score} / ${filter.max}`, LEFT + CODE_W, textY + 1, { lineBreak: false });
    const barX = LEFT + CODE_W + SCORE_W;
    const barY = textY + Math.max(0, (style.filter - style.barH) / 2);
    const max = Number(filter.max) > 0 ? Number(filter.max) : 20;
    const pct = Math.max(0, Math.min(1, Number(filter.score) / max || 0));
    doc.roundedRect(barX, barY, BAR_W, style.barH, style.barH / 2).fill(TRACK);
    if (pct > 0) {
      const fillW = Math.max(style.barH, BAR_W * pct);
      doc.roundedRect(barX, barY, fillW, style.barH, style.barH / 2).fill(filter.alert ? GOLD_BAR : BAR);
    }
    if (filter.reason) drawWrapped(doc, filter.reason, REASON_X, textY, REASON_W, "Body", style.reason, INK);
    const reasonH = textHeight(doc, filter.reason, "Body", style.reason, REASON_W);
    let adviceY = textY + Math.max(style.filter, style.reason, reasonH, style.barH) + 2;
    for (const line of adviceLines(filter)) {
      adviceY = drawWrapped(doc, line, LEFT, adviceY, WIDTH, "Body", style.reason, INK) + 1;
    }
    y += rowH;
    if (index < card.filters.length - 1) drawRule(doc, y);
  });
  return y;
}

function paintScorecard(doc, d) {
  registerReportFonts(doc);
  const card = scorecardFromRecord(d);
  let chosen = STYLES[STYLES.length - 1];
  for (const style of STYLES) {
    if (measureCard(doc, card, style) <= CONTENT_BOTTOM) {
      chosen = style;
      break;
    }
  }
  const natural = measureCard(doc, card, chosen);
  const extra = Math.max(0, CONTENT_BOTTOM - natural);
  let rowPad = chosen.rowPad + Math.min(8, extra / 10);
  if (measureCard(doc, card, chosen, rowPad) > CONTENT_BOTTOM) rowPad = chosen.rowPad;
  const savedBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  drawScorecard(doc, card, chosen, rowPad);
  doc.page.margins.bottom = savedBottom;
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
