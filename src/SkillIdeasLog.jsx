import { useEffect, useMemo, useState } from "react";
import { FileDown, Loader2, Search, Trash2 } from "lucide-react";
import * as XLSX from "xlsx";
import { CATEGORY_GROUPS, rowCategoryGroup } from "../lib/categoryGroup.js";
import { downloadSelectedLogs } from "./logsBulkDownload.js";
import { SUBMITTER_DEPARTMENTS } from "../lib/propositionFields.js";

function ghostVotesLabel(g) {
  if (!g) return "—";
  if (g.status === "pending") {
    return (
      <span className="log-ghost-votes" title="Ghost Mode review is open">
        pending
        {g.noResponse != null ? <span className="log-ghost-muted"> · {g.noResponse} no response</span> : null}
      </span>
    );
  }
  return (
    <span className="log-ghost-votes" title="Advisory Ghost Mode votes — never change score or verdict">
      <span aria-label={`${g.go || 0} GO`}>👍 {g.go || 0}</span>
      {" · "}
      <span aria-label={`${g.nogo || 0} NO-GO`}>👎 {g.nogo || 0}</span>
      {g.noResponse ? <span className="log-ghost-muted"> · {g.noResponse} no response</span> : null}
    </span>
  );
}

const monthOf = (iso) => (iso ? String(iso).slice(0, 7) : "");
const monthLabel = (k) => {
  const [y, m] = String(k).split("-");
  return y && m ? new Date(Number(y), Number(m) - 1, 1).toLocaleString(undefined, { month: "long", year: "numeric" }) : k;
};
const tone = (s) => (s >= 14 ? "pass" : s >= 10 ? "review" : "fail");
const safe = (s) => String(s || "idea").replace(/[^A-Za-z0-9]+/g, "_").slice(0, 60);
const mgrReview = (r) =>
  r.escalation
    ? r.escalation.status === "pending"
      ? `Escalated to ${(r.escalation.sentTo || []).join(", ")}: waiting`
      : `${r.escalation.status === "approved" ? "Approved" : "Rejected"} by ${r.escalation.decidedBy}${r.escalation.decidedAt ? " on " + String(r.escalation.decidedAt).slice(0, 10) : ""}`
    : r.verdictBasis === "awaiting_business_head" ? "Waiting for business head" : r.verdictBasis && r.verdictBasis !== "skill" ? "Decided by business head" : "Not needed";

const PILLS = [
  { id: "ALL", label: "Ideas submitted" },
  { id: "GO", label: "GO" },
  { id: "NO-GO", label: "NO-GO" },
  { id: "WATCH", label: "WATCH" },
  { id: "BH", label: "Waiting for business head's approval" },
  { id: "RS", label: "Resubmitted" },
];
const trailText = (r) => (r.trail || []).map((t) => `v${t.version} ${t.total} ${t.verdict}`).join(" → ");
const changeText = (r) => {
  const n = r.resubmissions || 0;
  if (!n) return "";
  const d = r.scoreChange || 0;
  const word = d > 0 ? `Score up ${d}` : d < 0 ? `Score down ${Math.abs(d)}` : "Score unchanged";
  return `${word} after ${n} resubmission${n === 1 ? "" : "s"}`;
};

/**
 * Ideas screened with the Claude skill, with the same options and filters as the Proposition log.
 * The server decides what each person can see (own ideas, team lead's team, Business Head's division,
 * Admin all). Only the platform admin gets a Delete button; a delete hides the idea and keeps an audit record.
 */
function FeatureGroup({ title, children }) {
  return (
    <div className="feat-group" role="group" aria-label={title}>
      <h3 className="mono feat-heading">{title}</h3>
      {children}
    </div>
  );
}

function FeatureButton({ label, why = "", danger = false, ...rest }) {
  return (
    <button type="button" className={`feat-btn${danger ? " feat-btn-danger" : ""}`} disabled={Boolean(why)} title={why || undefined} {...rest}>
      <i className="feat-icon" aria-hidden="true" />
      <span className="feat-copy">
        <span>{label}</span>
        {why ? <small>{why}</small> : null}
      </span>
    </button>
  );
}

