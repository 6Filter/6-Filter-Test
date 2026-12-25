/**
 * Part 130 — browser address ↔ screen. Pure helpers (no React).
 */

export const APP_ROUTE = Object.freeze({
  HOME: "/",
  LOG: "/log",
  STATS: "/stats",
  SETTINGS: "/settings",
  GRAVEYARD: "/graveyard",
});

export function propositionPath(id) {
  const cleaned = String(id || "").trim();
  if (!cleaned) return APP_ROUTE.HOME;
  return `/propositions/${encodeURIComponent(cleaned)}`;
}

/**
 * @returns {{ kind: "home"|"log"|"stats"|"settings"|"proposition"|"unknown", ideaId: string }}
 */
export function parseAppLocation(pathname = "/", search = "") {
  const path = String(pathname || "/").replace(/\/+$/, "") || "/";
  // Slack-style ?idea= wins on any path (including /).
  try {
    const q = new URLSearchParams(String(search || "").replace(/^\?/, "")).get("idea");
    if (q && String(q).trim()) return { kind: "proposition", ideaId: String(q).trim() };
  } catch {
    /* ignore */
  }
  if (path === "/" || path === "") return { kind: "home", ideaId: "" };
  if (path === "/log") return { kind: "log", ideaId: "" };
  if (path === "/stats") return { kind: "stats", ideaId: "" };
  if (path === "/settings") return { kind: "settings", ideaId: "" };
  if (path === "/graveyard") return { kind: "graveyard", ideaId: "" };
  const m = path.match(/^\/propositions\/([^/]+)$/i);
  if (m?.[1]) {
    try {
      return { kind: "proposition", ideaId: decodeURIComponent(m[1]) };
    } catch {
      return { kind: "proposition", ideaId: m[1] };
    }
  }
  return { kind: "unknown", ideaId: "" };
}

export function pathForView(view, ideaId = "") {
  if (view === "log") return APP_ROUTE.LOG;
  if (view === "stats") return APP_ROUTE.STATS;
  if (view === "settings") return APP_ROUTE.SETTINGS;
  if (view === "graveyard") return APP_ROUTE.GRAVEYARD;
  if (view === "form" || view === "result") {
    return ideaId ? propositionPath(ideaId) : APP_ROUTE.HOME;
  }
  return APP_ROUTE.HOME;
}

/**
 * Part 154 — which page of an idea was open ("#input" = the input form, "#output" = the GO/NO-GO output).
 * It lives in the address so a browser refresh brings the person back to the same page.
 * @returns {"input"|"output"|""}
 */
export function screenFromHash(hash = "") {
  const h = String(hash || "").replace(/^#/, "").trim().toLowerCase();
  if (h === "input") return "input";
  if (h === "output") return "output";
  return "";
}

export function hashForScreen(screen) {
  return screen === "input" ? "#input" : screen === "output" ? "#output" : "";
}

export const RETURN_IDEA_KEY = "primus_return_idea";

export function readStashedReturnIdea(storage = null) {
  try {
    const store = storage || (typeof sessionStorage !== "undefined" ? sessionStorage : null);
    if (!store) return "";
    return String(store.getItem(RETURN_IDEA_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function stashReturnIdea(id, storage = null) {
  const cleaned = String(id || "").trim();
  if (!cleaned) return;
  try {
    const store = storage || (typeof sessionStorage !== "undefined" ? sessionStorage : null);
    if (!store) return;
    store.setItem(RETURN_IDEA_KEY, cleaned);
  } catch {
    /* ignore */
  }
}

export function clearStashedReturnIdea(storage = null) {
  try {
    const store = storage || (typeof sessionStorage !== "undefined" ? sessionStorage : null);
    if (!store) return;
    store.removeItem(RETURN_IDEA_KEY);
  } catch {
    /* ignore */
  }
}
