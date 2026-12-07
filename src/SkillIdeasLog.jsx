import { Fragment, useEffect, useMemo, useState } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";

const VERDICT_COLOR = { GO: "#1f7a3d", WATCH: "#b7791f", "NO-GO": "#b3261e" };
const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/**
 * Ideas recorded by the Claude skill, shown by who submitted them and their team.
 * The server decides what each person may see (own ideas, team lead's team, Business Head's division, Admin).
 * Read-only: nothing here changes or deletes a record.
 */
export default function SkillIdeasLog() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState("");
  const [detail, setDetail] = useState({});

  const load = () => {
    setError("");
    fetch("/api/skill-ideas", { credentials: "include" })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => (ok ? setRows(j.ideas || []) : setError(j.error || "Could not load.")))
      .catch(() => setError("Could not load."));
  };
  useEffect(load, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows || []).filter(
      (r) => !q || [r.proposition, r.submittedBy, r.submittedTeam, r.division, r.verdict].join(" ").toLowerCase().includes(q)
    );
  }, [rows, query]);

  const toggle = (id) => {
    setOpen(open === id ? "" : id);
    if (open !== id && !detail[id]) {
      fetch(`/api/skill-ideas?id=${encodeURIComponent(id)}`, { credentials: "include" })
        .then((r) => r.json())
        .then((j) => setDetail((d) => ({ ...d, [id]: j })));
    }
  };

  const exportCsv = () => {
    const head = ["Idea ID", "Proposition", "Submitted by", "Team", "Division", "Verdict", "Score", "Out of", "Version", "Identity", "Recorded at"];
    const lines = [head.map(csvCell).join(",")].concat(
      shown.map((r) =>
        [r.ideaId, r.proposition, r.submittedBy, r.submittedTeam, r.division, r.verdict, r.total, r.totalMax, r.version, r.identityBasis, r.recordedAt]
          .map(csvCell)
          .join(",")
      )
    );
    const url = URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `skill-screenings-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="log-card" data-testid="skill-ideas-log" style={{ marginTop: 16 }}>
      <div className="log-card-head">
        <div>
          <p className="mono log-stat-kicker">Recorded by the Claude skill</p>
          <h2 className="log-title">Skill screenings</h2>
          <p className="log-sub">
            Ideas screened in Claude, shown by who submitted them and their team. You see your own ideas; team leads see
            their team; Business Heads see their division. These are stored permanently and cannot be deleted.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" className="btn" onClick={load}><RefreshCw size={14} /> Refresh</button>
          <button type="button" className="btn" onClick={exportCsv} disabled={!shown.length}><Download size={14} /> Export CSV</button>
        </div>
      </div>
      <input
        className="log-search"
        style={{ width: "100%", margin: "8px 0" }}
        placeholder="Search idea, name, team or verdict"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error ? <p style={{ color: "#b3261e" }}>{error}</p> : null}
      {rows === null && !error ? <p><Loader2 size={14} className="spin" /> Loading…</p> : null}
      {rows && !shown.length ? <p className="log-sub">No skill-screened ideas to show yet.</p> : null}
      {shown.length ? (
        <table className="log-table" style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ textAlign: "left" }}>
              <th>Proposition</th><th>Submitted by</th><th>Team</th><th>Verdict</th><th>Score</th><th>Ver.</th><th>Recorded</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <Fragment key={r.ideaId}>
                <tr onClick={() => toggle(r.ideaId)} style={{ cursor: "pointer", borderTop: "1px solid #ddd" }}>
                  <td><strong>{r.proposition}</strong><br /><span className="log-sub">{r.division}</span></td>
                  <td>
                    {r.submittedBy}
                    {r.identityBasis === "verified" ? <span title="Identity confirmed with a Slack code" style={{ color: "#1f7a3d" }}> ✓ verified</span> : null}
                    {r.identityBasis === "declared_unmatched" || r.identityBasis === "declared_matched" ? (
                      <span className="log-sub" title="Name was typed, not confirmed by a Slack code"> (not verified)</span>
                    ) : null}
                  </td>
                  <td>{r.submittedTeam}</td>
                  <td style={{ color: VERDICT_COLOR[r.verdict], fontWeight: 600 }}>
                    {r.verdict}{r.verdictBasis === "awaiting_business_head" ? " (awaiting BH)" : ""}
                  </td>
                  <td>{r.total} / {r.totalMax}</td>
                  <td>{r.version}</td>
                  <td>{r.recordedAt ? new Date(r.recordedAt).toLocaleDateString() : ""}</td>
                </tr>
                {open === r.ideaId ? (
                  <tr>
                    <td colSpan={7} style={{ background: "#faf8f3", padding: 12 }}>
                      {!detail[r.ideaId] ? "Loading…" : (
                        <>
                          <p><strong>Biggest gap:</strong> {detail[r.ideaId].biggestGap || "none recorded"}</p>
                          {detail[r.ideaId].decision ? (
                            <p><strong>Business Head decision:</strong> {detail[r.ideaId].decision.decision} by {detail[r.ideaId].decision.by}. {detail[r.ideaId].decision.comment}</p>
                          ) : null}
                          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, maxHeight: 360, overflow: "auto" }}>
                            {detail[r.ideaId].reportMarkdown || JSON.stringify(detail[r.ideaId].scores, null, 2)}
                          </pre>
                          <p className="log-sub">For the full PDF, ask Claude: “download the PDF for {r.proposition}”.</p>
                        </>
                      )}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
