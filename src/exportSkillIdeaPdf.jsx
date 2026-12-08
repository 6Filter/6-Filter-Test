/** Off-screen PDF pages for ideas recorded by the Claude skill (inputs, and the scored output). */
import { createRoot } from "react-dom/client";
import { createOutputPdfDocument, exportElementToPdf, sanitizePdfFilenamePart } from "../lib/exportOutputPdf.js";

const show = (v) => (v == null || v === "" ? "—" : typeof v === "string" ? v : JSON.stringify(v));
const wait = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 120)));
const box = { width: 880, padding: 28, background: "#FFFDF8", color: "#222", fontFamily: "Arial, sans-serif", fontSize: 13 };

function Head({ d, kind }) {
  return (
    <>
      <p style={{ margin: 0, fontSize: 11, letterSpacing: 1, color: "#777" }}>CAVINKARE · 6 FILTERS · {kind}</p>
      <h1 style={{ margin: "4px 0", fontSize: 22 }}>{d.proposition}</h1>
      <p style={{ margin: "0 0 12px", color: "#555" }}>
        {d.submittedBy} · {d.submittedTeam} · {d.division} · recorded {d.recordedAt ? new Date(d.recordedAt).toLocaleString() : ""}
      </p>
    </>
  );
}
function InputsDoc({ d }) {
  return (
    <div className="skill-pdf-root" style={box}>
      <Head d={d} kind="ENTERED INPUTS" />
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <tbody>
          {Object.entries(d.inputs || {}).map(([k, v]) => (
            <tr key={k} style={{ borderTop: "1px solid #ddd", verticalAlign: "top" }}>
              <td style={{ width: 240, padding: "5px 8px 5px 0", fontWeight: 600 }}>{k}</td>
              <td style={{ padding: "5px 0", whiteSpace: "pre-wrap" }}>{show(v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function OutputDoc({ d }) {
  const color = { GO: "#1f7a3d", WATCH: "#b7791f", "NO-GO": "#b3261e" }[d.verdict] || "#333";
  return (
    <div className="skill-pdf-root" style={box}>
      <Head d={d} kind="GO / NO-GO OUTPUT" />
      <p style={{ fontSize: 28, fontWeight: 700, color, margin: "4px 0" }}>
        {d.verdict} <span style={{ fontSize: 16, color: "#444" }}>{d.total} / {d.totalMax}</span>
      </p>
      {d.verdictBasis === "awaiting_business_head" ? <p>Waiting for the Business Head's decision.</p> : null}
      <p><strong>Biggest gap:</strong> {d.biggestGap || "none recorded"}</p>
      {d.resubmissions > 0 ? (
        <div style={{ margin: "8px 0", padding: 8, border: "1px solid #b7791f", background: "#fff7e6" }}>
          <strong>
            {d.scoreChange > 0 ? `Score up ${d.scoreChange}` : d.scoreChange < 0 ? `Score down ${Math.abs(d.scoreChange)}` : "Score unchanged"} after {d.resubmissions} resubmission{d.resubmissions === 1 ? "" : "s"}
          </strong>
          <div>{(d.trail || []).map((t) => `v${t.version}: ${t.total} ${t.verdict}`).join("  →  ")}</div>
          {(d.changeLog || []).map((c) => (
            <div key={c.version} style={{ marginTop: 6 }}>
              <strong>Version {c.version}</strong> ({c.verdict})
              {(c.changedFields || []).map((f) => (
                <div key={f.field} style={{ marginLeft: 10 }}>
                  {f.field}: {f.old || "-"} → {f.new || "-"}. Reason: {c.notes?.[f.field] || "none recorded"}
                </div>
              ))}
              {!(c.changedFields || []).length ? <div style={{ marginLeft: 10 }}>No input values changed.</div> : null}
            </div>
          ))}
        </div>
      ) : null}
      {d.decision ? <p><strong>Business Head decision:</strong> {d.decision.decision} by {d.decision.by}. {d.decision.comment}</p> : null}
      <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 12, lineHeight: 1.45 }}>
        {d.reportMarkdown || JSON.stringify(d.scores, null, 2)}
      </pre>
    </div>
  );
}

async function render(Comp, d, opts) {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-14000px;top:0;z-index:-1;pointer-events:none";
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    root.render(<Comp d={d} />);
    await wait();
    const el = host.querySelector(".skill-pdf-root");
    return await exportElementToPdf(el, { backgroundColor: "#FFFDF8", ...opts });
  } finally {
    try { root.unmount(); } catch { /* ignore */ }
    host.remove();
  }
}
const name = (d, tag) => `6-filter-${sanitizePdfFilenamePart(d.proposition || "idea")}-${tag}.pdf`;

export const exportSkillInputsPdf = (d) => render(InputsDoc, d, { filename: name(d, "inputs") });
export const exportSkillOutputPdf = (d) => render(OutputDoc, d, { filename: name(d, "output") });

async function many(docs, Comp, label, monthKey) {
  if (!docs.length) throw new Error("Nothing to export.");
  const pdf = createOutputPdfDocument();
  let i = 0;
  for (const d of docs) await render(Comp, d, { pdf, startNewIdea: i++ > 0, save: false });
  pdf.save(`6-filter-month-${sanitizePdfFilenamePart(monthKey || "month", "month")}-${label}.pdf`);
}
export const exportSkillMonthInputsPdf = (docs, m) => many(docs, InputsDoc, "inputs", m);
export const exportSkillMonthOutputPdf = (docs, m) => many(docs, OutputDoc, "output", m);
