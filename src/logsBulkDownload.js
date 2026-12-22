/** Start a Logs bulk download and report preparation progress. */
export async function downloadSelectedLogs(ideaIds, kind, { onProgress } = {}) {
  const ids = [...new Set((ideaIds || []).filter(Boolean))];
  const progressId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  onProgress?.({ prepared: 0, total: ids.length });
  const timer = setInterval(async () => {
    try {
      const res = await fetch(`/api/logs/bulk-download?progressId=${encodeURIComponent(progressId)}`, { credentials: "include" });
      if (!res.ok) return;
      const row = await res.json();
      onProgress?.(row);
    } catch {
      /* progress is optional while the zip is prepared */
    }
  }, 400);
  try {
    const res = await fetch("/api/logs/bulk-download", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ideaIds: ids, kind, progressId }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Could not download the selected ideas.");
    }
    const blob = await res.blob();
    const header = res.headers.get("Content-Disposition") || "";
    const named = /filename="([^"]+)"/.exec(header)?.[1];
    const day = new Date().toISOString().slice(0, 10);
    const filename = named || `Logs_${day}_${kind}_${ids.length}ideas.zip`;
    const url = URL.createObjectURL(blob);
    return { url, filename, skipped: Number(res.headers.get("X-Logs-Skipped") || 0) };
  } finally {
    clearInterval(timer);
  }
}
