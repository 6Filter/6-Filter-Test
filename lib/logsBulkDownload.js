/**
 * POST /api/logs/bulk-download — one zip of Output PDFs, Inputs Excel, or Input PDFs.
 * Visibility is checked per id. Hidden ids are skipped. Files are cached by idea id and version.
 */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";
import { authRequired } from "./auth.js";
import { canAccessIdea } from "./propositionAccess.js";
import { getPropositionById, initDb, query, usingPostgres } from "./db.js";
import { getSkillIdeaForWeb } from "./skillScreenings.js";
import { buildSkillDownload } from "./skillIdeaDownloads.js";
import { getOrBuildIdeaPdf } from "./ideaFileAccess.js";
import { buildExportWorkbook } from "./logExport.js";
import { createZipWriter } from "./zipStream.js";
import { readJsonBody, sendJson } from "./http.js";

const KINDS = new Set(["output_pdf", "inputs_excel", "input_pdf"]);
const MAX_IDS = 200;
const progress = new Map();
const memoryCache = new Map();
export const bulkDownloadCacheStats = { hits: 0, misses: 0 };

let cacheReady = null;
let outputCacheCleared = false;

/** Drop cached Output PDFs keyed by idea id and version. Input files stay. */
export async function clearLogsOutputPdfCache() {
  for (const key of [...memoryCache.keys()]) {
    if (key.endsWith("|output_pdf")) memoryCache.delete(key);
  }
  if (!usingPostgres()) return;
  await ensureCache();
  await query(`DELETE FROM logs_file_cache WHERE kind = 'output_pdf'`);
}

async function clearLogsOutputPdfCacheOnce() {
  if (outputCacheCleared) return;
  await clearLogsOutputPdfCache();
  outputCacheCleared = true;
}

function progressKey(user, progressId) {
  return `${String(user?.email || user?.id || "")}:${String(progressId || "")}`;
}

export function readBulkDownloadProgress(user, progressId) {
  return progress.get(progressKey(user, progressId)) || null;
}

function setProgress(user, progressId, patch) {
  if (!progressId) return;
  const key = progressKey(user, progressId);
  progress.set(key, { ...(progress.get(key) || {}), ...patch });
}

async function ensureCache() {
  if (!usingPostgres()) return;
  if (cacheReady) return cacheReady;
  cacheReady = (async () => {
    await initDb();
    await query(`CREATE TABLE IF NOT EXISTS logs_file_cache (
      idea_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      kind TEXT NOT NULL,
      filename TEXT NOT NULL,
      body BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (idea_id, version, kind)
    )`);
  })().catch((e) => {
    cacheReady = null;
    throw e;
  });
  return cacheReady;
}

function cacheKey(ideaId, version, kind) {
  return `${ideaId}|${version}|${kind}`;
}

async function loadCache(ideaId, version, kind) {
  await ensureCache();
  if (usingPostgres()) {
    const rows = await query(
      `SELECT filename, body FROM logs_file_cache WHERE idea_id = $1 AND version = $2 AND kind = $3`,
      [ideaId, version, kind]
    );
    const row = rows[0];
    if (!row) return null;
    return { filename: row.filename, body: Buffer.isBuffer(row.body) ? row.body : Buffer.from(row.body) };
  }
  return memoryCache.get(cacheKey(ideaId, version, kind)) || null;
}

async function saveCache(ideaId, version, kind, filename, body) {
  await ensureCache();
  if (usingPostgres()) {
    await query(
      `INSERT INTO logs_file_cache (idea_id, version, kind, filename, body)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (idea_id, version, kind) DO UPDATE SET filename = EXCLUDED.filename, body = EXCLUDED.body`,
      [ideaId, version, kind, filename, body]
    );
    return;
  }
  memoryCache.set(cacheKey(ideaId, version, kind), { filename, body });
}

export function safeDownloadName(name) {
  return String(name || "idea")
    .trim()
    .replace(/[^\w\-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60) || "idea";
}

function blankToNotProvided(value) {
  if (value == null || value === "") return "Not provided";
  return value;
}

export function propositionInputsExcel(proposition) {
  return XLSX.write(buildExportWorkbook([proposition], { blankAs: "Not provided" }), { type: "buffer", bookType: "xlsx" });
}

function pdfBuffer(lines) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font("Helvetica-Bold").fontSize(16).text(String(lines[0] || "Idea"));
    doc.moveDown(0.4).font("Helvetica").fontSize(10);
    for (const line of lines.slice(1)) doc.text(String(line || "Not provided"));
    doc.end();
  });
}

function propositionPdf(doc, kind) {
  const title = doc.name || "Untitled idea";
  if (kind === "input_pdf") {
    const flat = flattenProposition(doc);
    const lines = [title, `Idea id: ${doc.id}`];
    for (const col of FULL_EXPORT_COLUMNS) lines.push(`${col}: ${blankToNotProvided(flat[col])}`);
    return pdfBuffer(lines);
  }
  const verdict = doc.goNoGo?.classification || doc.classification || "";
  const score = doc.goNoGo?.score?.pct;
  return pdfBuffer([
    title,
    `Idea id: ${doc.id}`,
    `Verdict: ${verdict || "Not provided"}`,
    `Score: ${score == null ? "Not provided" : score}`,
    doc.goNoGo?.rationale || "Not provided",
  ]);
}

function hasInputs(inputs) {
  if (!inputs || typeof inputs !== "object") return false;
  return Object.values(inputs).some((v) => v != null && String(v).trim() !== "");
}

