import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";

const CSS = `
.graveyard{min-height:100vh;background:#12141a;color:#f4f1ea;font-family:'Sora',system-ui,sans-serif;font-size:16px;line-height:1.5;padding:28px 20px 48px;}
.graveyard *{box-sizing:border-box;}
.graveyard-head{max-width:980px;margin:0 auto 22px;text-align:center;}
.graveyard-stone{display:inline-block;min-width:220px;padding:18px 28px 16px;border:1px solid #3a3f4b;border-radius:90px 90px 12px 12px;background:#1b1e27;color:#f7f3ea;}
.graveyard-stone h1{margin:0;font-size:28px;font-weight:700;letter-spacing:.04em;}
.graveyard-stone p{margin:6px 0 0;color:#d5d0c6;font-size:16px;}
.graveyard-back{margin-top:14px;background:transparent;color:#f4f1ea;border:1px solid #5c6472;border-radius:999px;padding:8px 14px;font:inherit;cursor:pointer;}
.graveyard-tools{max-width:980px;margin:0 auto 18px;display:flex;flex-wrap:wrap;gap:10px;}
.graveyard-tools input,.graveyard-tools select{font:inherit;font-size:16px;color:#f4f1ea;background:#1b1e27;border:1px solid #4a5160;border-radius:10px;padding:8px 10px;min-width:140px;}
.graveyard-tools input[aria-label="Search proposition or category"]{flex:1 1 280px;min-width:260px;}
.graveyard-tools label{display:flex;align-items:center;gap:8px;color:#f4f1ea;font-size:16px;}
.graveyard-list{max-width:980px;margin:0 auto;display:grid;grid-template-columns:1fr;gap:14px;}
.graveyard-card{background:#1c2029;border:1px solid #343a46;border-radius:16px;padding:16px 18px;}
.graveyard-card h2{margin:8px 0 6px;font-size:22px;line-height:1.3;color:#fffaf2;}
.graveyard-meta{color:#d5d0c6;font-size:16px;margin:0;}
.graveyard-badge{display:inline-block;border:1px solid #c45454;color:#ffd6d6;border-radius:999px;padding:2px 10px;font-size:16px;font-weight:700;letter-spacing:.04em;}
.graveyard-badge.revived{border-color:#7d9a78;color:#dff5d8;}
.graveyard-badge.watch{border-color:#c4a054;color:#ffe7b8;}
.graveyard-change{margin:10px 0 0;color:#f4f1ea;font-size:16px;}
.graveyard-tag{display:inline-block;margin-top:10px;border:1px solid #5c6472;border-radius:999px;padding:2px 10px;color:#efeae0;font-size:16px;}
.graveyard-link{margin-top:10px;background:transparent;color:#f4f1ea;border:0;padding:0;font:inherit;text-decoration:underline;cursor:pointer;}
.graveyard-empty{max-width:980px;margin:24px auto;color:#d5d0c6;font-size:16px;}
.graveyard-newer{position:fixed;inset:0;background:rgba(8,9,12,.72);display:grid;place-items:center;padding:20px;}
.graveyard-newer .graveyard-card{width:min(560px,100%);}
@media (max-width:640px){.graveyard{padding:18px 12px 36px;}.graveyard-stone h1{font-size:24px;}}
`;

function unique(cards, key) {
  return [...new Set(cards.map((c) => c[key]).filter(Boolean))].sort();
}

