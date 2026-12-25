/**
 * Graveyard — display only. Lists rejected skill ideas the viewer may already see in Logs.
 * Does not score, and does not change a verdict or a gate.
 */
import { query } from "./db.js";

export const VERDICT_CHANGE_FALLBACK = "Not recorded for this version. Resubmit to add it";

const FILTER_TAG = Object.freeze({
  1: "F1 evidence",
  2: "F2 margin",
  3: "F3 price",
  4: "F4 risk",
  5: "F5 revenue",
});

const text = (s, n) => String(s ?? "").trim().slice(0, n);

function parseJson(s, fallback) {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}

/** Drop exact clearance numbers from a stored verdict-change action. The reason sentence keeps its own number. */
export function safeVerdictChange(raw) {
  let s = text(raw, 400);
  if (!s) return "";
  s = s.replace(
    /\b(?:at least|at most|above|below|over|under|minimum|maximum|reach(?:es|ing)?|to)\s+\d+(?:\.\d+)?\s*(?:%|percent|\/\s*20|\/\s*100|crore|cr)?/gi,
    ""
  );
  s = s.replace(/\b\d+(?:\.\d+)?\s*(?:%|percent|\/\s*20|\/\s*100)\b/gi, "");
  s = s.replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
  s = s.replace(/^[,.;:\-–—\s]+|[,.;:\-–—\s]+$/g, "").trim();
  return s;
}

export function oneReasonSentence(raw) {
  const s = text(raw, 500);
  if (!s) return "";
  const m = s.match(/^(.+?[.!?])(?:\s|$)/);
  return text(m ? m[1] : s, 280);
}

export function failedFilterTag(criticalGaps, biggestGap) {
  const bits = [...(Array.isArray(criticalGaps) ? criticalGaps : []), biggestGap].map((x) => String(x || ""));
  for (const bit of bits) {
    const m = /\bF\s*([1-5])\b/i.exec(bit);
    if (m) return FILTER_TAG[Number(m[1])];
  }
  return "Failed filter not recorded";
}

function improveFromReport(report) {
  const md = String(report || "");
  const m = md.match(/(?:^|\n)\s*(?:IMPROVE|Improve|How to improve(?: the score)?|What to fix|Do this)\s*[:\n]\s*([^\n]+)/i);
  return m ? m[1] : "";
}

/** Value stored on a new screening. Older versions are left unchanged. */
export function verdictChangeToStore(args = {}) {
  const direct = safeVerdictChange(args.verdictChange);
  if (direct) return direct;
  return safeVerdictChange(improveFromReport(args.reportMarkdown));
}

function displayChange(stored) {
  const safe = safeVerdictChange(stored);
  return safe || VERDICT_CHANGE_FALLBACK;
}

function categoryOf(inputs, fallback) {
  for (const [k, v] of Object.entries(inputs || {})) {
    if (/categor/i.test(k) && typeof v === "string" && v.trim()) return v.trim().slice(0, 80);
  }
  return String(fallback || "");
}

function cardFrom({ idea, version, versions, revived, row }) {
  const critical = parseJson(version.critical_json, []);
  const reasonSource = version.biggest_gap || (Array.isArray(critical) ? critical[0] : "") || "";
  const reason = oneReasonSentence(reasonSource) || "No fatal flaw was recorded for this version.";
  return {
    ideaId: idea.id,
    proposition: idea.proposition,
    division: idea.division || "",
    category: row?.category || categoryOf(parseJson(version.input_json, {}), idea.division),
    team: row?.submittedTeam || idea.submitted_team || idea.team || "",
    submitterName: row?.submittedBy || idea.submitted_name || idea.owner_name || "",
    screenedAt: version.created_at,
    verdict: revived ? "GO" : row?.verdict || version.verdict,
    total: Number(version.total) || 0,
    totalMax: Number(version.total_max) || 100,
    version: version.version,
    currentVersion: idea.current_version,
    reason,
    verdictChange: displayChange(version.verdict_change),
    failedFilter: failedFilterTag(critical, version.biggest_gap),
    revived: Boolean(revived),
    revivedFromVersion: revived ? version.version : null,
    linkVersion: idea.current_version,
    versions: versions.map((v) => ({ version: v.version, verdict: v.verdict })),
  };
}

/**
 * @param {object} user signed-in viewer
 * @param {{ includeWatch?: boolean }} opts
 */
export async function listGraveyardForWeb(user, { includeWatch = false } = {}) {
  const { ensureSkillSchema, listSkillIdeasForWeb } = await import("./skillScreenings.js");
  await ensureSkillSchema();
  // Same visibility as Logs. Deleted ideas are already excluded there.
  const visible = await listSkillIdeasForWeb(user, { includeDeleted: false });
  const ids = visible.map((r) => r.ideaId);
  if (!ids.length) return { cards: [], watch: [] };

  const ideas = await query(`SELECT * FROM sf_idea WHERE id = ANY($1::text[]) AND deleted_at IS NULL`, [ids]);
  const ideaById = new Map(ideas.map((r) => [r.id, r]));
  const vers = await query(
    `SELECT * FROM sf_idea_version WHERE idea_id = ANY($1::text[]) ORDER BY idea_id, version`,
    [ids]
  );
  const byIdea = new Map();
  for (const v of vers) {
    if (!byIdea.has(v.idea_id)) byIdea.set(v.idea_id, []);
    byIdea.get(v.idea_id).push(v);
  }

  const cards = [];
  const watch = [];
  for (const row of visible) {
    const idea = ideaById.get(row.ideaId);
    const versions = byIdea.get(row.ideaId) || [];
    if (!idea || !versions.length) continue;
    const current = versions.find((v) => v.version === idea.current_version) || versions[versions.length - 1];
    const earlierNoGo = [...versions].reverse().find((v) => v.version < current.version && v.verdict === "NO-GO");

    // Logs verdict is the effective one. A later pass is Revived, not dead.
    if (row.verdict === "NO-GO") {
      cards.push(cardFrom({ idea, version: current, versions, revived: false, row }));
      continue;
    }
    if (earlierNoGo && row.verdict === "GO" && idea.current_version > 1) {
      cards.push(cardFrom({ idea, version: earlierNoGo, versions, revived: true, row }));
      continue;
    }
    if (includeWatch && row.verdict === "WATCH" && idea.current_version === 1) {
      watch.push(cardFrom({ idea, version: current, versions, revived: false, row }));
    }
  }

  // Logs shows the submitter name on every row this viewer is allowed to open.
  for (const card of [...cards, ...watch]) {
    card.showSubmitterName = Boolean(card.submitterName);
  }

  cards.sort((a, b) => new Date(b.screenedAt) - new Date(a.screenedAt));
  return { cards, watch };
}
