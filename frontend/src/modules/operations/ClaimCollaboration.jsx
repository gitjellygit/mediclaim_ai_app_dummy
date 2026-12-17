import React from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography
} from "@mui/material";
import { ClaimsApi } from "../../api/claims.js";
import { OperationsApi } from "../../api/operations.js";
import { humanizeEnum } from "../../utils/displayLabels.js";

function dt(value) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleString("en-US");
}

function label(value) {
  return String(value || "")
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export default function ClaimCollaboration({ claimId, canEdit = false }) {
  const [comments, setComments] = React.useState([]);
  const [history, setHistory] = React.useState([]);
  const [users, setUsers] = React.useState([]);
  const [clinical, setClinical] = React.useState([]);
  const [body, setBody] = React.useState("");
  const [mentionUserId, setMentionUserId] = React.useState("");
  const [clinicalDraft, setClinicalDraft] = React.useState({
    requestType: "MISSING_DOCUMENTATION",
    requestText: "",
    assignedToUserId: "",
    dueAt: ""
  });
  const [approvalDraft, setApprovalDraft] = React.useState({
    requestType: "WRITE_OFF",
    amount: "",
    reason: ""
  });
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState("");
  async function perform(key, action) {
    if (pending) return;
    setPending(key); setError(""); setMessage("");
    try { await action(); } catch (e) { setError(e.message || "Unable to complete this action."); } finally { setPending(""); }
  }
  const panel = { p: 2, minWidth: 0, display: "flex", flexDirection: "column", gap: 1.5, borderRadius: 2 };
  const empty = { p: 1.5, border: "1px dashed", borderColor: "divider", borderRadius: 1, color: "text.secondary" };

  const load = React.useCallback(async () => {
    if (!claimId) return;
    const jobs = [
      OperationsApi.comments(claimId).then((r) => setComments(r?.items || [])),
      OperationsApi.ownershipHistory(claimId).then((r) => setHistory(r?.items || [])),
      OperationsApi.clinicalRequests().then((r) =>
        setClinical((r?.items || []).filter((item) => item.claimId === claimId))
      )
    ];
    if (canEdit) {
      jobs.push(
        ClaimsApi.workManagementUsers()
          .then((r) => setUsers(r?.items || []))
          .catch(() => setUsers([]))
      );
    }
    await Promise.all(jobs);
  }, [claimId, canEdit]);

  React.useEffect(() => {
    load().catch(() => setError("Some collaboration information could not be loaded. Refresh to retry."));
  }, [load]);

  async function addComment() {
    if (!body.trim()) return;
    await OperationsApi.addComment(claimId, {
      body: body.trim(),
      mentionUserIds: mentionUserId ? [mentionUserId] : []
    });
    setBody("");
    setMentionUserId("");
    setMessage("Comment added.");
    await load();
  }

  async function createClinical() {
    if (!clinicalDraft.requestText.trim()) return;
    await OperationsApi.createClinicalRequest({
      claimId,
      requestType: clinicalDraft.requestType,
      requestText: clinicalDraft.requestText.trim(),
      assignedToUserId: clinicalDraft.assignedToUserId || null,
      dueAt: clinicalDraft.dueAt
        ? new Date(`${clinicalDraft.dueAt}T23:59:59.000Z`).toISOString()
        : null
    });
    setClinicalDraft({
      requestType: "MISSING_DOCUMENTATION",
      requestText: "",
      assignedToUserId: "",
      dueAt: ""
    });
    setMessage("Clinical request created.");
    await load();
  }

  async function requestApproval() {
    const financialApproval = ["WRITE_OFF", "LARGE_ADJUSTMENT"].includes(approvalDraft.requestType);
    if (!approvalDraft.reason.trim()) return;
    if (financialApproval && !(Number(approvalDraft.amount) > 0)) {
      setError("Enter a positive amount for this financial approval.");
      return;
    }
    await OperationsApi.createApproval({
      claimId,
      requestType: approvalDraft.requestType,
      amount: approvalDraft.amount === "" ? null : Number(approvalDraft.amount),
      reason: approvalDraft.reason.trim()
    });
    setApprovalDraft({ requestType: "WRITE_OFF", amount: "", reason: "" });
    setMessage("Manager approval requested.");
  }

  return (
    <Paper variant="outlined" sx={{ p: {xs:1.5,md:2.5}, borderRadius:2 }} data-testid="claim-collaboration">
      <Typography variant="h6" fontWeight={750}>Operational Collaboration</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Keep claim follow-up, clinical clarification and ownership decisions inside PRISM.
      </Typography>

      {message && <Alert severity="success" sx={{ mb: 1 }} onClose={() => setMessage("")}>{message}</Alert>}

      {error && <Alert severity="error" sx={{mb:2}} onClose={()=>setError("")}>{error}</Alert>}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(2, minmax(0,1fr))" }, gap: 2, alignItems: "stretch" }}>
          <Paper variant="outlined" sx={{...panel,order:0}}>
            <Box><Typography variant="subtitle1" fontWeight={700}>Internal Comments</Typography><Typography variant="caption" color="text.secondary">Discuss this claim with your team.</Typography></Box>
            <Stack spacing={1.5} sx={{ flex: 1 }}>
              {comments.length === 0 && <Typography variant="body2" sx={empty}>No operational comments yet.</Typography>}
              {comments.slice(-8).map((item) => (
                <Box key={item.id} sx={{ p: 0.9, bgcolor: "grey.50", borderRadius: 1 }}>
                  <Typography variant="body2">{item.body}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {item.authorUser?.displayName || item.authorUser?.email} · {dt(item.createdAt)}
                  </Typography>
                </Box>
              ))}
              {canEdit && (
                <>
                  <TextField fullWidth size="small" multiline minRows={3} label="Add operational comment" value={body} onChange={(e) => setBody(e.target.value)} />
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{sm:"center"}}>
                    <FormControl size="small" sx={{ flex:1,minWidth:0 }}>
                      <InputLabel>Mention</InputLabel>
                      <Select label="Mention" value={mentionUserId} onChange={(e) => setMentionUserId(e.target.value)}>
                        <MenuItem value="">No mention</MenuItem>
                        {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.email}</MenuItem>)}
                      </Select>
                    </FormControl>
                    <Button variant="contained" onClick={()=>perform("comment",addComment)} disabled={!!pending||!body.trim()}>Add Comment</Button>
                  </Stack>
                </>
              )}
            </Stack>
          </Paper>
          <Paper variant="outlined" sx={{...panel,order:2}}>
            <Box><Typography variant="subtitle1" fontWeight={700}>Clinical Requests</Typography><Typography variant="caption" color="text.secondary">Request evidence or clarification from clinical staff.</Typography></Box>
            <Stack spacing={1.5}>
              {clinical.length === 0 && <Typography variant="body2" sx={empty}>No clinical clarification requests.</Typography>}
              {clinical.map((item) => (
                <Box key={item.id} sx={{ p: 0.9, bgcolor: "grey.50", borderRadius: 1 }}>
                  <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mb: 0.75 }}>
                    <Chip size="small" label={humanizeEnum(item.status)} />
                    <Chip size="small" variant="outlined" label={label(item.requestType)} />
                  </Stack>
                  <Typography variant="body2">{item.requestText}</Typography>
                  {item.responseText && <Typography variant="body2" color="success.main" sx={{ mt: 0.4 }}>Response: {item.responseText}</Typography>}
                  <Typography variant="caption" color="text.secondary">Due {dt(item.dueAt)}</Typography>
                </Box>
              ))}
              {canEdit && (
                <Stack spacing={1.5}>
                  <FormControl size="small">
                    <InputLabel>Request Type</InputLabel>
                    <Select label="Request Type" value={clinicalDraft.requestType} onChange={(e) => setClinicalDraft((c) => ({ ...c, requestType: e.target.value }))}>
                      {[
                        "MISSING_DOCUMENTATION","DIAGNOSIS_CLARIFICATION","PROCEDURE_JUSTIFICATION",
                        "MEDICAL_NECESSITY","OPERATIVE_NOTE","PROGRESS_NOTE","SIGNATURE_ATTESTATION",
                        "PRIOR_AUTH_EVIDENCE","OTHER"
                      ].map((v) => <MenuItem key={v} value={v}>{label(v)}</MenuItem>)}
                    </Select>
                  </FormControl>
                  <TextField fullWidth size="small" multiline minRows={2} label="What does the clinical team need?" value={clinicalDraft.requestText} onChange={(e) => setClinicalDraft((c) => ({ ...c, requestText: e.target.value }))} />
                  <Box sx={{display:"grid",gridTemplateColumns:{xs:"1fr",sm:"minmax(0,1fr) minmax(0,1fr)"},gap:1.5}}>
                    <FormControl size="small" fullWidth>
                      <InputLabel>Clinical Assignee</InputLabel>
                      <Select label="Clinical Assignee" value={clinicalDraft.assignedToUserId} onChange={(e) => setClinicalDraft((c) => ({ ...c, assignedToUserId: e.target.value }))}>
                        <MenuItem value="">Unassigned</MenuItem>
                        {users.filter((u) => ["CLINICAL_REVIEWER","PROVIDER"].includes(u.role)).map((u) => <MenuItem key={u.id} value={u.id}>{u.email}</MenuItem>)}
                      </Select>
                    </FormControl>
                    <TextField fullWidth size="small" type="date" label="Due" InputLabelProps={{ shrink: true }} inputProps={{ min: new Date().toISOString().slice(0, 10) }} value={clinicalDraft.dueAt} onChange={(e) => setClinicalDraft((c) => ({ ...c, dueAt: e.target.value }))} />
                  </Box>
                  <Button variant="contained" sx={{alignSelf:"flex-end"}} onClick={()=>perform("clinical",createClinical)} disabled={!!pending||!clinicalDraft.requestText.trim()}>Request</Button>
                </Stack>
              )}
            </Stack>
          </Paper>
          <Paper variant="outlined" sx={{...panel,order:3}}>
            <Box><Typography variant="subtitle1" fontWeight={700}>Ownership History</Typography><Typography variant="caption" color="text.secondary">Track assignments and priority changes.</Typography></Box>
            <Stack spacing={1.25}>
              {history.length === 0 && <Typography variant="body2" sx={empty}>No ownership changes recorded yet.</Typography>}
              {history.slice(0, 10).map((item) => (
                <Box key={item.id} sx={{ borderLeft: "2px solid", borderColor: "divider", pl: 1 }}>
                  <Typography variant="body2">
                    {item.previousAssigneeName || "Unassigned"} → {item.newAssigneeName || "Unassigned"}
                    {item.newPriority ? ` · Priority ${item.newPriority}` : ""}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {dt(item.createdAt)} · {item.changedByUser?.displayName || item.changedByUser?.email || "System"}
                  </Typography>
                  {item.reason && <Typography variant="caption" display="block">{item.reason}</Typography>}
                </Box>
              ))}
            </Stack>
          </Paper>

          {canEdit && (
              <Paper variant="outlined" sx={{...panel,order:1}}>
                <Box><Typography variant="subtitle1" fontWeight={700}>Request Manager Approval</Typography>
                <Typography variant="caption" color="text.secondary">
                  Use this for write-offs, large adjustments, closing recovery or exceptional overrides.
                </Typography></Box>
                <Stack spacing={1.5} sx={{flex:1}}>
                  <Box sx={{display:"grid",gridTemplateColumns:{xs:"1fr",sm:"minmax(0,1fr) minmax(0,1fr)"},gap:1.5}}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Approval Type</InputLabel>
                    <Select label="Approval Type" value={approvalDraft.requestType} onChange={(e) => setApprovalDraft((c) => ({ ...c, requestType: e.target.value }))}>
                      {["WRITE_OFF","LARGE_ADJUSTMENT","CLOSE_RECOVERY","ABANDON_APPEAL","EXCEPTION_OVERRIDE"].map((v) => <MenuItem key={v} value={v}>{label(v)}</MenuItem>)}
                    </Select>
                  </FormControl>
                  <TextField
                    size="small"
                    fullWidth
                    type="number"
                    label={["WRITE_OFF", "LARGE_ADJUSTMENT"].includes(approvalDraft.requestType) ? "Amount *" : "Amount (optional)"}
                    inputProps={{ min: 0.01, step: 0.01 }}
                    value={approvalDraft.amount}
                    onChange={(e) => setApprovalDraft((c) => ({ ...c, amount: e.target.value }))}
                  />
                  </Box>
                  <TextField fullWidth size="small" multiline minRows={3} label="Reason" value={approvalDraft.reason} onChange={(e) => setApprovalDraft((c) => ({ ...c, reason: e.target.value }))} />
                  <Button
                    variant="contained"
                    sx={{alignSelf:"flex-end"}}
                    onClick={()=>perform("approval",requestApproval)}
                    disabled={
                      !!pending || !approvalDraft.reason.trim() ||
                      (["WRITE_OFF", "LARGE_ADJUSTMENT"].includes(approvalDraft.requestType) && !(Number(approvalDraft.amount) > 0))
                    }
                  >
                    Request Approval
                  </Button>
                </Stack>
              </Paper>
          )}
      </Box>
    </Paper>
  );
}
