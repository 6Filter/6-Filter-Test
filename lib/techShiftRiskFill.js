/**
 * Auto-fill helpers for Filter 4 research ratings.
 * Kept out of techShiftRisk.js so the scoring fingerprint stays locked.
 */
import {
  TECH_SHIFT_DIMENSIONS,
  isTechShiftRiskUnfilled,
  normalizeRiskLevel,
  normalizeTechShiftRisk,
} from "./techShiftRisk.js";

/**
 * Open for research auto-fill: missing dimensions, OR an unrated shell
 * (dimensions present but no Low/Medium/High yet). A person's own rating
 * (any dimension already Low/Medium/High) keeps the field closed so research
 * never overwrites it. Views (userResponse) alone do not close the gate.
 */
export function isTechShiftRiskOpenForAiFill(value) {
  if (isTechShiftRiskUnfilled(value)) return true;
  const dims = value.dimensions;
  if (!dims || typeof dims !== "object") return true;
  return !TECH_SHIFT_DIMENSIONS.some((key) => normalizeRiskLevel(dims[key]?.risk));
}

/**
 * Apply research ratings onto techShiftRisk while keeping the person's typed
 * view text (userResponse on a cell, or f4.userInputs.<key>.pov). Never
 * overwrites an existing Low/Medium/High rating on a dimension.
 */
export function mergeTechShiftRiskPreservingViews(current, suggested, userInputs = null) {
  const incoming = normalizeTechShiftRisk(suggested);
  if (!incoming?.dimensions) return null;
  const prevDims =
    current?.dimensions && typeof current.dimensions === "object" ? current.dimensions : {};
  const views = userInputs && typeof userInputs === "object" ? userInputs : {};
  const dimensions = {};
  for (const key of TECH_SHIFT_DIMENSIONS) {
    const prev = prevDims[key] && typeof prevDims[key] === "object" ? prevDims[key] : {};
    const next =
      incoming.dimensions[key] && typeof incoming.dimensions[key] === "object"
        ? incoming.dimensions[key]
        : {};
    const ownedRating = normalizeRiskLevel(prev.risk);
    const researchRating = normalizeRiskLevel(next.risk);
    const risk = ownedRating || researchRating || "";
    const reason = ownedRating
      ? String(prev.reason || "").trim() || String(next.reason || "").trim()
      : String(next.reason || "").trim() || String(prev.reason || "").trim();
    const fromPrev = String(prev.userResponse || "").trim();
    const fromView = String(views[key]?.pov || "").trim();
    const userResponse = fromPrev || fromView;
    const cell = {
      risk: risk || next.risk || "",
      reason: reason || (risk ? `${risk} risk` : ""),
    };
    if (userResponse) cell.userResponse = userResponse;
    const reassessedRisk =
      normalizeRiskLevel(prev.reassessedRisk) || normalizeRiskLevel(next.reassessedRisk);
    if (reassessedRisk) {
      cell.reassessedRisk = reassessedRisk;
      cell.reassessedReason =
        String(prev.reassessedReason || next.reassessedReason || "").trim() ||
        `${reassessedRisk} risk after response`;
    }
    dimensions[key] = cell;
  }
  return normalizeTechShiftRisk({
    ...incoming,
    dimensions,
    aiSourced: incoming.aiSourced !== false,
  });
}

/** Build a techShiftRisk suggestion from researchFindings.f4.assessments when needed. */
export function techShiftRiskFromAssessments(f4Findings) {
  const assessments = f4Findings?.assessments;
  if (!assessments || typeof assessments !== "object") return null;
  const dimensions = {};
  for (const key of TECH_SHIFT_DIMENSIONS) {
    const raw = assessments[key]?.raw;
    const rating = String(raw?.rating || "").trim();
    if (!rating) continue;
    dimensions[key] = {
      risk: rating,
      reason: String(raw?.quote || raw?.reason || "").trim() || `${rating} risk`,
      source_url: String(raw?.source_url || "").trim(),
      quote: String(raw?.quote || "").trim(),
    };
  }
  if (!Object.keys(dimensions).length) return null;
  return normalizeTechShiftRisk({
    dimensions,
    overallRisk: f4Findings?.overallRisk,
  });
}
