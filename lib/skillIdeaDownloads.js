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

const resubText = (d) => {
  if (!(d.resubmissions > 0)) return "";
  const ch = d.scoreChange > 0 ? `Score up ${d.scoreChange}` : d.scoreChange < 0 ? `Score down ${Math.abs(d.scoreChange)}` : "Score unchanged";
  return `${ch} after ${d.resubmissions} resubmission${d.resubmissions === 1 ? "" : "s"}`;
};

function newDoc() {
  const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true });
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
    latin(`${d.submittedBy || ""} - ${d.submittedTeam || ""} - ${d.division || ""} - recorded ${d.recordedAt ? new Date(d.recordedAt).toISOString().slice(0, 10) : ""}`)
  );
  doc.moveDown(0.6);
}

function inputsBody(doc, d) {
  for (const [k, v] of Object.entries(d.inputs || {})) {
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#222").text(latin(k), { continued: false });
    doc.font("Helvetica").fontSize(9).fillColor("#333").text(latin(show(v)), { indent: 10 });
    doc.moveDown(0.25);
  }
}

function outputBody(doc, d) {
  const color = { GO: "#1f7a3d", WATCH: "#b7791f", "NO-GO": "#b3261e" }[d.verdict] || "#333";
  doc.font("Helvetica-Bold").fontSize(24).fillColor(color).text(`${d.verdict || ""}  `, { continued: true });
  doc.fontSize(13).fillColor("#444").text(`${d.total} / ${d.totalMax}`);
  doc.moveDown(0.3).font("Helvetica").fontSize(10).fillColor("#222");
  if (d.verdictBasis === "awaiting_business_head") doc.text("Waiting for the Business Head's decision.");
  doc.font("Helvetica-Bold").text("Biggest gap: ", { continued: true }).font("Helvetica").text(latin(d.biggestGap || "none recorded"));
  const fs = d.filterScores || [];
  if (fs.length) doc.moveDown(0.3).text(latin(fs.map((s, i) => `F${i + 1}: ${s}/20`).join("   ")));
  if (d.resubmissions > 0) {
    doc.moveDown(0.5).font("Helvetica-Bold").fontSize(10).fillColor("#b7791f").text(latin(resubText(d)));
    doc.font("Helvetica").fontSize(9).fillColor("#333").text(latin((d.trail || []).map((t) => `v${t.version}: ${t.total} ${t.verdict}`).join("  ->  ")));
    for (const c of d.changeLog || []) {
      doc.moveDown(0.2).font("Helvetica-Bold").text(latin(`Version ${c.version} (${c.verdict})`));
      doc.font("Helvetica");
      for (const f of c.changedFields || []) {
        doc.text(latin(`${f.field}: ${f.old || "-"} -> ${f.new || "-"}. Reason: ${c.notes?.[f.field] || "none recorded"}`), { indent: 10 });
      }
      if (!(c.changedFields || []).length) doc.text("No input values changed.", { indent: 10 });
    }
  }
  if (d.decision) {
    doc.moveDown(0.4).font("Helvetica-Bold").fontSize(9).fillColor("#222").text(latin(`Business Head decision: ${d.decision.decision} by ${d.decision.by}. ${d.decision.comment || ""}`));
  }
  doc.moveDown(0.6).font("Helvetica").fontSize(9).fillColor("#222").text(latin(d.reportMarkdown || JSON.stringify(d.scores, null, 2)), { lineGap: 1.5 });
}

async function pdfFor(docs, kind) {
  const { doc, done } = newDoc();
  docs.forEach((d, i) => {
    if (i > 0) doc.addPage();
    head(doc, d, kind === "inputs" ? "ENTERED INPUTS" : "GO / NO-GO OUTPUT");
    if (kind === "inputs") inputsBody(doc, d);
    else outputBody(doc, d);
  });
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font("Helvetica").fontSize(7).fillColor("#888").text(`Page ${i + 1} of ${range.count}`, 40, 812, { align: "right", width: 515, lineBreak: false });
  }
  doc.end();
  return done;
}

function xlsxFor(docs, single) {
  const wb = XLSX.utils.book_new();
  if (single) {
    const d = docs[0];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Field", "Value"], ...Object.entries(d.inputs || {}).map(([k, v]) => [k, flat(v)])]), "Inputs");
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

/** kind: output | inputs | inputs-xlsx | month-output | month-inputs | month-inputs-xlsx */
export async function buildSkillDownload(kind, docs, monthKey = "") {
  if (!docs.length) throw Object.assign(new Error("Nothing to export."), { userFacing: true });
  const month = safeName(monthKey || "month");
  const one = docs[0];
  switch (kind) {
    case "output": return { type: "application/pdf", name: `6-filter-${safeName(one.proposition)}-output.pdf`, body: await pdfFor([one], "output") };
    case "inputs": return { type: "application/pdf", name: `6-filter-${safeName(one.proposition)}-inputs.pdf`, body: await pdfFor([one], "inputs") };
    case "inputs-xlsx": return { type: XLSX_TYPE, name: `inputs_${safeName(one.proposition)}.xlsx`, body: xlsxFor([one], true) };
    case "month-output": return { type: "application/pdf", name: `6-filter-month-${month}-output.pdf`, body: await pdfFor(docs, "output") };
    case "month-inputs": return { type: "application/pdf", name: `6-filter-month-${month}-inputs.pdf`, body: await pdfFor(docs, "inputs") };
    case "month-inputs-xlsx": return { type: XLSX_TYPE, name: `skill-inputs-${month}.xlsx`, body: xlsxFor(docs, false) };
    default: throw Object.assign(new Error("Unknown download."), { userFacing: true });
  }
}
