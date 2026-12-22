import { canDeleteIdeas, deleteActorEmail, optionalDeleteReason } from "./ideaDeleteAccess.js";
import { deleteIdea, deletePropositionsByIds, restoreDeletedProposition, restoreIdea } from "./db.js";
import { deleteSkillIdeasBulkForWeb, restoreSkillIdeaForWeb } from "./skillScreenings.js";
import { readJsonBody, sendJson } from "./http.js";

function forbid(res) {
  sendJson(res, 403, { error: "Only the platform admin can delete an idea." });
}

function isSkillId(id) {
  return String(id || "").startsWith("sf_");
}

export async function handleIdeasBulkDelete(req, res, { redactSecrets }) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "POST only." });
    return;
  }
  try {
    if (!canDeleteIdeas(req.user)) return forbid(res);
    const body = (await readJsonBody(req)) || {};
    const ideaIds = [...new Set((Array.isArray(body.ideaIds) ? body.ideaIds : []).map((x) => String(x || "").trim()).filter(Boolean))];
    if (!ideaIds.length) return sendJson(res, 400, { error: "Pass ideaIds." });
    if (ideaIds.length > 200) return sendJson(res, 400, { error: "Max 200 ids per call." });
    const reason = optionalDeleteReason(body.reason);
    const actor = deleteActorEmail(req.user);
    const skillIds = ideaIds.filter(isSkillId);
    const otherIds = ideaIds.filter((id) => !isSkillId(id));
    const deleted = [];
    const skipped = [];
    if (skillIds.length) {
      const out = await deleteSkillIdeasBulkForWeb(req.user, skillIds, reason);
      deleted.push(...(out.deleted || []));
      skipped.push(...(out.skipped || []));
    }
    if (otherIds.length) {
      const out = await deletePropositionsByIds(otherIds, actor, reason);
      deleted.push(...(out.ids || []));
      const gone = new Set(out.ids || []);
      for (const row of out.skipped || []) {
        if (gone.has(row.id)) continue;
        if (row.reason !== "not found") {
          skipped.push(row);
          continue;
        }
        const ok = await deleteIdea(row.id, actor, reason);
        if (ok) deleted.push(row.id);
        else skipped.push(row);
      }
    }
    sendJson(res, 200, { deleted, skipped });
  } catch (e) {
    const status = e.status || (e.forbidden ? 403 : 500);
    sendJson(res, status, { error: e.forbidden || e.status ? e.message : redactSecrets(e.message) });
  }
}

export async function handleIdeaRestore(req, res, id, { redactSecrets }) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "POST only." });
    return;
  }
  try {
    if (!canDeleteIdeas(req.user)) return forbid(res);
    if (!id) return sendJson(res, 400, { error: "Idea id is required." });
    let reason = "";
    try {
      const body = (await readJsonBody(req)) || {};
      reason = body.reason || "";
    } catch {
      /* no body */
    }
    if (isSkillId(id)) {
      const out = await restoreSkillIdeaForWeb(req.user, id, reason);
      return sendJson(res, 200, { restored: true, ideaId: out.ideaId });
    }
    const actor = deleteActorEmail(req.user);
    try {
      const doc = await restoreDeletedProposition(id, actor, reason);
      if (doc) return sendJson(res, 200, { restored: true, ideaId: id });
    } catch (e) {
      if (e.status !== 404 && !/No archived|not found/i.test(String(e.message || ""))) throw e;
    }
    const ok = await restoreIdea(id, actor, reason);
    if (!ok) return sendJson(res, 404, { error: "Idea not found." });
    sendJson(res, 200, { restored: true, ideaId: id });
  } catch (e) {
    const status = e.status || (e.forbidden ? 403 : 500);
    sendJson(res, status, { error: e.forbidden || e.userFacing || e.status ? e.message : redactSecrets(e.message) });
  }
}

export async function softDeleteOneIdea(user, id, reason) {
  if (!canDeleteIdeas(user)) {
    const e = new Error("Only the platform admin can delete an idea.");
    e.forbidden = true;
    e.status = 403;
    throw e;
  }
  const why = optionalDeleteReason(reason);
  const actor = deleteActorEmail(user);
  if (isSkillId(id)) {
    const out = await deleteSkillIdeasBulkForWeb(user, [id], why);
    if (!(out.deleted || []).length) {
      const e = new Error("Idea not found.");
      e.status = 404;
      throw e;
    }
    return { deleted: out.deleted, skipped: out.skipped };
  }
  const prop = await deletePropositionsByIds([id], actor, why);
  if (prop.deleted) return { deleted: prop.ids, skipped: prop.skipped };
  const ok = await deleteIdea(id, actor, why);
  if (!ok) {
    const e = new Error("Idea not found.");
    e.status = 404;
    throw e;
  }
  return { deleted: [id], skipped: [] };
}
