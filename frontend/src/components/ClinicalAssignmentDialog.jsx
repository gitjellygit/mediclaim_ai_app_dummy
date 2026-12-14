import React from "react";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, MenuItem, Typography } from "@mui/material";
import { OperationsApi } from "../api/operations.js";

export default function ClinicalAssignmentDialog({row, onClose, onSaved}) {
  const [options,setOptions]=React.useState([]);
  const [teamId,setTeamId]=React.useState("");
  const [memberId,setMemberId]=React.useState("");
  const [error,setError]=React.useState("");
  const [busy,setBusy]=React.useState(false);
  React.useEffect(()=>{
    if (!row) return;
    let current=true;
    setError("");setOptions([]);setTeamId("");setMemberId("");setBusy(true);
    OperationsApi.clinicalAssignmentOptions().then(r=>{
      if (!current) return;
      const teams=(r.items || []).filter(t=>r.manager || t.id===row.assignedTeamId);
      setOptions(teams);
      if (teams.some(t=>t.id===row.assignedTeamId)) setTeamId(row.assignedTeamId);
    }).catch(e=>{if(current)setError(e.message || "Could not load assignment options");}).finally(()=>{if(current)setBusy(false);});
    return ()=>{current=false;};
  },[row]);
  const team=options.find(t=>t.id===teamId);
  const lead=team?.members.find(u=>u.id===team.leadUserId);
  async function save(){
    setBusy(true);setError("");
    try{await OperationsApi.assignClinicalRequest(row.id,{teamId,memberId:memberId || null});await onSaved?.();onClose();}
    catch(e){setError(e.message || "Could not save assignment");}
    finally{setBusy(false);}
  }
  return <Dialog open={Boolean(row)} onClose={()=>!busy&&onClose()} fullWidth maxWidth="sm">
    <DialogTitle>Assign clinical documentation request</DialogTitle>
    <DialogContent sx={{pt:"16px !important"}}><Stack spacing={2} sx={{pt:1}}>
      <Typography variant="body2" color="text.secondary">This updates documentation ownership only. Billing claim ownership remains unchanged.</Typography>
      {error&&<Alert severity="error">{error}</Alert>}
      {!busy&&!options.length&&<Alert severity="info">No eligible teams available for this request. An administrator can configure teams and leads in Operations.</Alert>}
      <TextField select fullWidth label="Work team" value={teamId} onChange={e=>{setTeamId(e.target.value);setMemberId("");}} disabled={busy}>
        <MenuItem value="">Select team</MenuItem>{options.map(t=><MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
      </TextField>
      <TextField select fullWidth label="Assign to" value={memberId} onChange={e=>setMemberId(e.target.value)} disabled={busy||!team}>
        <MenuItem value="" disabled={!lead}>{lead?"Team lead — "+(lead.displayName||lead.email):"Team lead not configured or not clinically eligible"}</MenuItem>
        {(team?.members||[]).map(u=><MenuItem key={u.id} value={u.id}>{u.displayName||u.email}</MenuItem>)}
      </TextField>
      <Typography variant="caption">Select the team lead for delegation, or choose a specific clinical member.</Typography>
    </Stack></DialogContent>
    <DialogActions><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy||!team||(!memberId&&!lead)}>Save assignment</Button></DialogActions>
  </Dialog>;
}