export default function SkillIdeasLog({ currentUser = null, features = false }) {
  const [rows, setRows] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [featureId, setFeatureId] = useState("");
  const [resubmitting, setResubmitting] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");
  const [scope, setScope] = useState("all");
  const [team, setTeam] = useState("");
  const [person, setPerson] = useState("");
  const [month, setMonth] = useState("");
  const [cat, setCat] = useState("");
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState(null); // { ids: string[], names: string[] }
  const [selected, setSelected] = useState(() => new Set());
  const [ghost, setGhost] = useState(null); // { ideaId, recipients, selected, busy, msg, err }
  const DELETE_REASON = "Deleted from platform Log by admin.";
  const [downloadNote, setDownloadNote] = useState("");
  const [downloadLink, setDownloadLink] = useState(null);
  const [ideaPage, setIdeaPage] = useState(null); // { ideaId, doc, compare, err, busy }
  const [compare, setCompare] = useState(null); // compare payload or { err }
  const [draft, setDraft] = useState(null); // what-if draft view
  const [draftEdits, setDraftEdits] = useState({});
  const [draftNotes, setDraftNotes] = useState({});
  const [draftBusy, setDraftBusy] = useState("");
  const [draftError, setDraftError] = useState("");
  const [draftMissing, setDraftMissing] = useState("");
  const trendYearNow = new Date(Date.now() + 19800000).toISOString().slice(0, 4);
  const [trendTeam, setTrendTeam] = useState("");
  const [trendDivision, setTrendDivision] = useState("");
  const [trendPeriod, setTrendPeriod] = useState("monthly");
  const [trendYear, setTrendYear] = useState(trendYearNow);
  // The website's signed-in identity is the Slack-verified session cookie sent with credentials.
  const draftCall = async (action, extra = {}) => {
    const res = await fetch("/api/skill-ideas", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: `draft_${action}`,
        ideaId: draft?.ideaId || ideaPage?.ideaId,
        ...extra,
      }),
    });
    let j = {};
    try { j = await res.json(); } catch { throw new Error("Could not read the scoring response."); }
    if (!res.ok) throw new Error(j.error || "Could not update the draft.");
    return j;
  };
  const openDraft = async (ideaId, resubmit = false) => {
    setResubmitting(resubmit);
    try {
      setDraftError("");
      setDraftMissing("");
      const res = await fetch("/api/skill-ideas", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "draft_get", ideaId }),
      });
      let j = {};
      try { j = await res.json(); } catch { throw new Error("Could not open the draft."); }
      if (!res.ok) throw new Error(j.error || "Could not open the draft.");
      setDraft(j);
      setDraftEdits(j.draft?.inputs || j.saved?.inputs || {});
      setDraftNotes({});
    } catch (e) {
      setError(e.message || "Could not open the draft.");
    }
  };
  const lockedDraftValue = (field) => {
    if (field === "Your name") return draft?.identity?.name || currentUser?.name || "";
    if (field === "Select your team") return draft?.identity?.team || currentUser?.team || "";
    return draftEdits[field] ?? "";
  };
  const missingDraftFields = () => {
    const required = draft?.requiredFields || [];
    const saved = draft?.saved?.inputs || {};
    return required.filter((field) => {
      if (!(field in saved) || (draft?.fixedFields || []).includes(field)) return false;
      const value = String(lockedDraftValue(field) ?? "").trim();
      return !value || value === "[NOT PROVIDED]";
    });
  };
  const scoreDraft = async () => {
    setDraftError("");
    const missing = missingDraftFields();
    if (missing.length) {
      setDraftMissing(missing.length === 1 ? `Fill in the required field: ${missing[0]}.` : `Fill in the required fields: ${missing.join(", ")}.`);
      return;
    }
    setDraftMissing("");
    setDraftBusy("score");
    try {
      const inputValues = { ...draftEdits };
      delete inputValues["Your name"];
      delete inputValues["Select your team"];
      const j = await draftCall("save", { inputValues });
      if (!j.draft?.result) throw new Error(j.error || "Could not score the draft.");
      setDraft(j);
      setDraftEdits(j.draft?.inputs || draftEdits);
    } catch (e) {
      setDraftError(e.message || "Could not score the draft.");
    } finally {
      setDraftBusy("");
    }
  };

  const openIdea = async (ideaId) => {
    setIdeaPage({ ideaId, busy: true });
    try {
      const res = await fetch(`/api/skill-ideas?id=${encodeURIComponent(ideaId)}`, { credentials: "include" });
      const j = await res.json();
      if (!res.ok) setIdeaPage({ ideaId, err: j.error || "Could not open the idea." });
      else setIdeaPage({ ideaId, doc: j });
    } catch {
      setIdeaPage({ ideaId, err: "Could not open the idea." });
    }
  };
  const openCompare = async (ideaId) => {
    setCompare({ ideaId, busy: true });
    try {
      const res = await fetch(`/api/skill-ideas?id=${encodeURIComponent(ideaId)}&compare=1`, { credentials: "include" });
      const j = await res.json();
      if (!res.ok) setCompare({ ideaId, err: j.error || "Could not compare." });
      else setCompare(j);
    } catch {
      setCompare({ ideaId, err: "Could not compare." });
    }
  };

  const load = () => {
    setError("");
    fetch(showDeleted ? "/api/skill-ideas?includeDeleted=1" : "/api/skill-ideas", { credentials: "include" })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) return setError(j.error || "Could not load.");
        setCanManage(Boolean(j.canDelete));
        setRows(j.ideas || []);
      })
      .catch(() => setError("Could not load."));
  };
  useEffect(load, [showDeleted]);

  const isAdmin = String(currentUser?.role || "").trim() === "ADMIN" || (rows || []).some((r) => r.canDelete);
  const canBulkDelete = canManage || (rows || []).some((r) => r.canDelete);
  const canGhost = (rows || []).some((r) => r.canGhostShare) ||
    String(currentUser?.role || "").trim() === "ADMIN" ||
    String(currentUser?.orgRole || "").toUpperCase() === "BUSINESS_HEAD" ||
    String(currentUser?.title || "").trim() === "Business Head";
  const myTeams = [currentUser?.team, currentUser?.rosterTeam].map((t) => String(t || "").trim()).filter(Boolean);
  const people = useMemo(() => [...new Set((rows || []).map((r) => r.submittedBy).filter(Boolean))].sort(), [rows]);
  const months = useMemo(() => [...new Set((rows || []).map((r) => monthOf(r.recordedAt)).filter(Boolean))].sort().reverse(), [rows]);
  const groupOf = (r) => rowCategoryGroup({ category: r.category }) || "";
  const trends = useMemo(() => {
    const bandOf = (x) => (x > 80 ? 0 : x >= 60 ? 1 : x >= 50 ? 2 : x >= 30 ? 3 : x >= 20 ? 4 : 5); // lock-ok: stats-label
    const labels = ["Excellent", "Good", "Average", "Bad", "Very bad", "Pathetic"];
    const kept = (rows || []).filter((r) => {
      if (r.deleted) return false;
      const day = r.recordedAt ? new Date(new Date(r.recordedAt).getTime() + 19800000).toISOString().slice(0, 10) : "";
      if (!day || day.slice(0, 4) !== trendYear) return false;
      if (trendTeam && r.submittedTeam !== trendTeam) return false;
      if (trendDivision && r.division !== trendDivision) return false;
      return true;
    });
    const groups = new Map();
    for (const r of kept) {
      const day = new Date(new Date(r.recordedAt).getTime() + 19800000).toISOString().slice(0, 7);
      const key = trendPeriod === "quarterly" ? `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}` : day;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const periods = [...groups.keys()].sort().map((key) => {
      const list = groups.get(key);
      const counts = [0, 0, 0, 0, 0, 0];
      let sum = 0;
      for (const r of list) {
        const s = r.totalMax ? Math.round((Number(r.total) / Number(r.totalMax)) * 100) : 0;
        counts[bandOf(s)] += 1;
        sum += s;
      }
      const n = list.length;
      return { key, n, avg: n ? Math.round((sum / n) * 10) / 10 : 0, low: n > 0 && n < 5, share: counts.map((c) => (n ? Math.round((c / n) * 1000) / 10 : 0)) };
    });
    return { labels, periods, teams: [...new Set((rows || []).map((r) => r.submittedTeam).filter(Boolean))].sort(), divisions: [...new Set((rows || []).map((r) => r.division).filter(Boolean))].sort() };
  }, [rows, trendTeam, trendDivision, trendPeriod, trendYear]);

  const base = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows || []).filter(
      (r) =>
        (scope === "all" || (scope === "mine" ? r.mine : r.mine || myTeams.includes(r.submittedTeam))) &&
        (!team || r.submittedTeam === team) &&
        (!person || r.submittedBy === person) &&
        (!month || monthOf(r.recordedAt) === month) &&
        (!cat || groupOf(r) === cat) &&
        (!q || [r.proposition, r.submittedBy, r.submittedTeam, r.division, r.category, r.verdict].join(" ").toLowerCase().includes(q))
    );
  }, [rows, query, scope, team, person, month, cat]);

  const counts = useMemo(() => {
    const c = { ALL: base.length, GO: 0, WATCH: 0, "NO-GO": 0, BH: 0, RS: 0 };
    for (const r of base) {
      if (r.resubmissions > 0) c.RS += 1;
      c[r.verdict] = (c[r.verdict] || 0) + 1;
      if (r.verdictBasis === "awaiting_business_head") c.BH += 1;
    }
    return c;
  }, [base]);
  const shown = useMemo(
    () => base.filter((r) => status === "ALL" || (status === "BH" ? r.verdictBasis === "awaiting_business_head" : status === "RS" ? r.resubmissions > 0 : r.verdict === status)),
    [base, status]
  );
  const monthRows = useMemo(() => (month ? shown : []), [shown, month]);
  const filtered = Boolean(query.trim() || team || person || month || cat || status !== "ALL" || scope !== "all");

  const run = async (key, fn) => {
    setBusy(key);
    setError("");
    try { await fn(); } catch (e) { setError(e.message || "Export failed."); } finally { setBusy(""); }
  };
  const save = (wb, name) => XLSX.writeFile(wb, name);
  const summaryRow = (r) => ({
    "Idea ID": r.ideaId, Proposition: r.proposition, "Submitted by": r.submittedBy, Team: r.submittedTeam,
    Division: r.division, Category: r.category, Verdict: r.verdict, Score: r.total, "Out of": r.totalMax,
    F1: r.filterScores?.[0], F2: r.filterScores?.[1], F3: r.filterScores?.[2], F4: r.filterScores?.[3], F5: r.filterScores?.[4],
    "Manager review": mgrReview(r), Version: r.version, Resubmissions: r.resubmissions || 0,
    "First score": r.firstTotal, "Score change": r.scoreChange || 0, "Score trail": trailText(r), Identity: r.identityBasis, Recorded: r.recordedAt,
  });
  const exportExcel = () => run("excel", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map(summaryRow)), "Skill screenings");
    save(wb, `skill-screenings-${new Date().toISOString().slice(0, 10)}.xlsx`);
  });
  // Files are built on the server and arrive finished, so a long report cannot freeze this page.
  const serverMonth = (key, kind) => run(key, async () => {
    const res = await fetch("/api/skill-ideas", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ download: kind, ids: monthRows.map((r) => r.ideaId), month }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Export failed.");
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || `6-filter-${kind}-${month}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
  const monthInputsExcel = () => serverMonth("m-xl", "month-inputs-xlsx");
  const monthInputsPdf = () => serverMonth("m-in", "month-inputs");
  const monthOutputPdf = () => serverMonth("m-out", "month-output");
  const dl = (id, kind) => `/api/skill-ideas?id=${encodeURIComponent(id)}&download=${kind}`;

  const beginDelete = (ids) => {
    const uniq = [...new Set((ids || []).filter(Boolean))];
    if (!uniq.length) return;
    const names = uniq.map((id) => (rows || []).find((r) => r.ideaId === id)?.proposition || "Untitled idea");
    setConfirm({ ids: uniq, names });
  };

  const doDelete = async () => {
    if (!confirm?.ids?.length) return;
    const ids = confirm.ids;
    setBusy(ids.length === 1 ? `del-${ids[0]}` : "del-bulk");
    setError("");
    try {
      const res = await fetch("/api/skill-ideas", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          ids.length === 1
            ? { action: "delete", ideaId: ids[0], reason: DELETE_REASON }
            : { action: "delete", ideaIds: ids, reason: DELETE_REASON }
        ),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not delete.");
      setConfirm(null);
      setSelected((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  };

  const restoreIdea = async (ideaId) => {
    setBusy(`res-${ideaId}`);
    setError("");
    try {
      const res = await fetch("/api/skill-ideas", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", ideaId, reason: "Restored from Features" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not restore.");
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  };

  const saveLink = (url, filename = "") => {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const downloadBulk = async (kind, ids = [...selected]) => {
    setDownloadLink(null);
    setDownloadNote(`Preparing 0 of ${ids.length} files`);
    try {
      const file = await downloadSelectedLogs(ids, kind, {
        onProgress: (row) => setDownloadNote(`Preparing ${row.prepared || 0} of ${row.total || ids.length} files`),
      });
      setDownloadLink(file);
      setDownloadNote("");
      saveLink(file.url, file.filename);
      setSelected(new Set());
    } catch (e) {
      setDownloadNote(e.message || "Could not download the selected ideas.");
    }
  };

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllShown = () => {
    const ids = shown.map((r) => r.ideaId);
    setSelected((prev) => {
      const allOn = ids.length && ids.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allOn) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return next;
    });
  };

  const newGhostShareKey = () =>
    globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : String(Date.now()) + String(Math.random()).slice(2);

  const openGhost = async (r) => {
    const idempotencyKey = newGhostShareKey();
    setGhost({
      ideaId: r.ideaId,
      proposition: r.proposition,
      recipients: [],
      selected: [],
      busy: true,
      msg: "",
      err: "",
      idempotencyKey,
    });
    try {
      const res = await fetch("/api/skill-ideas", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ghost_list_recipients", ideaId: r.ideaId }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not load recipients.");
      setGhost({
        ideaId: r.ideaId,
        proposition: r.proposition,
        recipients: j.recipients || [],
        selected: [],
        busy: false,
        msg: "",
        err: "",
        idempotencyKey,
      });
    } catch (e) {
      setGhost(null);
      setError(e.message || "Could not open Ghost Mode.");
    }
  };

  const sendGhost = async () => {
    if (!ghost?.ideaId || !ghost.selected?.length) return;
    const idempotencyKey = ghost.idempotencyKey || newGhostShareKey();
    setGhost((g) => ({ ...g, busy: true, err: "", msg: "", idempotencyKey }));
    try {
      const res = await fetch("/api/skill-ideas", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ghost_share",
          ideaId: ghost.ideaId,
          recipientEmails: ghost.selected,
          idempotencyKey,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not share.");
      setGhost((g) => ({
        ...g,
        busy: false,
        msg: j.note || "Shared. Recipients were notified when possible.",
        selected: [],
      }));
      load();
    } catch (e) {
      setGhost((g) => ({ ...g, busy: false, err: e.message || "Could not share." }));
    }
  };

  const toggleGhostRecipient = (email) => {
    setGhost((g) => {
      if (!g) return g;
      const set = new Set(g.selected);
      if (set.has(email)) set.delete(email);
      else if (set.size < 10) set.add(email);
      return { ...g, selected: [...set] };
    });
  };

  const anyBusy = Boolean(busy) || Boolean(ghost?.busy);
  const spin = (key, icon) => (busy === key ? <Loader2 size={13} className="spin" /> : icon);

  const target = shown.find((r) => r.ideaId === featureId) || shown.find((r) => r.ideaId === ideaPage?.ideaId) || shown.find((r) => selected.has(r.ideaId)) || shown[0] || null;
  const noTarget = !target ? "No idea chosen" : target.deleted ? "This idea is deleted" : "";
  const allOn = shown.length > 0 && shown.every((r) => selected.has(r.ideaId));
  const noDownload = selected.size || (target && !target.deleted) ? "" : "Choose or select an idea";
  const featureDownload = (kind, single) => (selected.size ? downloadBulk(kind) : saveLink(dl(target.ideaId, single)));
  const clearFilters = () => { setQuery(""); setStatus("ALL"); setScope("all"); setTeam(""); setPerson(""); setMonth(""); setCat(""); };
  const monthWhy = month && monthRows.length ? "" : "Choose a month first";
  const featuresView = (
    <div className="feat-view" data-testid="features-view">
      <div className="feat-bar">
        <label className="feat-picker">
          <span className="mono feat-heading">Idea</span>
          <select aria-label="Idea" data-testid="feature-idea" value={target?.ideaId || ""} onChange={(e) => setFeatureId(e.target.value)}>
            {shown.length ? shown.map((r) => (
              <option key={r.ideaId} value={r.ideaId}>{r.proposition || "Untitled idea"}{r.submittedBy ? ` · ${r.submittedBy}` : ""}{r.deleted ? " (deleted)" : ""}</option>
            )) : <option value="">No ideas match</option>}
          </select>
        </label>
        {target ? <span className="log-score-chip">{target.total} / {target.totalMax} · {target.verdict}</span> : null}
        <span className="log-sub">{selected.size} selected. Downloads use the selected ideas, or this idea when none is selected.</span>
      </div>
      <div className="feat-grid">
        <FeatureGroup title="Ideas">
          <FeatureButton label="Compare versions" data-testid="compare-btn" why={!target ? "No idea chosen" : target.resubmissions > 0 ? "" : "No resubmissions yet"} onClick={() => openCompare(target.ideaId)} />
          <FeatureButton label="Resubmit" data-testid="resubmit-btn" why={noTarget || (target.mine ? "" : "Own ideas only")} onClick={() => openDraft(target.ideaId, true)} />
          <FeatureButton label="Share anonymously" data-testid="ghost-mode-btn" why={noTarget || (canGhost || target.canGhostShare ? "" : "Not available for this idea")} onClick={() => { if (!anyBusy) openGhost(target); }} />
          <FeatureButton label="Test changes" data-testid="test-changes-btn" why={noTarget} onClick={() => openDraft(target.ideaId)} />
        </FeatureGroup>
        <FeatureGroup title="Downloads">
          <FeatureButton label="Inputs Excel" data-testid="skill-download-inputs_excel" why={noDownload} onClick={() => featureDownload("inputs_excel", "inputs-xlsx")} />
          <FeatureButton label="Inputs PDF" data-testid="skill-download-input_pdf" why={noDownload} onClick={() => featureDownload("input_pdf", "inputs")} />
          <FeatureButton label="Bulk Output PDFs" data-testid="skill-download-output_pdf" why={noDownload} onClick={() => downloadBulk("output_pdf", selected.size ? [...selected] : [target.ideaId])} />
          <FeatureButton label={shown.length && filtered ? `Export Excel (${shown.length})` : "Export Excel"} why={shown.length ? "" : "No ideas match"} onClick={() => { if (!anyBusy) exportExcel(); }} />
          {isAdmin ? (
            <>
              <FeatureButton label={`Month Inputs Excel${month ? ` (${monthRows.length})` : ""}`} why={monthWhy} onClick={() => { if (!anyBusy) monthInputsExcel(); }} />
              <FeatureButton label={`Month Inputs PDF${month ? ` (${monthRows.length})` : ""}`} why={monthWhy} onClick={() => { if (!anyBusy) monthInputsPdf(); }} />
              <FeatureButton label="Month Output PDF" why={monthWhy} onClick={() => { if (!anyBusy) monthOutputPdf(); }} />
            </>
          ) : null}
          {busy ? <span className="log-sub"><Loader2 size={13} className="spin" /> Working…</span> : null}
        </FeatureGroup>
        <FeatureGroup title="Selection">
          <FeatureButton label={allOn ? "Clear selection" : "Select all"} data-testid="select-all-btn" why={shown.length ? "" : "No ideas match"} onClick={toggleSelectAllShown} />
          {canBulkDelete ? (
            <>
              <FeatureButton label={showDeleted ? "Hide deleted" : "Show deleted"} data-testid="show-deleted-btn" aria-pressed={showDeleted} onClick={() => { setSelected(new Set()); setConfirm(null); setShowDeleted((v) => !v); }} />
              <FeatureButton label={`Delete selected${selected.size ? ` (${selected.size})` : ""}`} danger data-testid="skill-delete-selected" why={selected.size ? "" : "Select ideas first"} onClick={() => { if (!anyBusy) beginDelete([...selected]); }} />
            </>
          ) : null}
          <FeatureButton label="Refresh" data-testid="refresh-btn" onClick={() => { if (!anyBusy) load(); }} />
        </FeatureGroup>
        {canBulkDelete ? (
          <FeatureGroup title="Admin">
            <FeatureButton label="Delete idea" danger data-testid="delete-idea-btn" why={noTarget} onClick={() => { if (!anyBusy) beginDelete([target.ideaId]); }} />
            <FeatureButton label="Restore idea" data-testid="restore-idea-btn" why={target?.deleted ? "" : "Choose a deleted idea"} onClick={() => { if (!anyBusy) restoreIdea(target.ideaId); }} />
          </FeatureGroup>
        ) : null}
      </div>
    </div>
  );

  return (
    <section className="log-card" data-testid="skill-ideas-log" style={{ marginBottom: 16 }}>
      <div className="log-card-head">
        <div>
          <p className="mono log-stat-kicker">Screened in Claude (6 Filters skill)</p>
          <h2 className="log-title">{features ? "Features" : "Skill screenings"}</h2>
          <p className="log-sub">
            Every idea screened with the Claude skill is saved here automatically, by who submitted it and their team.
            You see your own ideas; team leads see their team; Business Heads see their division. Only the platform admin can delete an idea.
          </p>
        </div>
      </div>

      {features ? featuresView : null}

      {features && confirm ? (
        <div className="log-delete-all" role="alertdialog" aria-labelledby="skill-del-title" data-testid="skill-delete-confirm">
          <p id="skill-del-title" className="log-sub" style={{ fontWeight: 600 }}>
            Do you want to delete?
          </p>
          <p className="log-sub">
            {confirm.ids.length === 1
              ? `“${confirm.names[0]}” will be hidden from Logs and Stats. An audit record is kept.`
              : `Delete ${confirm.ids.length} ideas? They will be hidden from Logs and Stats. An audit record is kept.`}
          </p>
          {confirm.ids.length > 1 ? (
            <ul className="log-sub" style={{ margin: 0, paddingLeft: 18, maxHeight: 120, overflow: "auto" }}>
              {confirm.names.map((n, i) => (
                <li key={confirm.ids[i]}>{n}</li>
              ))}
            </ul>
          ) : null}
          <div className="log-delete-all-actions">
            <button
              type="button"
              className="log-btn log-btn-danger"
              disabled={anyBusy}
              data-testid="skill-delete-yes"
              onClick={doDelete}
            >
              {spin(confirm.ids.length === 1 ? `del-${confirm.ids[0]}` : "del-bulk", <Trash2 size={15} />)} Yes
            </button>
            <button type="button" className="log-btn" disabled={anyBusy} onClick={() => setConfirm(null)}>
              No
            </button>
          </div>
        </div>
      ) : null}

      {features && ghost ? (
        <div className="log-delete-all" data-testid="ghost-share-panel">
          <p className="mono log-stat-kicker">Ghost Mode</p>
          <h3 className="log-title" style={{ fontSize: 16, margin: "4px 0 8px" }}>
            Share anonymously — {ghost.proposition || ghost.ideaId}
          </h3>
          <p className="log-sub">
            Choose up to 10 Business Heads for an advisory GO or NO-GO. They will not see who sent this, who submitted the idea, or the team.
            Votes never change score or verdict.
          </p>
          <p className="log-sub" style={{ color: "#8a5a00" }}>
            Brand or product names can reveal the team.
          </p>
          {ghost.busy && !ghost.recipients.length ? (
            <p><Loader2 size={14} className="spin" /> Loading recipients…</p>
          ) : (
            <div className="log-ghost-list" style={{ maxHeight: 220, overflow: "auto", margin: "8px 0", border: "1px solid #d9d2c3", borderRadius: 8, padding: 8 }}>
              {(ghost.recipients || []).length ? (
                ghost.recipients.map((r) => (
                  <label key={r.email} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 2px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={ghost.selected.includes(r.email)}
                      disabled={ghost.busy || (!ghost.selected.includes(r.email) && ghost.selected.length >= 10)}
                      onChange={() => toggleGhostRecipient(r.email)}
                    />
                    <span>{r.name || r.email}{r.team ? ` · ${r.team}` : ""}</span>
                  </label>
                ))
              ) : (
                <p className="log-sub">No other Business Heads are available for this idea.</p>
              )}
            </div>
          )}
          {ghost.err ? <p style={{ color: "#b3261e" }}>{ghost.err}</p> : null}
          {ghost.msg ? <p style={{ color: "#1f7a3d" }}>{ghost.msg}</p> : null}
          <div className="log-delete-all-actions">
            <button type="button" className="log-btn" disabled={ghost.busy || !ghost.selected.length} onClick={sendGhost}>
              {ghost.busy ? <Loader2 size={15} className="spin" /> : null} Send ({ghost.selected.length}/10)
            </button>
            <button type="button" className="log-btn" disabled={ghost.busy} onClick={() => setGhost(null)}>Close</button>
          </div>
        </div>
      ) : null}

      {!features && filtered ? (
        <div className="feat-bar" data-testid="skill-filtered">
          <span className="mono log-sort">Filtered · {shown.length} of {(rows || []).length}</span>
          <button type="button" className="log-btn" onClick={clearFilters}>Clear filters</button>
        </div>
      ) : null}

      {!features && selected.size > 0 ? (
        <div className="log-delete-all" data-testid="skill-select-bar">
          <p style={{ fontWeight: 600 }}>{selected.size} selected</p>
          <div className="log-delete-all-actions">
            <span>Download selected</span>
            {[
              ["input_pdf", `Input PDF (${selected.size})`],
              ["output_pdf", `Output PDF (${selected.size})`],
            ].map(([kind, label]) => (
              <button key={kind} type="button" className="log-btn" disabled={anyBusy} data-testid={`skill-download-${kind}`} onClick={() => downloadBulk(kind)}>
                {label}
              </button>
            ))}
            <button type="button" className="log-btn" disabled={anyBusy} onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        </div>
      ) : null}

      {downloadNote || downloadLink ? (
        <div className="log-delete-all" role="status" data-testid="skill-download-toast">
          <p>
            {downloadNote || "Download ready."}{" "}
            {downloadLink ? (
              <a className="log-btn" href={downloadLink.url} download={downloadLink.filename}>
                Download zip
              </a>
            ) : null}
          </p>
        </div>
      ) : null}

      {ideaPage ? (
        <div className="log-card" data-testid="idea-page" style={{ marginBottom: 12 }}>
          <div className="log-card-head">
            <h2 className="log-title">{ideaPage.doc?.proposition || "Idea"}</h2>
            <button type="button" className="log-btn" onClick={() => setIdeaPage(null)}>Close</button>
          </div>
          {ideaPage.busy ? <p>Loading…</p> : null}
          {ideaPage.err ? <p style={{ color: "#b3261e" }}>{ideaPage.err}</p> : null}
          {ideaPage.doc ? (
            <div>
              <p>Version {ideaPage.doc.version} · {ideaPage.doc.total} / {ideaPage.doc.totalMax} · {ideaPage.doc.verdict}</p>
              <p>{(ideaPage.doc.scores ? ["f1", "f2", "f3", "f4", "f5"].map((k, i) => `F${i + 1} ${ideaPage.doc.scores[k]?.score ?? "—"}/20`) : []).join(" · ")}</p>
              <table className="log-table">
                <tbody>
                  {Object.entries(ideaPage.doc.inputs || {}).map(([k, v]) => (
                    <tr key={k}><td>{k}</td><td>{String(v ?? "")}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
      {features && draft ? (
        <div className="log-card draft-panel" data-testid="draft-panel" style={{ marginBottom: 12 }}>
          <div className="log-card-head">
            <h2 className="log-title">{resubmitting ? "Resubmit" : "Test changes"}</h2>
            <button type="button" className="log-btn" onClick={() => setDraft(null)}>Close</button>
          </div>
          <p>Saved version {draft.saved?.version}: {draft.saved?.total} / {draft.saved?.totalMax} · {draft.saved?.verdict}. Resubmissions used: {draft.resubmissions}.</p>
          {resubmitting ? <p>Edit the inputs, score the draft, then choose Save as resubmission.</p> : null}
          {!draft.draft?.result ? <p>The draft is not scored until you test the changes. It is not a resubmission.</p> : null}
          {["Your name", "Select your team"].map((field) => (
            <label key={field} className="draft-field draft-locked">
              <span>{field}</span>
              <input value={lockedDraftValue(field)} readOnly disabled tabIndex={-1} />
              <small>Verified by Slack code</small>
            </label>
          ))}
          {Object.keys(draft.saved?.inputs || {}).filter((field) => field !== "Your name" && field !== "Select your team").map((field) => {
            const fixed = (draft.fixedFields || []).includes(field);
            const changed = String(draftEdits[field] ?? "") !== String(draft.saved.inputs[field] ?? "");
            return (
              <label key={field} className="draft-field" style={{ background: changed ? "#fff4d6" : undefined }}>
                <span>{field}{fixed ? " (fixed)" : changed ? " (changed)" : ""}</span>
                <input
                  value={draftEdits[field] ?? ""}
                  disabled={fixed}
                  onChange={(e) => setDraftEdits((cur) => ({ ...cur, [field]: e.target.value }))}
                />
                {changed && draft.draft ? (
                  <input
                    placeholder="Reason for this change"
                    value={draftNotes[field] || ""}
                    onChange={(e) => setDraftNotes((cur) => ({ ...cur, [field]: e.target.value }))}
                    style={{ marginTop: 4 }}
                  />
                ) : null}
              </label>
            );
          })}
          {draft.draft?.result ? (
            <div className="draft-result" data-testid="draft-score">
              <b>Draft result</b>
              <p>Draft: {draft.draft.result.total} / {draft.draft.result.totalMax} · {draft.draft.result.verdict}. Calculator {draft.draft.result.calculator?.fingerprint}. F2 gate {draft.draft.result.calculator?.gates?.F2?.pass ? "pass" : "fail"}. F5 gate {draft.draft.result.calculator?.gates?.F5?.pass ? "pass" : "fail"}.</p>
              <p>{(draft.draft.result.filterScores || []).map((s, i) => `F${i + 1} ${s}/20`).join(" · ")}</p>
            </div>
          ) : null}
          <div className="draft-actions">
            <button type="button" className="log-btn" data-testid="discard-draft" disabled={Boolean(draftBusy)} onClick={async () => {
              setDraftError("");
              setDraftMissing("");
              setDraftBusy("discard");
              try {
                const j = await draftCall("discard");
                setDraft(j);
                setDraftEdits(j.saved?.inputs || {});
                setDraftNotes({});
              } catch (e) { setDraftError(e.message); }
              finally { setDraftBusy(""); }
            }}>Discard draft</button>
            <div className="draft-actions-right">
              <button type="button" className="log-btn" disabled={Boolean(draftBusy)} onClick={async () => {
                setDraftError("");
                setDraftBusy("submit");
                try {
                  const saved = await draftCall("submit", { changeNotes: draftNotes });
                  setDraft(null);
                  load();
                  setError("");
                  if (saved?.version) openIdea(ideaPage?.ideaId || draft.ideaId);
                } catch (e) { setDraftError(e.message); }
                finally { setDraftBusy(""); }
              }}>Save as resubmission</button>
              <button type="button" className="log-btn" data-testid="score-draft" disabled={Boolean(draftBusy)} onClick={scoreDraft}>
                {draftBusy === "score" ? "Scoring..." : "Score draft"}
              </button>
              {draftMissing ? <span className="draft-missing" data-testid="draft-missing">{draftMissing}</span> : null}
            </div>
          </div>
          {draftError ? <p className="draft-error" data-testid="draft-error">{draftError}</p> : null}
        </div>
      ) : null}
      {features && compare ? (
        <div className="log-card" data-testid="compare-panel" style={{ marginBottom: 12 }}>
          <div className="log-card-head">
            <h2 className="log-title">Compare versions</h2>
            <button type="button" className="log-btn" onClick={() => setCompare(null)}>Close</button>
          </div>
          {compare.busy ? <p>Loading…</p> : null}
          {compare.err ? <p style={{ color: "#b3261e" }}>{compare.err}</p> : null}
          {compare.left && compare.right ? (
            <div>
              <p data-testid="compare-score-change">
                {(compare.scoreChange?.filters || []).map((f) => `${f.filter} ${f.from} to ${f.to}`).join(", ")}
                {`, total ${compare.scoreChange.total.from} to ${compare.scoreChange.total.to}`}
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                {[compare.left, compare.right].map((side) => (
                  <div key={side.version}>
                    <b>Version {side.version}</b>
                    <p>{side.filterScores.map((s, i) => `F${i + 1} ${s}/20`).join(" · ")}</p>
                    <p>Total {side.total} / {side.totalMax} · {side.verdict}</p>
                  </div>
                ))}
              </div>
              <table className="log-table">
                <thead><tr><th>Input</th><th>Version {compare.left.version}</th><th>Version {compare.right.version}</th></tr></thead>
                <tbody>
                  {(compare.fields || []).map((f) => (
                    <tr key={f.field} style={f.changed ? { background: "#fff4d6" } : { color: "#8a8478" }}>
                      <td>{f.field}{f.changed && f.reason ? <div>Reason: {f.reason}</div> : null}</td>
                      <td>{f.left}</td>
                      <td>{f.right}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
      {error ? <p style={{ color: "#b3261e" }}>{error}</p> : null}
      {rows === null && !error ? <p><Loader2 size={14} className="spin" /> Loading…</p> : null}
      {rows && !shown.length ? (
        <div className="log-empty">{rows.length === 0 ? "No skill-screened ideas yet." : "No rows match this search or filter."}</div>
      ) : null}
      {features ? (
        <>
          <div className="feat-section" data-testid="features-filters">
            <h3 className="mono feat-heading">Filters</h3>
      <div className="log-toolbar">
        <label className="log-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, team, or idea" aria-label="Search name, team, or idea" />
        </label>
        <div className="log-scoped-filters">
          <label><span className="sr-only">View</span>
            <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="View">
              <option value="mine">Mine</option>
              <option value="team">My team's</option>
              <option value="all">All I can see</option>
            </select>
          </label>
          <label><span className="sr-only">Team-wise ideas</span>
            <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team-wise ideas submitted">
              <option value="">Team-wise ideas — all teams</option>
              {SUBMITTER_DEPARTMENTS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label><span className="sr-only">Month-wise ideas</span>
            <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month-wise ideas submitted">
              <option value="">Month-wise ideas — all months</option>
              {months.map((k) => <option key={k} value={k}>{monthLabel(k)}</option>)}
            </select>
          </label>
          <label><span className="sr-only">Submitter</span>
            <select value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Filter by submitter">
              <option value="">All submitters</option>
              {people.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label><span className="sr-only">Category</span>
            <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Filter by category">
              <option value="">All categories</option>
              {CATEGORY_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
        </div>
        <div className="log-pills" role="tablist" aria-label="Skill screening status filter">
          {PILLS.map((p) => (
            <button key={p.id} type="button" role="tab" aria-selected={status === p.id}
              className={`skill-pill${status === p.id ? " is-active" : ""}`}
              onClick={() => setStatus(status === p.id ? "ALL" : p.id)}>
              {p.label}<span className="mono">{counts[p.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="log-toolbar-meta">
          <span className="mono log-sort">Sorted by last updated</span>
          <div className="log-legend" aria-label="Filter bar colour key">
            <span><i className="tone-pass" /> 14+ of 20</span>
            <span><i className="tone-review" /> 10–13</span>
            <span><i className="tone-fail" /> Below 10</span>
          </div>
        </div>
      </div>

            <div className="feat-select-list">
              {shown.map((r) => (
                <label key={r.ideaId}>
                  <input type="checkbox" checked={selected.has(r.ideaId)} onChange={() => toggleSelect(r.ideaId)} />
                  <span>{r.proposition || "Untitled idea"}{r.deleted ? " (deleted)" : ""}</span>
                </label>
              ))}
            </div>
          </div>
      {rows ? <div className="log-card" data-testid="trends-panel" style={{ marginBottom: 12 }}>
        <h2 className="log-title">Trends</h2>
        <div className="log-scoped-filters">
          <select aria-label="Trend year" value={trendYear} onChange={(e) => setTrendYear(e.target.value)}>
            {[trendYearNow, String(Number(trendYearNow) - 1)].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <select aria-label="Trend period" value={trendPeriod} onChange={(e) => setTrendPeriod(e.target.value)}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
          </select>
          <select aria-label="Trend team" value={trendTeam} onChange={(e) => setTrendTeam(e.target.value)}>
            <option value="">All teams</option>
            {trends.teams.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Trend division" value={trendDivision} onChange={(e) => setTrendDivision(e.target.value)}>
            <option value="">All divisions</option>
            {trends.divisions.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <svg viewBox="0 0 640 180" width="100%" role="img" aria-label="Share of ideas in each score band">
          {trends.labels.map((label, bi) => {
            const step = trends.periods.length > 1 ? 584 / (trends.periods.length - 1) : 0;
            const pts = trends.periods.map((p, i) => {
              const x = 28 + (trends.periods.length > 1 ? i * step : 292);
              const y = 152 - (p.share[bi] / 100) * 124;
              return `${x},${y}`;
            }).join(" ");
            return <polyline key={label} fill="none" stroke={["#1f7a3d", "#3d8f5a", "#b7791f", "#c46b2c", "#b3261e", "#6b2d2d"][bi]} strokeWidth="2" points={pts} />;
          })}
        </svg>
        <table className="log-table">
          <thead><tr><th>Period</th><th>Ideas</th><th>Average score</th>{trends.labels.map((l) => <th key={l}>{l}</th>)}<th></th></tr></thead>
          <tbody>
            {trends.periods.map((p) => (
              <tr key={p.key}>
                <td>{p.key}</td><td>{p.n}</td><td>{p.avg}</td>
                {p.share.map((s, i) => <td key={trends.labels[i]}>{s}%</td>)}
                <td>{p.low ? "Low sample" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div> : null}
        </>
      ) : null}
      {!features && shown.length ? (
        <div className="log-table-wrap">
          <table className="log-table" aria-rowcount={shown.length}>
            <thead>
              <tr>
                <th style={{ width: 36 }}><span className="sr-only">Select</span></th>
                <th>Status</th><th>Proposition</th><th>Team</th><th>Created by</th>
                <th title="Manager review">Mgr review</th>
                <th title="Advisory Ghost Mode votes — never change score or verdict">Ghost votes</th>
                <th>Filters</th><th>Submitted</th>
                <th className="log-th-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const when = r.recordedAt ? new Date(r.recordedAt) : null;
                const pct = r.totalMax ? Math.round((r.total / r.totalMax) * 100) : null;
                const group = groupOf(r);
                return (
                  <tr key={r.ideaId} className="log-tr">
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.proposition || "idea"}`}
                        checked={selected.has(r.ideaId)}
                        onChange={() => toggleSelect(r.ideaId)}
                      />
                    </td>
                    <td>
                      <div className="log-status-cell">
                        <span className={`research-badge log-verdict used tone-${r.verdict}`}>{r.verdict}</span>
                        {r.deleted ? <span className="research-badge log-verdict used tone-NO-GO">Deleted</span> : null}
                        {pct != null ? <span className="log-score-chip">Score {pct}%</span> : null}
                        <span className="log-score-chip" data-testid="resubmission-count">
                          {r.resubmissions > 0 ? `${r.resubmissions} resubmission${r.resubmissions === 1 ? "" : "s"}` : "No resubmission"}
                        </span>
                        {r.resubmissions > 0 ? (
                          <span
                            className={`research-badge ${r.scoreChange > 0 ? "incomplete" : ""}`}
                            title={trailText(r)}
                            data-testid="resubmitted-chip"
                          >
                            {changeText(r)}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="log-open log-prop-cell">
                        <button type="button" className="log-prop-name" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left", font: "inherit" }} onClick={() => openIdea(r.ideaId)}>
                          {r.proposition || "Untitled idea"}
                        </button>
                        <span className="log-prop-owner">{r.submittedBy || "—"}</span>
                        {r.category || group ? <span className="log-prop-group">{r.category && group ? `${r.category} · ${group}` : r.category || group}</span> : null}
                      </div>
                    </td>
                    <td className="mono log-dept-cell">
                      <span className="log-dept-team">{r.submittedTeam || "—"}</span>
                      {r.division && r.division !== r.submittedTeam ? <span className="log-dept-division">{r.division}</span> : null}
                    </td>
                    <td>
                      {r.submittedBy || "—"}
                      {r.identityBasis === "verified" ? <span title="Identity confirmed with a Slack code" style={{ color: "#1f7a3d" }}> ✓ verified</span> : (
                        <span className="log-sub" title="Name was typed, not confirmed by a Slack code"> (not verified)</span>
                      )}
                    </td>
                    <td><span className="log-mgr-review">{mgrReview(r)}</span></td>
                    <td>{ghostVotesLabel(r.ghostVotes)}</td>
                    <td>
                      <div className="log-filters-cell">
                        <div className="log-seg" title={(r.filterScores || []).map((s, i) => `F${i + 1}: ${s}/20`).join("  ")}>
                          {(r.filterScores || []).map((s, i) => <span key={i} className={`log-seg-bit tone-${tone(s)}`} />)}
                        </div>
                        <div className="log-stage">{r.total} / {r.totalMax}</div>
                      </div>
                    </td>
                    <td className="mono log-submitted">
                      <span>{when ? when.toLocaleDateString() : ""}</span>
                      <span>{when ? when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                    </td>
                    <td className="log-actions-cell">
                      <div className="skill-row-actions">
                        <button type="button" className="log-export-btn" data-testid="open-idea-btn" onClick={() => openIdea(r.ideaId)}>
                          <span>Open</span>
                        </button>
                        <a className="log-export-btn" style={{ textDecoration: "none" }} href={dl(r.ideaId, "inputs")} download title="Download the entered inputs as a PDF">
                          <FileDown size={13} /><span>Input PDF</span>
                        </a>
                        <a className="log-export-btn log-export-btn-output" style={{ textDecoration: "none" }} href={dl(r.ideaId, "output")} download title="Download the Go/No-Go output as a PDF">
                          <FileDown size={13} /><span>Output PDF</span>
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
