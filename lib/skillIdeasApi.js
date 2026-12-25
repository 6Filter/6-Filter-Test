import {
  deleteSkillIdeaForWeb,
  deleteSkillIdeasBulkForWeb,
  compareSkillIdeaVersions,
  handleIdeaDraft,
  getSkillIdeaForWeb,
  isSkillAdmin,
  listSkillIdeasForWeb,
  restoreSkillIdeaForWeb,
  canDeleteIdeas,
} from "./skillScreenings.js";
import { buildSkillDownload } from "./skillIdeaDownloads.js";
import { readJsonBody, sendJson } from "./http.js";
import {
  ghostListRecipients,
  ghostShareIdea,
  ghostGetResults,
} from "./ghostMode.js";

const SINGLE = new Set(["output", "inputs", "inputs-xlsx"]);
const MONTH = new Set(["month-output", "month-inputs", "month-inputs-xlsx"]);
const GHOST = new Set(["ghost_list_recipients", "ghost_share", "ghost_results"]);
const MUTATE = new Set(["delete", "restore"]);

async function sendDownload(res, kind, docs, month) {
  const f = await buildSkillDownload(kind, docs, month);
  res.statusCode = 200;
  res.setHeader("Content-Type", f.type);
  res.setHeader("Content-Disposition", `attachment; filename="${f.name}"`);
  res.setHeader("Content-Length", String(f.body.length));
  res.setHeader("Cache-Control", "no-store");
  res.end(f.body);
}

/** GET /api/skill-ideas  -> ideas the signed-in person may see (name, team, verdict, score).
 *  GET /api/skill-ideas?id=sf_...  -> one idea with inputs and report.
 *  GET /api/skill-ideas?id=sf_...&download=output|inputs|inputs-xlsx  -> a finished PDF or Excel file (built on the server).
 *  GET /api/skill-ideas?includeDeleted=1  -> admin allowlist: include soft-deleted rows.
 *  POST /api/skill-ideas {download:"month-...", ids:[...], month}  -> admin only, one file for many ideas.
 *  POST /api/skill-ideas {action:"ghost_*"| "delete"|"restore", ...}  -> Ghost Mode or soft delete/restore.
 *  DELETE /api/skill-ideas?id=sf_...  -> admin allowlist; body/query reason required (min 15 chars). */
export async function handleSkillIdeas(req, res) {
  const user = req.user || res.locals?.user || req.session?.user;
  try {
    const q = new URL(req.url, "http://x").searchParams;
    const id = q.get("id");
    const download = q.get("download");
    // Soft-delete / restore: allow through without a session so the handler can 403 + audit.
    if (req.method === "DELETE") {
      if (!id) return sendJson(res, 400, { error: "Idea id is required." });
      let reason = q.get("reason") || "";
      try {
        const body = (await readJsonBody(req)) || {};
        if (body.reason) reason = body.reason;
      } catch {
        /* no body */
      }
      return sendJson(res, 200, await deleteSkillIdeaForWeb(user, id, reason));
    }
    if (req.method === "POST") {
      const body = (await readJsonBody(req)) || {};
      if (body.action === "delete") {
        const ids = [
          ...(Array.isArray(body.ideaIds) ? body.ideaIds : []),
          body.ideaId,
        ]
          .map((x) => String(x || "").trim())
          .filter(Boolean);
        const unique = [...new Set(ids)];
        if (!unique.length) return sendJson(res, 400, { error: "Idea id is required." });
        if (unique.length === 1) {
          return sendJson(res, 200, await deleteSkillIdeaForWeb(user, unique[0], body.reason));
        }
        return sendJson(res, 200, await deleteSkillIdeasBulkForWeb(user, unique, body.reason));
      }
      if (body.action === "restore") {
        const ideaId = String(body.ideaId || "").trim();
        if (!ideaId) return sendJson(res, 400, { error: "Idea id is required." });
        return sendJson(res, 200, await restoreSkillIdeaForWeb(user, ideaId, body.reason));
      }
      if (!user) return sendJson(res, 401, { error: "Sign in required." });
      if (String(body.action || "").startsWith("draft_")) {
        const ideaId = String(body.ideaId || "").trim();
        if (!ideaId) return sendJson(res, 400, { error: "Idea id is required." });
        const action = String(body.action).slice("draft_".length);
        return sendJson(res, 200, await handleIdeaDraft(user, { ideaId, action, inputValues: body.inputValues, changeNotes: body.changeNotes }));
      }
      if (GHOST.has(body.action)) {
        const ideaId = String(body.ideaId || "").trim();
        if (!ideaId) return sendJson(res, 400, { error: "Idea id is required." });
        if (body.action === "ghost_list_recipients") {
          return sendJson(res, 200, await ghostListRecipients(user, ideaId));
        }
        if (body.action === "ghost_share") {
          return sendJson(
            res,
            200,
            await ghostShareIdea(user, ideaId, body.recipientEmails, { idempotencyKey: body.idempotencyKey })
          );
        }
        return sendJson(res, 200, await ghostGetResults(user, ideaId));
      }
      if (MUTATE.has(body.action)) return sendJson(res, 400, { error: "Unknown action." });
      if (!MONTH.has(body.download)) return sendJson(res, 400, { error: "Unknown download." });
      if (!isSkillAdmin(user)) return sendJson(res, 403, { error: "Only the platform admin can export a month." });
      const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map((x) => String(x)))].slice(0, 500);
      const docs = [];
      for (const one of ids) {
        try {
          docs.push(await getSkillIdeaForWeb(user, one));
        } catch {
          /* not visible: skipped */
        }
      }
      return await sendDownload(res, body.download, docs, String(body.month || ""));
    }
    if (!user) return sendJson(res, 401, { error: "Sign in required." });
    if (id && download) {
      if (!SINGLE.has(download)) return sendJson(res, 400, { error: "Unknown download." });
      return await sendDownload(res, download, [await getSkillIdeaForWeb(user, id)], "");
    }
    if (id && q.get("compare") === "1") {
      return sendJson(res, 200, await compareSkillIdeaVersions(user, id, q.get("left"), q.get("right")));
    }
    if (id) return sendJson(res, 200, await getSkillIdeaForWeb(user, id));
    if (q.get("graveyard") === "1") {
      const { listGraveyardForWeb } = await import("./graveyard.js");
      return sendJson(res, 200, await listGraveyardForWeb(user, { includeWatch: q.get("watch") === "1" }));
    }
    const includeDeleted = q.get("includeDeleted") === "1" && canDeleteIdeas(user);
    return sendJson(res, 200, { ideas: await listSkillIdeasForWeb(user, { includeDeleted }), canDelete: canDeleteIdeas(user) });
  } catch (e) {
    const status = e.status || (e.forbidden ? 403 : e.userFacing ? 404 : 500);
    return sendJson(res, status, {
      error: e.forbidden || e.userFacing || e.status ? e.message : "Could not load skill ideas.",
    });
  }
}
