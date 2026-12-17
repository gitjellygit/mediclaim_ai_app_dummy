import React from "react";
import {Alert,Button,Stack,Table,TableBody,TableCell,TableHead,TableRow,TableContainer,Typography} from "@mui/material";
import {OperationsApi} from "../../api/operations.js";
export default function ManagementAnalytics(){
 const [data,setData]=React.useState(null),[error,setError]=React.useState(""),[busy,setBusy]=React.useState(false);
 async function load(){setBusy(true);setError("");setData(null);try{setData(await OperationsApi.behavioralManagement());}catch(e){setError(e.message||"Unable to load management analytics");}finally{setBusy(false);}}
 const money=v=>v==null?"Not recorded":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(v);
 return <Stack spacing={1.5}><Typography variant="h6">Management analytics</Typography>
 <Button variant="outlined" sx={{alignSelf:"flex-start"}} disabled={busy} onClick={load}>{busy?"Loading…":"Load management analytics"}</Button>
 {error&&<Alert severity="error">{error}</Alert>}
 {data&&<><Alert severity="info">All non-deleted claims, not a verified behavioral-health-only cohort. Current ownership measures workload, not historical productivity. Denial share is claims with recorded denial divided by submitted claims; recorded paid amount is not reconciled revenue.</Alert>
 {data.truncated&&<Alert severity="warning">Latest 5,000 claims only; totals are limited to this cohort.</Alert>}
 <Typography variant="subtitle1">Staff workload — {data.unassigned} without a recognized current owner</Typography>
 <TableContainer><Table size="small"><TableHead><TableRow>{["Staff","Assigned","Pre-submission","Submitted","Overdue","With denial"].map(h=><TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead><TableBody>{data.staff.map(s=><TableRow key={s.id}>{[s.name,s.assigned,s.preSubmission,s.submitted,s.overdue,s.withDenial].map((v,i)=><TableCell key={i}>{v}</TableCell>)}</TableRow>)}</TableBody></Table></TableContainer>
 <Typography variant="subtitle1">Payer and service-code claim cohorts</Typography><Typography variant="caption">Multi-code claims are grouped separately; no claim payment is duplicated or allocated to individual service lines.</Typography>
 <TableContainer><Table size="small"><TableHead><TableRow>{["Payer","Service code","Submitted","With denial","Denial share","Recorded paid","Paid records"].map(h=><TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead><TableBody>{data.payerService.map(g=><TableRow key={JSON.stringify([g.payer,g.service])}>{[g.payer,g.service,g.submittedClaims,g.claimsWithDenial,g.denialShare+"%",money(g.recordedPaidAmount),g.paidRecordedCount].map((v,i)=><TableCell key={i}>{v}</TableCell>)}</TableRow>)}{!data.payerService.length&&<TableRow><TableCell colSpan={7}>No submitted claims in the cohort.</TableCell></TableRow>}</TableBody></Table></TableContainer></>}
 </Stack>;
}
