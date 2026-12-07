import { getSkillIdeaForWeb, listSkillIdeasForWeb } from "./skillScreenings.js";
import { sendJson } from "./http.js";

/** GET /api/skill-ideas  -> ideas the signed-in person may see (name, team, verdict, score).
 *  GET /api/skill-ideas?id=sf_...  -> one idea with inputs and report. Read-only. */
export async function handleSkillIdeas(req, res) {
  const user = req.user || res.locals?.user || req.session?.user;
  if (!user) return sendJson(res, 401, { error: "Sign in required." });
  try {
    const id = new URL(req.url, "http://x").searchParams.get("id");
    if (id) return sendJson(res, 200, await getSkillIdeaForWeb(user, id));
    return sendJson(res, 200, { ideas: await listSkillIdeasForWeb(user) });
  } catch (e) {
    return sendJson(res, e.userFacing ? 404 : 500, { error: e.userFacing ? e.message : "Could not load skill ideas." });
  }
}