function when(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function GraveyardPage({ onBack }) {
  const [cards, setCards] = useState([]);
  const [watch, setWatch] = useState([]);
  const [includeWatch, setIncludeWatch] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [division, setDivision] = useState("");
  const [category, setCategory] = useState("");
  const [team, setTeam] = useState("");
  const [failed, setFailed] = useState("");
  const [sort, setSort] = useState("recent");
  const [query, setQuery] = useState("");
  const [newer, setNewer] = useState(null);

  useEffect(() => {
    let stop = false;
    setLoading(true);
    setError("");
    fetch(`/api/skill-ideas?graveyard=1${includeWatch ? "&watch=1" : ""}`, { credentials: "include" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Could not open the Graveyard.");
        if (stop) return;
        setCards(body.cards || []);
        setWatch(body.watch || []);
      })
      .catch((e) => {
        if (!stop) setError(e.message || "Could not open the Graveyard.");
      })
      .finally(() => {
        if (!stop) setLoading(false);
      });
    return () => {
      stop = true;
    };
  }, [includeWatch]);

  const openNewer = async (ideaId) => {
    setNewer({ ideaId, busy: true });
    try {
      const res = await fetch(`/api/skill-ideas?id=${encodeURIComponent(ideaId)}`, { credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) setNewer({ ideaId, err: body.error || "Could not open the newer version." });
      else setNewer({ ideaId, doc: body });
    } catch {
      setNewer({ ideaId, err: "Could not open the newer version." });
    }
  };

  const pool = includeWatch ? [...cards, ...watch] : cards;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = pool.filter((c) => {
      if (division && c.division !== division) return false;
      if (category && c.category !== category) return false;
      if (team && c.team !== team) return false;
      if (failed && c.failedFilter !== failed) return false;
      if (q && !`${c.proposition} ${c.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
    rows.sort((a, b) => (sort === "score" ? b.total - a.total : new Date(b.screenedAt) - new Date(a.screenedAt)));
    return rows;
  }, [pool, division, category, team, failed, query, sort]);

  return (
    <main className="graveyard" data-testid="graveyard-page">
      <style>{CSS}</style>
      <header className="graveyard-head">
        <div className="graveyard-stone">
          <h1>Graveyard</h1>
          <p>Rejected ideas, and the ones that came back.</p>
        </div>
        <div>
          <button type="button" className="graveyard-back" onClick={onBack}>
            Back
          </button>
        </div>
      </header>
      <div className="graveyard-tools">
        <input aria-label="Search proposition or category" placeholder="Search proposition or category" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Division" value={division} onChange={(e) => setDivision(e.target.value)}>
          <option value="">All divisions</option>
          {unique(pool, "division").map((v) => (
            <option key={v} value={v}>{v}</option>
          ))}
        </select>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {unique(pool, "category").map((v) => (
            <option key={v} value={v}>{v}</option>
          ))}
        </select>
        <select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">All teams</option>
          {unique(pool, "team").map((v) => (
            <option key={v} value={v}>{v}</option>
          ))}
        </select>
        <select aria-label="Failed filter" value={failed} onChange={(e) => setFailed(e.target.value)}>
          <option value="">All failed filters</option>
          {unique(pool, "failedFilter").map((v) => (
            <option key={v} value={v}>{v}</option>
          ))}
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="recent">Most recent</option>
          <option value="score">Total score</option>
        </select>
        <label>
          <input type="checkbox" checked={includeWatch} onChange={(e) => setIncludeWatch(e.target.checked)} />
          Include WATCH ideas never resubmitted
        </label>
      </div>
      {loading ? (
        <p className="graveyard-empty">
          <Loader2 size={18} className="spin" /> Opening the Graveyard…
        </p>
      ) : null}
      {error ? <p className="graveyard-empty">{error}</p> : null}
      {!loading && !error && !shown.length ? <p className="graveyard-empty">No rejected ideas to show.</p> : null}
      <div className="graveyard-list">
        {shown.map((card) => (
          <article key={`${card.ideaId}-${card.revived ? "revived" : "dead"}`} className="graveyard-card" data-testid="graveyard-card">
            <span className={`graveyard-badge${card.revived ? " revived" : card.verdict === "WATCH" ? " watch" : ""}`}>{card.revived ? "Revived" : card.verdict === "WATCH" ? "WATCH" : "NO-GO"}</span>
            <span className="graveyard-meta">
              {" "}
              {card.total} / {card.totalMax}
            </span>
            <h2>{card.reason}</h2>
            <p className="graveyard-meta">
              {card.proposition}
              {card.division ? ` · ${card.division}` : ""}
              {card.category ? ` · ${card.category}` : ""}
            </p>
            <p className="graveyard-change">What would change the verdict: {card.verdictChange}</p>
            <p className="graveyard-meta">
              {card.team || "Team not recorded"}
              {card.showSubmitterName && card.submitterName ? ` · ${card.submitterName}` : ""}
              {card.screenedAt ? ` · ${when(card.screenedAt)}` : ""}
            </p>
            <span className="graveyard-tag">{card.failedFilter}</span>
            {card.revived ? (
              <div>
                <button type="button" className="graveyard-link" onClick={() => openNewer(card.ideaId)}>
                  Open the newer version
                </button>
              </div>
            ) : null}
          </article>
        ))}
      </div>
      {newer ? (
        <div className="graveyard-newer" role="dialog" aria-label="Newer version">
          <div className="graveyard-card">
            {newer.busy ? <p>Opening the newer version…</p> : null}
            {newer.err ? <p>{newer.err}</p> : null}
            {newer.doc ? (
              <>
                <h2>{newer.doc.proposition}</h2>
                <p className="graveyard-meta">
                  Version {newer.doc.version} · {newer.doc.total} / {newer.doc.totalMax} · {newer.doc.verdict}
                </p>
              </>
            ) : null}
            <button type="button" className="graveyard-back" onClick={() => setNewer(null)}>
              Close
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
