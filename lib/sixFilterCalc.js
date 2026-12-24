/**
 * The skill calculator (six_filter_calc.py, v4 thresholds).
 * Same input gives the same gates, caps and flags. This file does not award filter scores.
 * The skill scores inside these caps. The platform only runs this calculator for a draft.
 */
import { createHash } from "node:crypto";

const MARGIN_MIN = {
  "Professional Care": 60, // lock-ok: skill-calculator
  "Personal Care": 50, // lock-ok: skill-calculator
  Foods: 35, // lock-ok: skill-calculator
  Snacks: 30, // lock-ok: skill-calculator
  Bakery: 30, // lock-ok: skill-calculator
  "Ambient Dairy": 25,
  Beverages: 25,
  "Dairy Craft - Non-UHT": 25,
  "Cold Chain": 12, // lock-ok: skill-calculator
  "Dairy Craft - UHT Milk": 12, // lock-ok: skill-calculator
};
const REV_ALL = {
  "Personal Care": 25,
  "Ambient Dairy": 25,
  Beverages: 25,
  "Professional Care": 25,
  "Cold Chain": 25,
  Foods: 12, // lock-ok: skill-calculator
  Snacks: 12, // lock-ok: skill-calculator
  Bakery: 12, // lock-ok: skill-calculator
};
const REV_ECOM = { "Personal Care": 12, "Ambient Dairy": 12, Beverages: 12 }; // lock-ok: skill-calculator
const STD_GST = new Set([0, 0.25, 3, 5, 12, 18, 28, 40]);

function num(x) {
  if (x == null || x === "") return null;
  const n = Number(String(x).replace(/,/g, "").replace(/%/g, "").replace(/Rs/g, "").trim());
  return Number.isFinite(n) ? n : null;
}
function pyRound(x, digits = 0) {
  if (x == null || !Number.isFinite(x)) return x;
  const f = 10 ** digits;
  const scaled = x * f;
  const sign = scaled < 0 ? -1 : 1;
  const abs = Math.abs(scaled);
  const floor = Math.floor(abs);
  const frac = abs - floor;
  let rounded;
  if (Math.abs(frac - 0.5) < 1e-9) rounded = floor % 2 === 0 ? floor : floor + 1;
  else rounded = Math.round(abs);
  return (sign * rounded) / f;
}
const r2 = (x) => (x == null ? null : pyRound(x + 0, 2));
const halfDown = (x) => Math.floor(x * 2 + 1e-9) / 2;

function thresholds(d) {
  const div = d.division || "";
  const mm = MARGIN_MIN[div] ?? null;
  const chan = String(d.channel_route || "All channels");
  let rev;
  if (div === "Dairy Craft - UHT Milk" || div === "Dairy Craft - Non-UHT") {
    const g = String(d.geography_class || "").toLowerCase();
    rev = g === "south" ? 12 : g === "national" ? 25 : null; // lock-ok: skill-calculator
  } else if (chan.includes("E-com") && REV_ECOM[div] != null) rev = REV_ECOM[div];
  else rev = REV_ALL[div] ?? null;
  return [mm, rev];
}

const TRACK = ["cogs", "other_costs", "net_margin_pct", "gst_pct", "mrp", "deductions_pct", "nsr_per_unit", "declared_gap", "price_point", "price_increase_pct", "y3_declared_cr"];

function applyPrevious(d) {
  const prev = d.previous;
  if (!prev) return [d, null];
  const reasons = d.change_reasons || {};
  const eff = JSON.parse(JSON.stringify(d));
  delete eff.previous;
  delete eff.change_reasons;
  const rep = { accepted: [], large: [] };
  const chk = (key, cur, old) => {
    const c = num(cur);
    const o = num(old);
    if (c === o) return;
    const pct = o == null || o === 0 || c == null ? null : (Math.abs(c - o) / Math.abs(o)) * 100;
    rep.accepted.push({ field: key, old, new: cur, reason: reasons[key] || "", change_pct: r2(pct) });
    if (key === "declared_gap" || (pct != null && pct > 20)) rep.large.push(key);
  };
  for (const k of TRACK) chk(k, d[k], prev[k]);
  for (const grp of ["method_a", "method_b"]) {
    const cur = d[grp] || {};
    const pv = prev[grp] || {};
    for (const sk of [...new Set([...Object.keys(cur), ...Object.keys(pv)])].sort()) chk(`${grp}.${sk}`, cur[sk], pv[sk]);
  }
  return [eff, rep];
}

