// Request evidence is not encounter or signature evidence. Never infer billability.
export const DOCUMENTATION_TYPES = Object.freeze([
  "MISSING_DOCUMENTATION", "DIAGNOSIS_CLARIFICATION", "PROCEDURE_JUSTIFICATION",
  "MEDICAL_NECESSITY", "OPERATIVE_NOTE", "PROGRESS_NOTE", "SIGNATURE_ATTESTATION",
  "PRIOR_AUTH_EVIDENCE"
]);

export function documentationRequestWhere(user, ledTeamIds = []) {
  if (!user?.organizationId || !user?.id) throw new Error("Authenticated organization required");
  return {
    organizationId: user.organizationId,
    claim: { organizationId: user.organizationId, deletedAt: null },
    requestType: { in: [...DOCUMENTATION_TYPES] },
    ...(user.role === "PROVIDER" ? (ledTeamIds.length ? { OR: [{assignedToUserId:user.id},{assignedTeamId:{in:ledTeamIds}}] } : { assignedToUserId: user.id }) : {})
  };
}

export function summarizeDocumentationRequests(rows, now = new Date()) {
  const counts = { total: rows.length, responded: 0, incomplete: 0, signaturePending: 0, overdue: 0, unassigned: 0 };
  const items = rows.map(row => {
    const responded = row.status === "RESPONDED";
    const overdue = !responded && row.dueAt != null && new Date(row.dueAt).getTime() < now.getTime();
    const signaturePending = !responded && row.requestType === "SIGNATURE_ATTESTATION";
    if (responded) counts.responded++;
    else counts.incomplete++;
    if (overdue) counts.overdue++;
    if (signaturePending) counts.signaturePending++;
    if (!responded && !row.assignedToUserId) counts.unassigned++;
    return { ...row, overdue, signaturePending, responded };
  });
  return { counts, items, asOf: now.toISOString() };
}
