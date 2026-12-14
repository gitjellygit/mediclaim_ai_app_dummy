export const CLINICAL_ROLES = new Set(["PROVIDER", "CLINICAL_REVIEWER"]);
export const CLAIM_ROLES = new Set(["ADMIN","CLAIMS_MANAGER","CLAIMS_SPECIALIST","DENIAL_SPECIALIST","PRIOR_AUTH_SPECIALIST"]);
export const TEAM_LEAD_ROLES = new Set([...CLINICAL_ROLES,...CLAIM_ROLES]);
export function isEligibleTeamMember(user, team, roles) {
  return Boolean(user && team?.active && user.status === "ACTIVE" && user.organizationId === team.organizationId && user.teamId === team.id && roles.has(user.role));
}
export function canRouteClinical(actor, team, existingTeamId) {
  if (!actor || actor.status !== "ACTIVE" || actor.organizationId !== team?.organizationId) return false;
  if (["ADMIN","CLAIMS_MANAGER"].includes(actor.role)) return true;
  return team.leadUserId === actor.id && actor.teamId === team.id && CLINICAL_ROLES.has(actor.role) && existingTeamId === team.id;
}
export function resolveClinicalTarget(team, users, memberId) {
  const target = users.find(u => u.id === (memberId || team.leadUserId));
  return isEligibleTeamMember(target, team, CLINICAL_ROLES) ? target : null;
}
