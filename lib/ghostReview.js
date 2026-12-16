/**
 * Public Ghost Mode review page: /ghost-review?t=<token>
 * Shows scorecard + report only (no submitter / sender / team). GO / NO-GO + comment.
 */
import { ghostForToken, ghostVote, GHOST_MIN_COMMENT } from "./ghostMode.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const CSS = `body{margin:0;background:#faf8f3;color:#222;font:15px/1.5 system-ui,Segoe UI,sans-serif}main{max-width:720px;margin:24px auto;padding:0 16px}
.card{background:#fff;border:1px solid #d9d2c3;border-radius:12px;padding:18px 20px;margin-bottom:14px}h1{font-size:19px;margin:0 0 4px}h2{font-size:15px;margin:12px 0 6px}
.mu{color:#6b6558;font-size:13px}.msg{padding:10px 12px;border-radius:8px;background:#f4f1ea}.err{background:#fde8e6;color:#8c1d18}
.seg{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}i{display:inline-block;min-width:64px;padding:4px 8px;border-radius:8px;background:#f1ebe0;font-style:normal;font-size:12px;text-align:center}
.pre{white-space:pre-wrap;word-break:break-word;font:13px/1.45 ui-monospace,Consolas,monospace;margin:0;max-height:360px;overflow:auto}
textarea{width:100%;min-height:90px;border:1px solid #d9d2c3;border-radius:8px;padding:8px;font:inherit;box-sizing:border-box}
.row{display:flex;gap:10px;margin-top:10px}button{flex:1;border:0;border-radius:9px;padding:11px;font:600 15px system-ui;color:#fff;cursor:pointer}
.ok{background:#1f7a3d}.no{background:#b3261e}.foot{margin-top:14px;color:#6b6558;font-size:12px}
.cd{font-variant-numeric:tabular-nums;font-weight:600}`;

const page = (body) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>6 Filters Test - Ghost Mode review</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;

function send(res, status, html) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(html);
}

function readForm(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 20000) reject(new Error("too large"));
    });
    req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(raw))));
    req.on("error", reject);
  });
}

function ideaCard(e) {
  const idea = e.idea || {};
  const filters = (idea.filters || [])
    .map((f) => `<i>${esc(f.filter)} ${esc(f.score)}/${esc(f.max)}</i>`)
    .join("");
  return `<div class="card"><h1>${esc(idea.proposition || "Idea")}</h1>
<div class="mu">Ghost Mode · anonymous advisory vote · version ${esc(idea.version)}</div>
<div class="mu">Score ${esc(idea.total)} / ${esc(idea.totalMax)} · ${esc(idea.verdict)}${idea.biggestGap ? " · Biggest gap: " + esc(idea.biggestGap) : ""}</div>
${idea.division || idea.category ? `<div class="mu">${esc([idea.division, idea.category].filter(Boolean).join(" · "))}</div>` : ""}
<div class="seg">${filters}</div>
<h2>Report</h2>
<pre class="pre">${esc(idea.reportMarkdown || "No report text was saved.")}</pre>
</div>`;
}

function countdown(msLeft) {
  const ms = Math.max(0, Number(msLeft) || 0);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `<div class="mu">Time left: <span class="cd" id="cd">${h}h ${m}m</span></div>
<script>(function(){var left=${ms};var el=document.getElementById('cd');if(!el)return;setInterval(function(){left=Math.max(0,left-60000);var hh=Math.floor(left/3600000),mm=Math.floor((left%3600000)/60000);el.textContent=hh+'h '+mm+'m';},60000)})();</script>`;
}

function voteForm(t, vote, comment, msLeft) {
  return `<form class="card" method="post" action="/ghost-review"><input type="hidden" name="t" value="${esc(t)}">
<h2>Your anonymous vote${vote ? ": " + esc(vote) : ""}</h2>
${countdown(msLeft)}
<label class="mu" for="c">Comment (required, at least ${GHOST_MIN_COMMENT} characters)</label>
<textarea id="c" name="comment" required minlength="${GHOST_MIN_COMMENT}">${esc(comment || "")}</textarea>
<div class="row"><button class="ok" type="submit" name="vote" value="GO">GO</button><button class="no" type="submit" name="vote" value="NO-GO">NO-GO</button></div>
<p class="foot">Your identity is hidden from other Business Heads. Admins can see it.</p>
</form>`;
}

export async function handleGhostReview(req, res) {
  const url = new URL(req.url || "/", "http://x");
  if (url.pathname !== "/ghost-review") return false;
  try {
    if (req.method === "POST") {
      const f = await readForm(req);
      try {
        const out = await ghostVote({ token: f.t, vote: f.vote, comment: f.comment });
        send(
          res,
          200,
          page(
            `<div class="card"><h1>Vote recorded</h1><p>Your anonymous <b>${esc(out.vote)}</b> is saved. It does not change any score or verdict. You can close this page.</p>
<p class="foot">Your identity is hidden from other Business Heads. Admins can see it.</p></div>`
          )
        );
        return true;
      } catch (e) {
        const view = await ghostForToken(f.t).catch(() => null);
        if (!view) return send(res, 400, page(`<div class="card msg err">${esc(e.message)}</div>`)), true;
        return (
          send(
            res,
            400,
            page(`<div class="card msg err">${esc(e.message)}</div>${ideaCard(view)}${voteForm(f.t, f.vote, f.comment, view.msLeft)}`)
          ),
          true
        );
      }
    }
    if (req.method !== "GET") return send(res, 405, page('<div class="card msg err">Not allowed.</div>')), true;
    const view = await ghostForToken(url.searchParams.get("t"));
    if (!view) return send(res, 404, page('<div class="card msg err">This link is not valid.</div>')), true;
    if (view.alreadyVoted) {
      return send(
        res,
        200,
        page(`${ideaCard(view)}<div class="card msg">You already voted on this request. Votes cannot be changed.</div>
<p class="foot">Your identity is hidden from other Business Heads. Admins can see it.</p>`)
      ), true;
    }
    if (view.expired || view.closed) {
      return send(
        res,
        200,
        page(`${ideaCard(view)}<div class="card msg err">This Ghost Mode request has closed.</div>`)
      ), true;
    }
    send(res, 200, page(`${ideaCard(view)}${voteForm(url.searchParams.get("t"), "", "", view.msLeft)}`));
    return true;
  } catch {
    send(res, 500, page('<div class="card msg err">Something went wrong. Try the link again.</div>'));
    return true;
  }
}
