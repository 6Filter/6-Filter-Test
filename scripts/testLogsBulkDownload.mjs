/**
 * Logs bulk download: one zip, visibility skips, Inputs Excel blanks, and cache reuse.
 */
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import * as XLSXlib from "xlsx";
import { buildExportWorkbook } from "../lib/logExport.js";

const router = readFileSync(new URL("../lib/apiRouter.js", import.meta.url), "utf8");
const ui = readFileSync(new URL("../src/LogPage.jsx", import.meta.url), "utf8");
const skillUi = readFileSync(new URL("../src/SkillIdeasLog.jsx", import.meta.url), "utf8");
assert.match(router, /\/api\/logs\/bulk-download/);
assert.match(ui, /Download selected/);
assert.match(ui, /Output PDFs/);
assert.match(skillUi, /Inputs Excel/);

function readZip(buf) {
  const files = new Map();
  let offset = 0;
  while (offset + 4 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const comp = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extra = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extra;
    const packed = buf.subarray(start, start + comp);
    const body = method === 8 ? inflateRawSync(packed) : packed;
    files.set(name, body);
    offset = start + comp;
  }
  return files;
}

process.env.REQUIRE_AUTH = "true";
process.env.SESSION_SECRET ||= "bulk-download-test-secret-value";
if (!process.env.PRIMUS_DATA_DIR) {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  process.env.PRIMUS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "logs-bulk-test-"));
}
const testUrl = String(process.env.TEST_DATABASE_URL || "").trim();
if (testUrl) {
  const { openSuiteDatabase } = await import("./pgSuiteDb.mjs");
  const suite = await openSuiteDatabase(testUrl);
  process.env.DATABASE_URL = suite.url;
  process.env.PRIMUS_SCHEMA = suite.name;
  globalThis.__bulkSuite = suite;
}

const db = await import("../lib/db.js");
await db.initDb();
const { handleLogsBulkDownload, bulkDownloadCacheStats, propositionInputsExcel } = await import("../lib/logsBulkDownload.js");
const XLSX = await import("xlsx");

const owner = { id: "owner-1", email: "owner.bulk@cavinkare.com", role: "BM", name: "Owner", team: "CIA" };
const stranger = { id: "other-1", email: "other.bulk@cavinkare.com", role: "BM", name: "Other", team: "R&D" };

async function makeIdea(name, user, blank) {
  const created = await db.createProposition({
    submitterDepartment: user.team,
    submitterName: user.name,
    createdByUserId: user.id,
    createdByEmail: user.email,
  });
  await db.updateProposition(created.id, {
    ...created,
    name,
    ideaDescription: blank ? "" : `${name} description`,
    goNoGo: { classification: "GO", score: { pct: 82 }, rationale: "Saved output" },
  });
  return db.getPropositionById(created.id);
}

const a = await makeIdea("Bulk Alpha", owner, false);
const b = await makeIdea("Bulk Beta", owner, true);
const c = await makeIdea("Bulk Gamma", owner, false);
const hidden = await makeIdea("Hidden Delta", stranger, false);

async function call(user, body) {
  const chunks = [];
  const req = {
    method: "POST",
    url: "/api/logs/bulk-download",
    user,
    on(ev, fn) {
      if (ev === "data") fn(JSON.stringify(body));
      if (ev === "end") fn();
      return this;
    },
    destroy() {},
  };
  const headers = {};
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 0;
  res.setHeader = (k, v) => {
    headers[k] = v;
  };
  await handleLogsBulkDownload(req, res, { redactSecrets: (s) => s });
  const raw = Buffer.concat(chunks);
  return { status: res.statusCode, headers, raw };
}

const pdf = await call(owner, { ideaIds: [a.id, b.id, c.id], kind: "output_pdf" });
assert.equal(pdf.status, 200, pdf.raw.toString("utf8").slice(0, 200));
assert.match(String(pdf.headers["Content-Disposition"] || ""), /Logs_\d{4}-\d{2}-\d{2}_output_pdf_3ideas\.zip/);
const pdfZip = readZip(pdf.raw);
const pdfNames = [...pdfZip.keys()].filter((n) => n.endsWith(".pdf"));
assert.equal(pdfNames.length, 3, `expected 3 PDFs, got ${pdfNames.join(",")}`);
assert.ok(pdfZip.has("manifest.csv"));
const manifest = pdfZip.get("manifest.csv").toString("utf8");
assert.match(manifest, /Bulk Alpha/);
assert.match(manifest, /included/);

const mixed = await call(owner, { ideaIds: [a.id, hidden.id], kind: "output_pdf" });
assert.equal(mixed.status, 200);
const mixedZip = readZip(mixed.raw);
const mixedManifest = mixedZip.get("manifest.csv").toString("utf8");
assert.match(mixedManifest, new RegExp(`${hidden.id}.*skipped.*not visible`));
assert.equal([...mixedZip.keys()].filter((n) => n.endsWith(".pdf")).length, 1);

const excel = await call(owner, { ideaIds: [b.id], kind: "inputs_excel" });
assert.equal(excel.status, 200);
const excelZip = readZip(excel.raw);
const xlsxName = [...excelZip.keys()].find((n) => n.endsWith(".xlsx"));
assert.ok(xlsxName);
const wb = XLSX.read(excelZip.get(xlsxName), { type: "buffer" });
const rows = XLSX.utils.sheet_to_json(wb.Sheets.Propositions, { header: 1 });
assert.ok(rows[0].includes("name"));
assert.ok(rows[0].includes("ideaDescription"));
const flat = XLSX.utils.sheet_to_json(wb.Sheets.Propositions)[0];
assert.equal(flat.ideaDescription, "Not provided");
const single = XLSX.read(propositionInputsExcel(b), { type: "buffer" });
const singleRow = XLSX.utils.sheet_to_json(single.Sheets.Propositions)[0];
assert.deepEqual(Object.keys(singleRow), Object.keys(flat));
assert.equal(singleRow.ideaDescription, "Not provided");
const rowExport = XLSXlib.read(XLSXlib.write(buildExportWorkbook([b], { blankAs: "Not provided" }), { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
const rowFlat = XLSXlib.utils.sheet_to_json(rowExport.Sheets.Propositions)[0];
assert.deepEqual(rowFlat, flat);

bulkDownloadCacheStats.hits = 0;
const again = await call(owner, { ideaIds: [a.id, b.id, c.id], kind: "output_pdf" });
assert.equal(again.status, 200);
assert.ok(bulkDownloadCacheStats.hits >= 3, `cache hits ${bulkDownloadCacheStats.hits}`);

if (globalThis.__bulkSuite) {
  await db.closeDatabase().catch(() => {});
  await globalThis.__bulkSuite.drop();
  const pg = (await import("pg")).default;
  const reset = new pg.Client({ connectionString: testUrl });
  await reset.connect();
  await reset.query("SET search_path TO public");
  await reset.end();
}

console.log("PASS testLogsBulkDownload");
