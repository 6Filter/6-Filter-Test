import { deleteSkillIdeaForWeb, getSkillIdeaForWeb, isSkillAdmin, listSkillIdeasForWeb } from "./skillScreenings.js";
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
 *  POST /api/skill-ideas {download:"month-output|month-inputs|month-inputs-xlsx", ids:[...], month}  -> admin only, one file for many ideas.
 *  POST /api/skill-ideas {action:"ghost_list_recipients"|"ghost_share"|"ghost_results", ideaId, recipientEmails?}  -> Ghost Mode (BH/Admin).
 *  DELETE /api/skill-ideas?id=sf_...  -> admin only; hides the idea everywhere, keeps an audit record. */
export async function handleSkillIdeas(req, res) {
  const user = req.user || res.locals?.user || req.session?.user;
  if (!user) return sendJson(res, 401, { error: "Sign in required." });
  try {
    const q = new URL(req.url, "http://x").searchParams;
    const id = q.get("id");
    const download = q.get("download");
    if (req.method === "POST") {
      const body = (await readJsonBody(req)) || {};
      if (GHOST.has(body.action)) {
        const ideaId = String(body.ideaId || "").trim();
        if (!ideaId) return sendJson(res, 400, { error: "Idea id is required." });
        if (body.action === "ghost_list_recipients") {
          return sendJson(res, 200, await ghostListRecipients(user, ideaId));
        }
        if (body.action === "ghost_share") {
          return sendJson(res, 200, await ghostShareIdea(user, ideaId, body.recipientEmails));
        }
        return sendJson(res, 200, await ghostGetResults(user, ideaId));
      }
      if (!MONTH.has(body.download)) return sendJson(res, 400, { error: "Unknown download." });
      if (!isSkillAdmin(user)) return sendJson(res, 403, { error: "Only the platform admin can export a month." });
      const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map((x) => String(x)))].slice(0, 500);
      const docs = [];
      for (const one of ids) {
        try { docs.push(await getSkillIdeaForWeb(user, one)); } catch { /* not visible: skipped */ }
      }
      return await sendDownload(res, body.download, docs, String(body.month || ""));
    }
    if (id && download) {
      if (!SINGLE.has(download)) return sendJson(res, 400, { error: "Unknown download." });
      return await sendDownload(res, download, [await getSkillIdeaForWeb(user, id)], "");
    }
    if (req.method === "DELETE") {
      if (!id) return sendJson(res, 400, { error: "Idea id is required." });
      return sendJson(res, 200, await deleteSkillIdeaForWeb(user, id));
    }
    if (id) return sendJson(res, 200, await getSkillIdeaForWeb(user, id));
    return sendJson(res, 200, { ideas: await listSkillIdeasForWeb(user) });
  } catch (e) {
    const status = e.status || (e.forbidden ? 403 : e.userFacing ? 404 : 500);
    return sendJson(res, status, { error: e.forbidden || e.userFacing || e.status ? e.message : "Could not load skill ideas." });
  }
}
