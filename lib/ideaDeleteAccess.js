import { normalizeEmail } from "./auth.js";

/** Only this ADMIN email may soft-delete or restore Log ideas. Never trust a client flag. */
export const IDEA_DELETE_EMAIL = "tanmay.v@cavinkare.com";

export function canDeleteIdeas(user) {
  if (String(user?.role || "").trim() !== "ADMIN") return false;
  const list = String(process.env.SKILL_IDEA_DELETE_EMAILS || IDEA_DELETE_EMAIL)
    .split(",")
    .map((x) => normalizeEmail(x))
    .filter(Boolean);
  return list.includes(normalizeEmail(user?.email));
}

export function deleteActorEmail(user) {
  return normalizeEmail(user?.email) || "";
}

export function optionalDeleteReason(reason) {
  return String(reason || "").trim().slice(0, 2000) || "Deleted from Logs by admin.";
}