async function loadVisible(user, id) {
  if (String(id).startsWith("sf_")) {
    try {
      const doc = await getSkillIdeaForWeb(user, id);
      if (doc.deleted) return { skip: "not visible" };
      return {
        kind: "skill",
        id: doc.ideaId,
        name: doc.proposition || "Untitled idea",
        version: Number(doc.version) || 1,
        doc,
      };
    } catch {
      return { skip: "not visible" };
    }
  }
  const doc = await getPropositionById(id);
  if (!doc || !(await canAccessIdea(user, doc))) return { skip: "not visible" };
  return {
    kind: "proposition",
    id: doc.id,
    name: doc.name || "Untitled idea",
    version: Number(doc.version) || 1,
    doc,
  };
}

async function buildFile(user, item, kind) {
  if (item.kind === "skill") {
    if (kind === "inputs_excel") {
      const built = await buildSkillDownload("inputs-xlsx", [item.doc]);
      return built.body;
    }
    if (kind === "input_pdf" && !hasInputs(item.doc.inputs)) return { skip: "input not stored" };
    if (usingPostgres()) {
      const cached = await getOrBuildIdeaPdf(user, item.id, kind === "input_pdf" ? "input" : "output");
      return cached.body;
    }
    const built = await buildSkillDownload(kind === "input_pdf" ? "inputs" : "output", [item.doc]);
    return built.body;
  }
  if (kind === "inputs_excel") return propositionInputsExcel(item.doc);
  if (kind === "output_pdf" && !(item.doc.goNoGo?.classification || item.doc.classification)) {
    return { skip: "output not ready" };
  }
  return propositionPdf(item.doc, kind);
}

function extFor(kind) {
  return kind === "inputs_excel" ? "xlsx" : "pdf";
}

function csvCell(value) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export async function buildLogsBulkZip(user, ideaIds, kind, { progressId } = {}) {
  const ids = [...new Set((ideaIds || []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (!ids.length) {
    const e = new Error("Pass ideaIds.");
    e.status = 400;
    throw e;
  }
  if (ids.length > MAX_IDS) {
    const e = new Error("Max 200 ids per call.");
    e.status = 400;
    throw e;
  }
  if (!KINDS.has(kind)) {
    const e = new Error("kind must be output_pdf, inputs_excel, or input_pdf.");
    e.status = 400;
    throw e;
  }
  if (kind === "output_pdf") await clearLogsOutputPdfCacheOnce();

  const dir = await mkdtemp(path.join(tmpdir(), "logs-bulk-"));
  const zipPath = path.join(dir, "logs.zip");
  const out = createWriteStream(zipPath);
  const zip = createZipWriter((buf) => new Promise((resolve, reject) => {
    out.write(buf, (err) => (err ? reject(err) : resolve()));
  }));

  const manifest = [["file", "idea_id", "proposition", "status", "reason"]];
  const skipped = [];
  let prepared = 0;
  setProgress(user, progressId, { prepared: 0, total: ids.length, ready: false });

  try {
    for (const id of ids) {
      const item = await loadVisible(user, id);
      if (item.skip) {
        skipped.push({ id, reason: item.skip });
        manifest.push(["", id, "", "skipped", item.skip]);
      } else {
        let cached = await loadCache(item.id, item.version, kind);
        if (cached) bulkDownloadCacheStats.hits += 1;
        else {
          bulkDownloadCacheStats.misses += 1;
          const built = await buildFile(user, item, kind);
          if (built?.skip) {
            skipped.push({ id, reason: built.skip });
            manifest.push(["", id, item.name, "skipped", built.skip]);
            prepared += 1;
            setProgress(user, progressId, { prepared, total: ids.length, ready: false });
            continue;
          }
          const filename = `${safeDownloadName(item.name)}_${safeDownloadName(item.id)}_${kind}.${extFor(kind)}`;
          cached = { filename, body: built };
          await saveCache(item.id, item.version, kind, filename, built);
        }
        await zip.add(cached.filename, cached.body);
        manifest.push([cached.filename, item.id, item.name, "included", ""]);
      }
      prepared += 1;
      setProgress(user, progressId, { prepared, total: ids.length, ready: false });
    }
    const csv = manifest.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
    await zip.add("manifest.csv", Buffer.from(csv, "utf8"));
    await zip.finish();
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    const day = new Date().toISOString().slice(0, 10);
    const included = manifest.length - 1 - skipped.length;
    const filename = `Logs_${day}_${kind}_${included}ideas.zip`;
    setProgress(user, progressId, { prepared: ids.length, total: ids.length, ready: true, filename, skipped });
    return { zipPath, dir, filename, skipped, included };
  } catch (e) {
    out.destroy();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

export async function handleLogsBulkDownload(req, res, { redactSecrets }) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  try {
    if (authRequired() && !req.user) return sendJson(res, 401, { error: "Sign in required." });
    const user = req.user || { id: "open-access", email: "open-access" };
    if (req.method === "GET") {
      const url = new URL(req.url, "http://localhost");
      const progressId = url.searchParams.get("progressId") || "";
      const row = readBulkDownloadProgress(user, progressId);
      return sendJson(res, 200, row || { prepared: 0, total: 0, ready: false });
    }
    if (req.method !== "POST") return sendJson(res, 405, { error: "POST only." });
    const body = (await readJsonBody(req)) || {};
    const out = await buildLogsBulkZip(user, body.ideaIds, body.kind, { progressId: body.progressId });
    try {
      const info = await stat(out.zipPath);
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${out.filename}"`);
      res.setHeader("Content-Length", String(info.size));
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Logs-Skipped", String(out.skipped.length));
      await pipeline(createReadStream(out.zipPath), res);
    } finally {
      await rm(out.dir, { recursive: true, force: true }).catch(() => {});
    }
  } catch (e) {
    const status = e.status || 500;
    sendJson(res, status, { error: e.status ? e.message : redactSecrets(e.message) });
  }
}
