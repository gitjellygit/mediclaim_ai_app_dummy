import { evaluateConfiguredRules } from "./configurableRuleEngine.js";
import { evaluateUsReadinessRules } from "./usReadinessRules.js";

// Advisory only: a draft claim is not an encounter or proof of clinical completion.
export function assessBillingHandoff(claim, rules = [], now = new Date()) {
  const blockers = [];
  const add = (code, message) => blockers.push({code,message});
  if (!["DRAFT","NEEDS_REVIEW","READY"].includes(claim.status)) add("CLAIM_LIFECYCLE","Claim is outside the pre-submission workflow.");
  if (claim.eligibilityStatus !== "VERIFIED" || !claim.eligibilityCheckedAt) add("ELIGIBILITY","Recorded eligibility verification is required.");
  if (claim.priorAuthRequired === true && (claim.priorAuthStatus !== "APPROVED" || !claim.authorizationNo)) add("AUTHORIZATION","Required authorization is not approved and recorded.");
  if (claim.priorAuthRequired == null || (claim.priorAuthRequired === false && claim.priorAuthStatus !== "NOT_REQUIRED")) add("AUTHORIZATION_REVIEW","Authorization applicability needs confirmation.");
  if (claim.priorAuthRequired === true && claim.priorAuthExpiry && new Date(claim.priorAuthExpiry).getTime() < now.getTime()) add("AUTHORIZATION_EXPIRY_REVIEW","Recorded authorization expiry needs review.");
  if (!Array.isArray(claim.clinicalRequests)) add("REQUESTS_UNAVAILABLE","Clinical request inventory is unavailable.");
  else if (claim.clinicalRequests.some(r => r.status !== "RESPONDED")) add("OPEN_CLINICAL_REQUESTS","One or more clinical requests are unresolved.");
  const issues = [...evaluateUsReadinessRules(claim,rules), ...evaluateConfiguredRules(claim,rules,{now})];
  for (const issue of issues.filter(i=>i.severity==="BLOCK")) add(issue.rule,issue.message);
  // No current trusted encounter-level signature/completion evidence is wired.
  add("ENCOUNTER_EVIDENCE_UNVERIFIED","Encounter-level clinical completion and signature evidence require verification.");
  return {status:"REVIEW_REQUIRED", blockers, advisoryOnly:true};
}