function calcCore(input) {
  let d = input;
  const flags = [];
  const flag = (severity, filter, message) => flags.push({ severity, filter, message });
  const [mm, revT] = thresholds(d);
  if (mm == null) flag("IMPOSSIBLE", "F2", "Division missing or not scoreable here (International needs its respective division): F2 threshold unknown.");
  if (revT == null) flag("IMPOSSIBLE", "F5", "Revenue target unknown (division, channel route or geography class missing).");
  if (num(d.cogs) == null && num(d.gross_margin_pct) != null && num(d.mrp) != null && num(d.gst_pct) != null) {
    d = { ...d };
    const g = num(d.gst_pct);
    const dd = num(d.deductions_pct) == null ? 30 : num(d.deductions_pct); // lock-ok: skill-calculator
    const gm = num(d.gross_margin_pct);
    d.cogs = pyRound((num(d.mrp) / (1 + g / 100)) * (1 - dd / 100) * (1 - gm / 100), 2);
    d.net_margin_pct = gm;
    d._margin_assumed = true;
    d._cogs_derived = true;
  }
  const cogs = num(d.cogs);
  const other = num(d.other_costs) || 0;
  if (num(d.net_margin_pct) == null && mm != null) {
    d = { ...d, net_margin_pct: mm, _margin_assumed: true };
  }
  const mDecl = num(d.net_margin_pct);
  const gst = num(d.gst_pct);
  const mrp = num(d.mrp);
  const dedIn = num(d.deductions_pct);
  const ded = dedIn == null ? 30 : dedIn; // lock-ok: skill-calculator
  const out = {
    division: d.division,
    min_net_margin_pct: mm,
    revenue_target_cr: revT,
    deductions_pct_used: ded,
    deductions_assumed: dedIn == null,
  };
  if (d._cogs_derived) flag("NOTE", "F2", "Option 2: COGS is worked out from the gross margin and MRP, and the gross margin is the margin tested. Allocated overheads are not included.");
  const missing = [["COGS", cogs], ["net margin %", mDecl], ["GST %", gst]].filter(([, v]) => v == null).map(([k]) => k);
  const f2Inputs = missing.length === 0;
  if (missing.length) flag("IMPOSSIBLE", "F2", `F2 inputs blank: ${missing.join(", ")}. A blank cannot clear the threshold.`);
  let ex = null;
  let nsr = null;
  let mCalc = null;
  let mrpUsed = null;
  if (f2Inputs) {
    if (gst < 0 || gst > 40) flag("IMPOSSIBLE", "F2", `GST ${gst}% is outside 0-40%.`);
    else if (!STD_GST.has(gst)) flag("NOTE", "F2", `GST ${gst}% is not a standard slab; confirm the rate in research.`);
    if (!(ded >= 0 && ded < 100)) flag("IMPOSSIBLE", "F2", `Trade deductions ${ded}% is not possible.`);
    else if (ded < 10 || ded > 50) flag("IMPLAUSIBLE", "F2", `Trade deductions ${ded}% are outside the normal 10-50% range.`); // lock-ok: skill-calculator
    if (mDecl <= 0 || mDecl >= 100) flag("IMPOSSIBLE", "F2", `Declared net margin ${mDecl}% is not possible.`);
    else if (mDecl > 70) flag("IMPLAUSIBLE", "F2", `Declared net margin ${mDecl}% is unrealistically high for a launch.`);
    if (cogs < 0 || other < 0) flag("IMPOSSIBLE", "F2", "Negative cost entered.");
    const cost = cogs + other;
    if (mDecl > 0 && mDecl < 100 && ded >= 0 && ded < 100) {
      const nsrD = cost / (1 - mDecl / 100);
      const exD = nsrD / (1 - ded / 100);
      out.derived_mrp_from_declared_margin = r2(exD * (1 + gst / 100));
    }
    if (mrp != null) {
      if (mrp <= 0) flag("IMPOSSIBLE", "F2", "MRP must be above zero.");
      else {
        ex = mrp / (1 + gst / 100);
        nsr = ex * (1 - ded / 100);
        mCalc = nsr > 0 ? ((nsr - cost) / nsr) * 100 : -999;
        mrpUsed = mrp;
        const diff = Math.abs(mCalc - mDecl);
        if (mCalc <= 0) flag("IMPOSSIBLE", "F2", `At MRP Rs ${mrp}, costs Rs ${cost} leave no margin (calculated ${r2(mCalc)}%). The entered numbers cannot work.`);
        else if (diff > 15 && !d._margin_assumed) flag("IMPOSSIBLE", "F2", `Declared margin ${mDecl}% vs ${r2(mCalc)}% calculated from COGS, MRP, GST and deductions: the numbers contradict each other by ${r2(diff)} points.`);
        else if (diff > 5 && !d._margin_assumed) flag("IMPLAUSIBLE", "F2", `Declared margin ${mDecl}% vs ${r2(mCalc)}% calculated: ${r2(diff)} points apart.`);
      }
    } else if (out.derived_mrp_from_declared_margin != null) {
      ex = out.derived_mrp_from_declared_margin / (1 + gst / 100);
      nsr = ex * (1 - ded / 100);
      mCalc = mDecl;
      mrpUsed = out.derived_mrp_from_declared_margin;
      out.mrp_derived = true;
      if (d._margin_assumed) flag("NOTE", "F2", "Option 1: MRP is worked out as the lowest price that reaches the division minimum margin from the COGS, GST and trade deductions.");
    }
    if (ex && cogs / ex < 0.03 && cogs >= 0) flag("IMPLAUSIBLE", "F2", `COGS is only ${r2((cogs / ex) * 100)}% of the ex-GST price: not credible.`);
    if (ex) {
      out.mrp_used = r2(mrpUsed);
      out.ex_gst_value = r2(ex);
      out.nsr = r2(nsr);
      out.net_margin_calculated_pct = r2(mCalc);
      const bd = mm != null ? 1 - cost / (1 - mm / 100) / ex : null;
      out.break_even_deduction_pct = bd == null ? null : r2(bd * 100);
      const stress = [];
      for (const dd of [...new Set([25, 30, 35, 40, 45, ded - 10, ded, ded + 10])].sort((a, b) => a - b)) {
        if (dd >= 0 && dd < 100) {
          const n2 = ex * (1 - dd / 100);
          const mg = ((n2 - cost) / n2) * 100;
          stress.push({ deductions_pct: dd, net_margin_pct: r2(mg), vs_min: mm != null && mg >= mm ? "PASS" : "FAIL" });
        }
      }
      out.qc_stress_table = stress;
    }
  }
  const bm = num(d.benchmark_mrp);
  if (bm && mrpUsed) {
    const ratio = mrpUsed / bm;
    out.mrp_vs_benchmark_ratio = r2(ratio);
    if (ratio > 1.5) flag("IMPLAUSIBLE", "F3", `Price is ${r2(ratio)}x the benchmark price: a premium this large needs a reason that holds.`);
    if (ratio < 0.6) flag("IMPLAUSIBLE", "F2", `Price is only ${r2(ratio)}x the benchmark price: margin at this price is doubtful.`);
  }
  const pp = num(d.price_point);
  if (pp && mrpUsed && Math.abs(pp - mrpUsed) / pp > 0.1) flag("IMPLAUSIBLE", "F3", `Price point Rs ${pp} and MRP Rs ${r2(mrpUsed)} differ by more than 10%.`);
  const g2 = [];
  if (mm == null) g2.push("threshold unknown");
  if (missing.length) g2.push("inputs blank");
  let lo = null;
  if (f2Inputs) lo = Math.min(...[mDecl, mCalc].filter((x) => x != null));
  if (lo != null && mm != null && lo < mm) g2.push(`net margin ${r2(lo)}% is below the ${mm}% division minimum`);
  if (flags.some((f) => f.severity === "IMPOSSIBLE" && f.filter === "F2")) g2.push("numbers impossible or contradictory");
  const f2Pass = g2.length === 0;
  let stressOk = false;
  if (f2Pass && out.qc_stress_table) {
    const row = out.qc_stress_table.find((s) => s.deductions_pct === ded + 10);
    stressOk = Boolean(row) && row.vs_min === "PASS";
  }
  const imp2 = flags.some((f) => f.severity === "IMPOSSIBLE" && f.filter === "F2");
  const pathwayMax = imp2 || missing.length ? 0 : f2Pass && stressOk ? 6 : f2Pass ? 4.5 : 2;
  let nsrF5 = num(d.nsr_per_unit);
  if (nsrF5 == null && nsr != null) {
    nsrF5 = r2(nsr);
    out.nsr_per_unit_derived = true;
  }
  const ma = d.method_a || {};
  const mb = d.method_b || {};
  const revs = {};
  if (nsrF5 == null) flag("IMPOSSIBLE", "F5", "Net realisation per unit is blank: revenue cannot be computed.");
  else {
    if (ex && nsrF5 > ex * 1.0001) flag("IMPOSSIBLE", "F5", `Net realisation Rs ${nsrF5} is above the ex-GST consumer price Rs ${r2(ex)}: company revenue cannot exceed it (is MRP being used?).`);
    else if (nsr && Math.abs(nsrF5 - nsr) / nsr > 0.15) flag("IMPLAUSIBLE", "F5", `Net realisation Rs ${nsrF5} differs from Rs ${r2(nsr)} implied by the F2 waterfall by more than 15%.`);
    const A = ["households", "trial_pct", "repeat_pct", "purchases"].map((k) => num(ma[k]));
    if (A.every((v) => v != null)) {
      if (A[1] > 100 || A[2] > 100 || A[1] < 0 || A[2] < 0) flag("IMPOSSIBLE", "F5", "Method A trial % or repeat % is outside 0-100.");
      else {
        if (A[1] > 50) flag("IMPLAUSIBLE", "F5", `Method A trial ${A[1]}% is far above normal for a new product.`); // lock-ok: skill-calculator
        if (A[2] > 70) flag("IMPLAUSIBLE", "F5", `Method A repeat ${A[2]}% is far above normal.`);
        revs.A = (A[0] * A[1]) / 100 * (A[2] / 100) * A[3] * nsrF5 / 1e7;
      }
    }
    const B = ["universe", "relevant_pct", "listing_pct", "productive_outlets", "units_per_outlet_month"].map((k) => num(mb[k]));
    if (B[4] != null && (B[3] != null || B.slice(0, 3).every((v) => v != null))) {
      const funnel = B.slice(0, 3).every((v) => v != null) ? (B[0] * B[1]) / 100 * (B[2] / 100) : null;
      if (B[1] != null && (B[1] > 100 || (B[2] != null && B[2] > 100))) flag("IMPOSSIBLE", "F5", "Method B percentage above 100.");
      const po = B[3] != null ? B[3] : funnel;
      if (funnel != null && B[3] != null && B[3] > funnel * 1.05) flag("IMPOSSIBLE", "F5", `Productive outlets ${Math.trunc(B[3])} exceed the funnel limit ${Math.trunc(funnel)} from universe x relevant % x listing %.`);
      revs.B = (po * B[4] * 12 * nsrF5) / 1e7; // lock-ok: skill-calculator
      if (revT) out.method_b_required_units_per_outlet_month = r2((revT * 1e7) / (po * 12 * nsrF5));
    }
  }
  out.revenue_y3_cr = Object.fromEntries(Object.entries(revs).map(([k, v]) => [k, r2(v)]));
  const y3d = num(d.y3_declared_cr);
  const g5 = [];
  if (revT == null) g5.push("target unknown");
  if (!Object.keys(revs).length) g5.push("no declared Method A or B model to compute from");
  const revUsed = Object.keys(revs).length ? Math.min(...Object.values(revs)) : null;
  if (revUsed != null && revT != null && revUsed < revT - 1e-9) g5.push(`computed Year-3 revenue Rs ${r2(revUsed)} Cr is below the Rs ${revT} Cr target`);
  if (y3d != null && revT != null && y3d < revT) g5.push(`declared Year-3 revenue Rs ${y3d} Cr is below the Rs ${revT} Cr target`);
  if (flags.some((f) => f.severity === "IMPOSSIBLE" && f.filter === "F5")) g5.push("numbers impossible or contradictory");
  const f5Pass = g5.length === 0;
  out.revenue_used_cr = r2(revUsed);
  if (revUsed != null && revT) out.pct_of_target = r2((revUsed / revT) * 100);
  let achMax = 0;
  if (revUsed != null && revT && !flags.some((f) => f.severity === "IMPOSSIBLE" && f.filter === "F5")) achMax = halfDown(6 * Math.min(1, revUsed / revT));
  let p = num(d.price_increase_pct);
  const assumedP = p == null;
  p = p == null ? 25 : p;
  out.f3_stress = {
    price_increase_pct: p,
    assumed: assumedP,
    break_even_volume_loss_pct: r2((1 - 1 / (1 + p / 100)) * 100),
    rows: [0, 5, 10, 15, 20, 25, 30].map((v) => ({ // lock-ok: skill-calculator
      volume_loss_pct: v,
      revenue_change_pct: r2(((1 + p / 100) * (1 - v / 100) - 1) * 100),
      vs_rule: v <= 10 ? "PASS" : "FAIL",
    })),
  };
  const gap = num(d.declared_gap);
  const caps = {
    F1_max: gap == null || gap < 2 ? 12 : 20, // lock-ok: skill-calculator
    F2_pathway_max: pathwayMax,
    F5_achievement_max: achMax,
    F5_total_max: f5Pass ? 20 : 8,
  };
  out.flags = flags;
  out.caps = caps;
  out.gates = { F2: { pass: f2Pass, reasons: g2 }, F5: { pass: f5Pass, reasons: g5 } };
  out.go_allowed = f2Pass && f5Pass;
  out.instruction = "The verdict follows the total: above 60 GO, 40 to 60 WATCH, below 40 NO-GO, except that any filter scored below 5 of 20 makes it NO-GO (sectional cutoff, applied by the skill after scoring). A failed gate never changes it by itself; it costs marks through the caps. Apply the caps, including F5_total_max. Do not change any figure here.";
  out.fingerprint = fingerprint(out);
  return out;
}

