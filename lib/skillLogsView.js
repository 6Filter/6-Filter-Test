/** The Logs and Stats view that opens inside the Claude chat (an MCP App, ui:// resource).
 *  The server decides what each person may see (listSkillIdeasForWeb applies the hierarchy), so the page
 *  only receives rows that person is allowed to view. Read-only: it stores nothing and never scores. */
import { readFileSync } from "node:fs";

export const LOGS_URI = "ui://six-filter-test/logs.html";
export const LOGS_MIME = "text/html;profile=mcp-app";
export const LOGS_HTML = readFileSync(new URL("./skillLogsView.html", import.meta.url), "utf8");

const monthOf = (d) => (d ? new Date(d).toISOString().slice(0, 7) : "");
const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : 0);
const pct = (r) => (r.totalMax ? Math.round((Number(r.total) / Number(r.totalMax)) * 100) : 0);

function group(rows, keyFn, cap) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r) || "Not set";
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.entries()]
    .map(([k, list]) => ({
      key: k,
      n: list.length,
      go: list.filter((r) => r.verdict === "GO").length,
      watch: list.filter((r) => r.verdict === "WATCH").length,
      nogo: list.filter((r) => r.verdict === "NO-GO").length,
      avg: avg(list.map(pct)),
    }))
    .sort((a, b) => b.n - a.n)
    .slice(0, cap);
}

const gapKey = (g) => String(g || "").split(/[:.\n]/)[0].trim().slice(0, 60);
const FN = ["F1 success and growth", "F2 net margin", "F3 price resilience", "F4 survives shifts", "F5 revenue target"];

