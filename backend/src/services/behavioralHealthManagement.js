// Claim-cohort indicators, not line-level adjudication or staff productivity attribution.
export function managementAnalytics(claims,users,now=new Date()){
 const payerService=new Map(), staff=new Map(users.map(u=>[u.id,{id:u.id,name:u.displayName||u.email,assigned:0,preSubmission:0,submitted:0,overdue:0,withDenial:0}]));
 let unassigned=0;
 for(const claim of claims){
  const denied=(claim.denialCases||[]).length>0||claim.status==="DENIED";
  const owner=staff.get(claim.assignedToUserId);
  if(owner){owner.assigned++;if(["DRAFT","NEEDS_REVIEW","READY"].includes(claim.status))owner.preSubmission++;if(claim.claimSubmissionDate)owner.submitted++;if(denied)owner.withDenial++;const due=claim.nextFollowUpAt||claim.workDueAt;if(due&&claim.status!=="PAID"&&new Date(due)<now)owner.overdue++;}else unassigned++;
  if(!claim.claimSubmissionDate)continue;
  const payer=claim.payerEdiId?.trim()? "EDI: "+claim.payerEdiId.trim().toUpperCase():claim.payerName?.trim().toUpperCase()||"UNKNOWN PAYER";
  const codes=[...new Set((claim.serviceLines||[]).filter(l=>l.verified===true&&l.cptHcpcsCode?.trim()).map(l=>l.cptHcpcsCode.trim().toUpperCase()))];
  // Multi-code claims cannot allocate claim-wide payment or denial to one service.
  const service=codes.length===1?codes[0]:codes.length>1?"MULTIPLE CODES":"UNKNOWN CODE";
  const key=JSON.stringify([payer,service]);
  if(!payerService.has(key))payerService.set(key,{payer,service,submittedClaims:0,claimsWithDenial:0,paidRecordedCount:0,recordedPaidCents:0});
  const group=payerService.get(key);group.submittedClaims++;if(denied)group.claimsWithDenial++;
  if(claim.paidAmount!=null&&Number.isFinite(Number(claim.paidAmount))){group.paidRecordedCount++;group.recordedPaidCents+=Math.round(Number(claim.paidAmount)*100);}
 }
 return {staff:[...staff.values()],unassigned,payerService:[...payerService.values()].map(({recordedPaidCents,...g})=>({...g,recordedPaidAmount:g.paidRecordedCount?recordedPaidCents/100:null,denialShare:Math.round(g.claimsWithDenial/g.submittedClaims*1000)/10})).sort((a,b)=>b.submittedClaims-a.submittedClaims||a.payer.localeCompare(b.payer)||a.service.localeCompare(b.service))};
}