function pyDumps(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(pyDumps).join(", ")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}: ${pyDumps(value[k])}`).join(", ")}}`;
}

function fingerprint(out) {
  const copy = { ...out };
  delete copy.fingerprint;
  return createHash("sha256").update(pyDumps(copy)).digest("hex").slice(0, 12);
}

export function calcSixFilter(d) {
  const [eff, rep] = applyPrevious(d || {});
  const out = calcCore(eff);
  if (rep) {
    out.resubmission = rep;
    if (rep.large.length) {
      out.flags.push({
        severity: "LARGE_CHANGE",
        filter: "ALL",
        message: `Large changes after feedback (over 20% or the declared gap): ${rep.large.join(", ")}. The report must mention them.`,
      });
    }
    out.fingerprint = fingerprint(out);
  }
  return out;
}

const FIELD = {
  division: "Division",
  channel_route: "Channel route",
  cogs: "COGS (Rs/unit at scale)",
  other_costs: "Other allocated costs (Rs/unit)",
  net_margin_pct: "Net margin % at scale",
  gst_pct: "GST rate %",
  mrp: "MRP after tax (Rs)",
  deductions_pct: "Trade / channel deductions % of ex-GST value",
  nsr_per_unit: "Net realisation per unit (Rs, company revenue - not MRP)",
  declared_gap: "Declared gap (points, floor 2)",
  price_point: "Current / planned price point (Rs)",
};
const METHOD_A = {
  households: "Method A - addressable households",
  trial_pct: "Method A - trial %",
  repeat_pct: "Method A - repeat %",
  purchases: "Method A - annual purchases per repeating household",
};
const METHOD_B = {
  universe: "Method B - outlet universe",
  relevant_pct: "Method B - % category-relevant outlets",
  listing_pct: "Method B - listing %",
  productive_outlets: "Method B - productive outlets",
  units_per_outlet_month: "Method B - units per outlet per month",
};