function insightsFor(kept, st) {
  const out = [];
  if (!kept.length) return ["No ideas yet."];
  out.push(`${st.goRate}% of ideas are GO (${st.go} of ${st.total}). WATCH: ${st.watch}. NO-GO: ${st.nogo}. The average score is ${st.avgScore} out of 100.`);
  const fa = st.filterAvg;
  const lo = fa.indexOf(Math.min(...fa));
  const hi = fa.indexOf(Math.max(...fa));
  out.push(`The weakest filter is ${FN[lo]} (average ${fa[lo]} of 20) and the strongest is ${FN[hi]} (average ${fa[hi]} of 20).`);
  const gaps = new Map();
  for (const r of kept) {
    const k = gapKey(r.biggestGap);
    if (k) gaps.set(k, (gaps.get(k) || 0) + 1);
  }
  const top = [...gaps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (top.length) out.push(`Most common biggest gaps: ${top.map(([k, n]) => `${k} (${n})`).join("; ")}.`);
  const m = st.byMonth;
  if (m.length >= 2) {
    const a = m[m.length - 1], b = m[m.length - 2];
    out.push(`${a.key}: ${a.n} ideas, average ${a.avg}%, against ${b.n} ideas and ${b.avg}% in ${b.key}.`);
  }
  const teams = st.byTeam.filter((t) => t.n >= 2);
  if (teams.length) {
    const best = [...teams].sort((x, y) => y.avg - x.avg)[0];
    out.push(`Highest average score among teams with 2 or more ideas: ${best.key} (${best.avg}%, ${best.n} ideas).`);
  }
  if (st.byTeam.length) out.push(`Most active team: ${st.byTeam[0].key} with ${st.byTeam[0].n} ideas.`);
  if (st.resub.ideas) out.push(`${st.resub.improved} of ${st.resub.ideas} resubmitted idea${st.resub.ideas === 1 ? "" : "s"} scored higher after resubmission (average ${st.resub.avgGain >= 0 ? "+" : ""}${st.resub.avgGain} points); ${st.resub.reachedGo} now GO.`);
  if (st.awaitingBH) out.push(`${st.awaitingBH} idea${st.awaitingBH === 1 ? " is" : "s are"} waiting for a Business Head decision.`);
  return out;
}

/** People tree by reporting line, with each person's own ideas and the total for everyone under them.
 *  A viewer who is not an Admin sees the tree from their own position down; people visible through a
 *  division (outside their reporting line) are grouped under their team. */
function hierarchyFor(kept, roster, viewer, isAdmin) {
  const nodes = new Map();
  const mk = (key, name, role, team, email) => {
    if (!nodes.has(key)) nodes.set(key, { key, email: email || "", name, role: role || "", team: team || "", own: { n: 0, go: 0, watch: 0, nogo: 0, sum: 0 }, kids: new Set(), parent: null });
    return nodes.get(key);
  };
  const person = (email) => {
    const r = roster.get(email);
    return r ? mk(email, r.name || email, r.orgRole, r.team, email) : null;
  };
  for (const r of kept) {
    const email = String(r.effectiveOwner || "").toLowerCase();
    let n = person(email);
    if (!n) n = mk(`name:${r.submittedBy}|${r.submittedTeam}`, r.submittedBy || "Unknown", "", r.submittedTeam, "");
    n.own.n += 1;
    n.own.sum += pct(r);
    if (r.verdict === "GO") n.own.go += 1;
    else if (r.verdict === "WATCH") n.own.watch += 1;
    else if (r.verdict === "NO-GO") n.own.nogo += 1;
  }
  for (const n0 of [...nodes.values()]) {
    let cur = n0;
    for (let depth = 0; depth < 8 && cur.email; depth++) {
      if (!isAdmin && cur.email === viewer) break;
      const boss = roster.get(cur.email)?.reportsToEmail;
      const bn = boss ? person(String(boss).toLowerCase()) : null;
      if (!bn || bn === cur) break;
      let up = bn, loop = false;
      while (up) { if (up === cur) { loop = true; break; } up = up.parent; }
      if (loop) break;
      cur.parent = bn;
      bn.kids.add(cur);
      cur = bn;
    }
  }
  let roots = [...nodes.values()].filter((n) => !n.parent);
  if (!isAdmin) {
    const mine = roots.filter((n) => n.email === viewer);
    const others = roots.filter((n) => n.email !== viewer);
    const groups = new Map();
    for (const o of others) {
      const t = o.team || "Other";
      if (!groups.has(t)) groups.set(t, mk(`team:${t}`, t, "Team (division view)", t, ""));
      const g = groups.get(t);
      o.parent = g;
      g.kids.add(o);
    }
    roots = [...mine, ...groups.values()];
  }
  let budget = 400;
  const roll = (n) => {
    const t = { ...n.own };
    for (const k of n.kids) { const c = roll(k); t.n += c.n; t.go += c.go; t.watch += c.watch; t.nogo += c.nogo; t.sum += c.sum; }
    n.total = t;
    return t;
  };
  roots.forEach(roll);
  const out = (n, depth) => {
    if (budget-- <= 0) return null;
    const kids = [...n.kids].sort((a, b) => b.total.n - a.total.n).slice(0, 40).map((k) => out(k, depth + 1)).filter(Boolean);
    return {
      name: n.name, role: n.role, team: n.team, you: Boolean(n.email && n.email === viewer),
      own: n.own.n, n: n.total.n, go: n.total.go, watch: n.total.watch, nogo: n.total.nogo,
      avg: n.total.n ? Math.round((n.total.sum / n.total.n) * 10) / 10 : 0,
      kids,
    };
  };
  return roots.sort((a, b) => b.total.n - a.total.n).map((r) => out(r, 0)).filter(Boolean);
}

/** rows: output of listSkillIdeasForWeb(user). */
/** First screen of the 6 Filters Test: verify the email, then pick Submit an idea, Logs or Stats. */
export function buildHomePayload({ me }) {
  return me ? { view: "menu", me } : { view: "verify" };
}

export function buildLogsPayload({ rows, me, origin, args = {}, roster = new Map(), viewerEmail = "" }) {
  const q = String(args.search || "").trim().toLowerCase();
  const verdict = String(args.verdict || "").toUpperCase();
  const view = args.view === "stats" ? "stats" : "logs";
  const limit = Math.min(Math.max(Number(args.limit) || 250, 20), 500);
  const kept = rows.filter(
    (r) =>
      (!args.team || r.submittedTeam === args.team) &&
      (!args.month || monthOf(r.recordedAt) === args.month) &&
      (!verdict || r.verdict === verdict) &&
      (!q || [r.proposition, r.submittedBy, r.submittedTeam, r.division, r.category, r.verdict].join(" ").toLowerCase().includes(q))
  );
  const sorted = [...kept].sort((a, b) => new Date(b.recordedAt || 0) - new Date(a.recordedAt || 0));
  const resub = kept.filter((r) => r.resubmissions > 0);
  const count = (v) => kept.filter((r) => r.verdict === v).length;
  const stats = {
    total: kept.length,
    go: count("GO"),
    watch: count("WATCH"),
    nogo: count("NO-GO"),
    awaitingBH: kept.filter((r) => r.verdictBasis === "awaiting_business_head").length,
    avgScore: avg(kept.map(pct)),
    goRate: kept.length ? Math.round((count("GO") / kept.length) * 100) : 0,
    filterAvg: [0, 1, 2, 3, 4].map((i) => avg(kept.map((r) => Number(r.filterScores?.[i] ?? 0)))),
    byMonth: group(kept, (r) => monthOf(r.recordedAt), 12).sort((a, b) => (a.key < b.key ? -1 : 1)),
    byTeam: group(kept, (r) => r.submittedTeam, 12),
    byCategory: group(kept, (r) => r.category, 10),
    byDivision: group(kept, (r) => r.division, 10),
    resub: {
      ideas: resub.length,
      avgGain: avg(resub.map((r) => Number(r.scoreChange) || 0)),
      improved: resub.filter((r) => r.scoreChange > 0).length,
      reachedGo: resub.filter((r) => r.verdict === "GO").length,
    },
  };
  stats.insights = insightsFor(kept, stats);
  stats.hierarchy = hierarchyFor(kept, roster, String(viewerEmail || "").toLowerCase(), Boolean(me.canSeeAll));
  return {
    view,
    origin,
    me: { name: me.name || "", team: me.team || "", role: me.role || "", verified: Boolean(me.verified), canSeeAll: Boolean(me.canSeeAll) },
    shown: Math.min(sorted.length, limit),
    matching: sorted.length,
    truncated: sorted.length > limit,
    filters: { team: args.team || "", month: args.month || "", verdict, search: args.search || "" },
    stats,
    ideas: sorted.slice(0, limit).map((r) => ({
      id: r.ideaId,
      p: r.proposition,
      v: r.verdict,
      t: r.total,
      m: r.totalMax,
      fs: r.filterScores,
      team: r.submittedTeam,
      by: r.submittedBy,
      cat: r.category,
      div: r.division,
      at: r.recordedAt,
      ver: r.version,
      rs: r.resubmissions || 0,
      sc: r.scoreChange || 0,
      first: r.firstTotal ?? null,
      trail: (r.trail || []).map((t) => `v${t.version}: ${t.total} ${t.verdict}`),
      bh: r.verdictBasis || "skill",
      mine: Boolean(r.mine),
      gap: r.biggestGap || "",
    })),
  };
}
