import React from "react";
import RefreshIcon from "@mui/icons-material/Refresh";
import { Alert, Box, Button, Chip, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { useNavigate } from "react-router-dom";
import BehavioralHealthMetrics from "./BehavioralHealthMetrics.jsx";
import ClinicalAssignmentDialog from "../../components/ClinicalAssignmentDialog.jsx";
import { OperationsApi } from "../../api/operations.js";
import { useAuth } from "../../context/AuthContext.jsx";
import { hasPermission, PERMISSIONS } from "../../security/permissions.js";

const filters = [["all","All requests"],["incomplete","Incomplete requests"],["responded","Responded"],["signaturePending","Signature evidence pending"],["overdue","Overdue"],["unassigned","Unassigned"]];
const label = value => String(value || "").replaceAll("_", " ");
const date = value => value ? new Date(value).toLocaleDateString() : "Not set";

export default function ClinicalDocumentation() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const allowed = hasPermission(user, PERMISSIONS.CLINICAL_VIEW) && hasPermission(user, PERMISSIONS.DOCUMENT_VIEW);
  const [data,setData] = React.useState(null);
  const [error,setError] = React.useState("");
  const [busy,setBusy] = React.useState(false);
  const [filter,setFilter] = React.useState("all");
  const [assignment,setAssignment] = React.useState(null);
  const [handoff,setHandoff] = React.useState(null);
  const [handoffError,setHandoffError] = React.useState("");
  const [handoffBusy,setHandoffBusy] = React.useState(false);
  const canHandoff = ["ADMIN","CLAIMS_MANAGER"].includes(user?.role);
  async function loadHandoff(){setHandoffBusy(true);setHandoffError("");setHandoff(null);try{setHandoff(await OperationsApi.billingHandoff());}catch(e){setHandoffError(e.message || "Unable to load handoff review");}finally{setHandoffBusy(false);}}
  const [assignmentOptions,setAssignmentOptions] = React.useState({items:[],manager:false});
  React.useEffect(()=>{if(allowed) OperationsApi.clinicalAssignmentOptions().then(setAssignmentOptions).catch(()=>setAssignmentOptions({items:[],manager:false}));},[allowed]);
  const refresh = React.useCallback(async () => {
    if (!allowed) return;
    setBusy(true); setError(""); setData(null);
    try { setData(await OperationsApi.clinicalDocumentation()); }
    catch { setError("Clinical documentation could not be loaded. Please retry."); }
    finally { setBusy(false); }
  },[allowed]);
  React.useEffect(() => { void refresh(); },[refresh]);
  if (!allowed) return <Box sx={{ p: { xs: 1, sm: 2, lg: 3 } }}><Alert severity="error">Clinical and document viewing permissions are required.</Alert></Box>;
  const rows = (data?.items || []).filter(row => filter === "all" || (filter === "incomplete" ? !row.responded : filter === "unassigned" ? !row.responded && !row.assignedToUserId : row[filter]));
  return <Stack spacing={2} sx={{ p: { xs: 1, sm: 2, lg: 3 } }} data-testid="clinical-documentation-page">
    <Stack direction={{ xs: "column", md: "row" }} justifyContent="space-between" alignItems={{ xs: "stretch", md: "center" }} spacing={2} sx={{ mb: 1 }}>
      <Box><Typography variant="h4" fontWeight={700}>Clinical Documentation</Typography><Typography color="text.secondary" variant="body2">Clinical evidence requests, ownership and deadlines</Typography></Box>
      <Button variant="outlined" startIcon={<RefreshIcon />} onClick={refresh} disabled={busy}>Refresh</Button>
    </Stack>
    <Alert severity="info">This dashboard tracks recorded claim-linked documentation requests. A response is not a verified signature or a billable encounter. Encounters without requests are not included.</Alert>
    {error && <Alert severity="error">{error}</Alert>}
    {busy && <Typography>Loading documentation requests…</Typography>}
    {data && <>
      {data.truncated && <Alert severity="warning">Showing the latest 500 requests only. Counts apply to this subset, not the entire organization.</Alert>}
      <Typography variant="caption">Scope: {data.scope === "ASSIGNED" ? "Assigned to you" : "Organization"} · As of {new Date(data.asOf).toLocaleString()}</Typography>
      <Box sx={{display:"grid",gridTemplateColumns:{xs:"repeat(2, 1fr)",md:"repeat(3, 1fr)",xl:"repeat(6, 1fr)"},gap:1.5}}>
        {[["total","Tracked requests","all"],["responded","Responded","responded"],["incomplete","Incomplete requests","incomplete"],["signaturePending","Signature evidence pending","signaturePending"],["overdue","Overdue","overdue"],["unassigned","Unassigned","unassigned"]].map(([key,title,target]) =>
          <Paper variant="outlined" key={key} sx={{p:1.5}}><Button onClick={() => setFilter(target)} fullWidth sx={{display:"block",textAlign:"left",textTransform:"none",color:"text.primary"}}><Typography variant="body2" color="text.secondary">{title}</Typography><Typography variant="h5" fontWeight={800}>{data.counts[key]}</Typography></Button></Paper>
        )}
      </Box>
      <TextField select size="small" label="Request filter" value={filter} onChange={e=>setFilter(e.target.value)} sx={{maxWidth:320}}>{filters.map(([key,title])=><MenuItem key={key} value={key}>{title}</MenuItem>)}</TextField>
      <TableContainer component={Paper} variant="outlined"><Table size="small"><TableHead><TableRow>{["Request type","Work team","Assigned to","Due","Status","Action"].map(title=><TableCell key={title}>{title}</TableCell>)}</TableRow></TableHead><TableBody>
        {rows.map(row=><TableRow key={row.id}><TableCell>{label(row.requestType)}</TableCell><TableCell>{row.teamName || "No team"}</TableCell><TableCell>{row.assignee || "Unassigned"}</TableCell><TableCell>{date(row.dueAt)}</TableCell><TableCell><Stack direction="row" spacing={0.5}><Chip size="small" label={label(row.status)} color={row.responded?"success":"default"}/>{row.overdue&&<Chip size="small" label="Overdue" color="error"/>}</Stack></TableCell><TableCell><Stack direction="row" spacing={0.5}>{!row.responded && (assignmentOptions.manager || assignmentOptions.items.some(t=>t.id===row.assignedTeamId)) && <Button size="small" variant="outlined" onClick={()=>setAssignment(row)}>{row.assignee?"Reassign":"Assign"}</Button>}{row.claimId ? <Button size="small" onClick={()=>navigate("/claims/"+encodeURIComponent(row.claimId))}>Open claim</Button> : <Button size="small" onClick={()=>navigate("/operations")}>Operations</Button>}</Stack></TableCell></TableRow>)}
        {!rows.length && <TableRow><TableCell colSpan={6}>No matching documentation requests recorded. Create a clinical request from Claim Collaboration to populate this queue.</TableCell></TableRow>}
      </TableBody></Table></TableContainer>
    </>}
    {canHandoff && <Paper variant="outlined" sx={{p:2}}>
      <Stack spacing={1.5}>
        <Typography variant="h6">Clinical-to-billing review</Typography>
        <Alert severity="info">Advisory assessment of existing pre-submission claims only. This does not approve billing, create claims or submit them.</Alert>
        <Button variant="outlined" disabled={handoffBusy} onClick={loadHandoff} sx={{alignSelf:"flex-start"}}>{handoffBusy?"Loading…":"Assess billing handoff"}</Button>
        {handoffError&&<Alert severity="error">{handoffError}</Alert>}
        {handoff&&<>{handoff.truncated&&<Alert severity="warning">Latest 100 pre-submission claims only.</Alert>}
          <TableContainer><Table size="small"><TableHead><TableRow>{["Claim","Service date","Review status","Blocking issues","Action"].map(h=><TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead><TableBody>
            {handoff.items.map(item=><TableRow key={item.claimId}><TableCell>{item.claimId}</TableCell><TableCell>{date(item.dateOfService)}</TableCell><TableCell><Chip size="small" color="warning" label="Review required"/></TableCell><TableCell>{item.blockers.map((b,i)=><Typography variant="body2" key={i}>{b.message}</Typography>)}</TableCell><TableCell><Button size="small" onClick={()=>navigate("/claims/"+encodeURIComponent(item.claimId))}>Open claim</Button></TableCell></TableRow>)}
            {!handoff.items.length&&<TableRow><TableCell colSpan={5}>No pre-submission claims found.</TableCell></TableRow>}
          </TableBody></Table></TableContainer></>}
      </Stack>
    </Paper>}
    {canHandoff && <BehavioralHealthMetrics/>}
    <ClinicalAssignmentDialog row={assignment} onClose={()=>setAssignment(null)} onSaved={refresh}/>
  </Stack>;
}