function blank(v) {
  const s = String(v ?? "").trim();
  return !s || s === "[NOT PROVIDED]";
}

/** Map stored form labels onto the calculator JSON. Blank boxes are left out. */
export function calculatorInputFromForm(inputs = {}) {
  const out = {};
  for (const [key, label] of Object.entries(FIELD)) {
    if (!blank(inputs[label])) out[key] = inputs[label];
  }
  const methodA = {};
  const methodB = {};
  for (const [key, label] of Object.entries(METHOD_A)) if (!blank(inputs[label])) methodA[key] = inputs[label];
  for (const [key, label] of Object.entries(METHOD_B)) if (!blank(inputs[label])) methodB[key] = inputs[label];
  if (Object.keys(methodA).length) out.method_a = methodA;
  if (Object.keys(methodB).length) out.method_b = methodB;
  const bridge = String(inputs["Year 1 / 2 / 3 revenue bridge"] || "");
  const y3 = bridge.match(/Y\s*3[^0-9]{0,12}([0-9]+(?:\.[0-9]+)?)/i);
  if (y3) out.y3_declared_cr = y3[1];
  return out;
}

function paramScore(parameters, names) {
  if (!parameters || typeof parameters !== "object") return null;
  for (const [k, v] of Object.entries(parameters)) {
    if (names.some((n) => k.toLowerCase().includes(n))) {
      const n = typeof v === "object" ? Number(v?.score) : Number(v);
      if (Number.isFinite(n)) return { key: k, score: n };
    }
  }
  return null;
}

