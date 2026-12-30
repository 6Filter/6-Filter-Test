import { useCallback, useEffect, useState } from "react";

export const ZOOM_MIN = 60;
export const ZOOM_MAX = 160;
export const ZOOM_STEP = 10;
export const ZOOM_DEFAULT = 100;
export const ZOOM_STORAGE_KEY = "6ft-zoom";

export function clampZoom(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return ZOOM_DEFAULT;
  const stepped = Math.round(n / ZOOM_STEP) * ZOOM_STEP;
  if (stepped < ZOOM_MIN) return ZOOM_MIN;
  if (stepped > ZOOM_MAX) return ZOOM_MAX;
  return stepped;
}

export function readStoredZoom() {
  try {
    const raw = globalThis.sessionStorage?.getItem(ZOOM_STORAGE_KEY);
    if (raw == null || raw === "") return ZOOM_DEFAULT;
    return clampZoom(raw);
  } catch {
    return ZOOM_DEFAULT;
  }
}

export function storeZoom(pct) {
  try {
    globalThis.sessionStorage?.setItem(ZOOM_STORAGE_KEY, String(clampZoom(pct)));
  } catch {
    /* storage can be blocked */
  }
}

export function applyPageZoom(pct) {
  if (typeof document === "undefined") return;
  const zoom = clampZoom(pct) / 100;
  document.querySelectorAll("[data-page-zoom]").forEach((el) => {
    el.style.zoom = zoom === 1 ? "" : String(zoom);
  });
}

function isTypingTarget(el) {
  if (!el || el === document.body) return false;
  const tag = String(el.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return Boolean(el.isContentEditable);
}

export default function ZoomControl() {
  const [pct, setPct] = useState(() => readStoredZoom());

  const commit = useCallback((next) => {
    const value = clampZoom(next);
    setPct(value);
    storeZoom(value);
    applyPageZoom(value);
  }, []);

  useEffect(() => {
    applyPageZoom(pct);
  }, [pct]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        commit(pct + ZOOM_STEP);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        commit(pct - ZOOM_STEP);
      } else if (e.key === "0") {
        e.preventDefault();
        commit(ZOOM_DEFAULT);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit, pct]);

  return (
    <div className="zoom-control" role="group" aria-label="Zoom" data-testid="zoom-control">
      <style>{ZOOM_CSS}</style>
      <button
        type="button"
        className="zoom-btn"
        data-testid="zoom-out"
        aria-label="Zoom out"
        disabled={pct <= ZOOM_MIN}
        onClick={() => commit(pct - ZOOM_STEP)}
      >
        −
      </button>
      <span className="zoom-readout" aria-live="polite" data-testid="zoom-value">
        {pct}%
      </span>
      <button
        type="button"
        className="zoom-btn"
        data-testid="zoom-in"
        aria-label="Zoom in"
        disabled={pct >= ZOOM_MAX}
        onClick={() => commit(pct + ZOOM_STEP)}
      >
        +
      </button>
      {pct !== ZOOM_DEFAULT ? (
        <button type="button" className="zoom-reset" data-testid="zoom-reset" aria-label="Reset zoom" onClick={() => commit(ZOOM_DEFAULT)}>
          Reset
        </button>
      ) : null}
    </div>
  );
}

export const ZOOM_CSS = `
.zoom-control{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;}
.zoom-btn{width:36px;height:36px;border-radius:10px;background:#FFFDF8;border:1px solid #D7CFBF;color:#2A2722;font:700 20px/1 system-ui,sans-serif;cursor:pointer;padding:0;}
.zoom-btn:hover:not(:disabled){background:#F3EEE3;}
.zoom-btn:disabled{opacity:.4;cursor:not-allowed;}
.zoom-btn:focus-visible,.zoom-reset:focus-visible{outline:2px solid #2A2722;outline-offset:2px;}
.zoom-readout{min-width:48px;text-align:center;font-size:13px;font-variant-numeric:tabular-nums;color:#7A6A52;}
.zoom-reset{border:0;background:transparent;color:#2A2722;font:600 12px/1 system-ui,sans-serif;cursor:pointer;padding:4px 2px;}
.page-zoom{min-width:0;}
@media (max-width:700px){
  .masthead .zoom-control{order:4;width:100%;margin-top:8px;}
  .login-zoom{display:flex;justify-content:flex-start;margin:0 0 12px;}
}
`;
