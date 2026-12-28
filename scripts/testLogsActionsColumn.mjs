/** The Logs row actions line up on wide and narrow screens. */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { LOGS_HTML, buildLogsPayload } from "../lib/skillLogsView.js";

const rows = [0, 1, 2].map((i) => ({
  ideaId: "i" + i, proposition: "Idea " + i, verdict: "GO", total: 72, totalMax: 100, filterScores: [14, 14, 14, 14, 16],
  submittedBy: "Asha", submittedTeam: "PC", effectiveOwner: "asha@x.com", category: "Hair oils", division: "Personal Care",
  recordedAt: "2026-12-02T05:00:00Z", resubmissions: i === 1 ? 1 : 0, scoreChange: 0, trail: [], verdictBasis: "skill",
}));

const browser = await chromium.launch();
async function measure(width, admin) {
  const pg = await browser.newPage({ viewport: { width, height: 800 } });
  await pg.setContent(LOGS_HTML);
  const d = buildLogsPayload({ rows, me: { name: "Asha", team: "PC", verified: true, canDelete: admin }, origin: "o", args: { view: "logs", limit: 500 }, roster: new Map(), viewerEmail: "asha@x.com" });
  await pg.evaluate((p) => window.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: p } }, "*"), JSON.parse(JSON.stringify(d)));
  await pg.waitForSelector("tr.row");
  const out = await pg.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    rows: [...document.querySelectorAll("tr.row .ra")].map((g) => [...g.querySelectorAll("button")].map((b) => {
      const r = b.getBoundingClientRect();
      return { t: b.textContent, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), off: b.disabled, tip: b.parentElement.title || "" };
    })),
  }));
  await pg.close();
  return out;
}

try {
  const wide = await measure(1400, true);
  for (const r of wide.rows) {
    assert.deepEqual(r.map((b) => b.t), ["Compare", "Share anonymously", "Delete"]);
    assert.equal(new Set(r.map((b) => b.y)).size, 1);
    assert.equal(new Set(r.map((b) => b.w + "x" + b.h)).size, 1);
    assert.equal(r[1].x - (r[0].x + r[0].w), 8);
    assert.deepEqual(r.map((b) => b.x), wide.rows[0].map((b) => b.x));
  }
  const off = wide.rows.filter((r) => r[0].off);
  assert.equal(off.length, 2);
  assert.match(off[0][0].tip, /No other version/);

  const narrow = await measure(480, true);
  assert.ok(narrow.scroll <= 480, "no sideways overflow at 480px");
  for (const r of narrow.rows) {
    assert.equal(r[0].y, r[1].y);
    assert.equal(r[2].x, r[0].x);
    assert.ok(r[2].y > r[0].y);
    assert.equal(r[0].x, narrow.rows[0][0].x);
  }

  const member = await measure(1400, false);
  assert.ok(member.rows.every((r) => !r.some((b) => b.t === "Delete")));
  console.log("ok testLogsActionsColumn");
} finally {
  await browser.close();
}