function capFilter(score, max) {
  const n = Number(score);
  if (!Number.isFinite(n)) return 0;
  return Math.min(n, max);
}

/**
 * Apply the calculator caps and the sectional cutoff to the saved filter scores.
 * F4 and the F1 category-growth score stay as saved. Judgement marks are not re-awarded.
 */
export function applyCalculatorCaps(savedScores, fundamentals, calcOut) {
  const scores = {};
  for (const key of ["f1", "f2", "f3", "f4", "f5"]) {
    const src = savedScores?.[key] && typeof savedScores[key] === "object" ? savedScores[key] : { score: Number(savedScores?.[key]) || 0 };
    scores[key] = { ...src, score: Number(src.score) || 0, parameters: src.parameters ? { ...src.parameters } : src.parameters };
  }
  const caps = calcOut?.caps || {};
  const growth = fundamentals && Number.isFinite(Number(fundamentals.categoryGrowth)) ? Number(fundamentals.categoryGrowth) : null;
  const f1Growth = paramScore(scores.f1.parameters, ["category growth", "categorygrowth", "growth"]);
  if (growth != null && f1Growth) {
    const delta = growth - f1Growth.score;
    scores.f1.parameters[f1Growth.key] = typeof scores.f1.parameters[f1Growth.key] === "object"
      ? { ...scores.f1.parameters[f1Growth.key], score: growth }
      : growth;
    scores.f1.score = Math.max(0, scores.f1.score + delta);
  }
  scores.f1.score = capFilter(scores.f1.score, caps.F1_max ?? 20);
  const pathway = paramScore(scores.f2.parameters, ["pathway"]);
  if (pathway && caps.F2_pathway_max != null && pathway.score > caps.F2_pathway_max) {
    const next = caps.F2_pathway_max;
    scores.f2.parameters[pathway.key] = typeof scores.f2.parameters[pathway.key] === "object"
      ? { ...scores.f2.parameters[pathway.key], score: next }
      : next;
    scores.f2.score = Math.max(0, scores.f2.score - (pathway.score - next));
  }
  const achievement = paramScore(scores.f5.parameters, ["achievement", "revenue target"]);
  if (achievement && caps.F5_achievement_max != null && achievement.score > caps.F5_achievement_max) {
    const next = caps.F5_achievement_max;
    scores.f5.parameters[achievement.key] = typeof scores.f5.parameters[achievement.key] === "object"
      ? { ...scores.f5.parameters[achievement.key], score: next }
      : next;
    scores.f5.score = Math.max(0, scores.f5.score - (achievement.score - next));
  }
  scores.f5.score = capFilter(scores.f5.score, caps.F5_total_max ?? 20);
  if (Array.isArray(fundamentals?.f4) && fundamentals.f4.length === 5 && scores.f4.parameters) {
    // F4 stays the saved research score. The saved filter score is left unchanged.
  }
  const filterScores = ["f1", "f2", "f3", "f4", "f5"].map((k) => scores[k].score);
  const total = Math.round(filterScores.reduce((a, b) => a + b, 0) * 100) / 100;
  const cutoff = filterScores.map((s, i) => (s < 5 ? i + 1 : 0)).filter(Boolean);
  let verdict = "NO-GO";
  if (!cutoff.length && total > 60) verdict = "GO"; // lock-ok: skill-calculator
  else if (!cutoff.length && total >= 40) verdict = "WATCH";
  return { scores, filterScores, total, totalMax: 100, verdict, cutoff };
}
