import { deleteSkillIdeaForWeb, getSkillIdeaForWeb, listSkillIdeasForWeb } from "./skillScreenings.js";
import { sendJson } from "./http.js";

/** GET /api/skill-ideas  -> ideas the signed-in person may see (name, team, verdict, score).
 *  GET /api/skill-ideas?id=sf_...  -> one idea with inputs and report.
 *  DELETE /api/skill-ideas?id=sf_...  -> admin only; hides the idea everywhere, keeps an audit record. */
export async function handleSkillIdeas(req, res) {
  const user = req.user || res.locals?.user || req.session?.user;
  if (!user) return sendJson(res, 401, { error: "Sign in required." });
  try {
    const id = new URL(req.url, "http://x").searchParams.get("id");
    if (req.method === "DELETE") {
      if (!id) return sendJson(res, 400, { error: "Idea id is required." });
      return sendJson(res, 200, await deleteSkillIdeaForWeb(user, id));
    }
    if (id) return sendJson(res, 200, await getSkillIdeaForWeb(user, id));
    return sendJson(res, 200, { ideas: await listSkillIdeasForWeb(user) });
  } catch (e) {
    const status = e.forbidden ? 403 : e.userFacing ? 404 : 500;
    return sendJson(res, status, { error: e.forbidden || e.userFacing ? e.message : "Could not load skill ideas." });
  }
}
