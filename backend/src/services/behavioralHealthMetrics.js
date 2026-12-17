export function utilization(auth, now=new Date()) {
 const consumed=(auth.usage||[]).reduce((n,x)=>n+x.quantity,0);
 const remaining=auth.approvedQuantity==null?null:auth.approvedQuantity-consumed;
 const today=now.toISOString().slice(0,10);
 const from=auth.effectiveFrom?new Date(auth.effectiveFrom).toISOString().slice(0,10):null;
 const to=auth.effectiveTo?new Date(auth.effectiveTo).toISOString().slice(0,10):null;
 const status=auth.status!=="APPROVED"?"NOT_APPROVED":!from||!to||remaining===null?"NEEDS_REVIEW":to<today?"EXPIRED":from>today?"NOT_STARTED":remaining<=0?"EXHAUSTED":remaining<=2?"LOW_BALANCE":"ACTIVE";
 return {consumed,remaining,status};
}
export function validateUsage(auth,input,now=new Date()){
 if(auth.status!=="APPROVED"||!auth.authorizationNo||!auth.effectiveFrom||!auth.effectiveTo||auth.approvedQuantity==null)return "Approved authorization, dates and quantity required.";
 const date=input.serviceDate;
 if(date<new Date(auth.effectiveFrom).toISOString().slice(0,10)||date>new Date(auth.effectiveTo).toISOString().slice(0,10)||date>now.toISOString().slice(0,10))return "Service date is outside the authorized or completed date range.";
 if(input.quantity>utilization(auth,now).remaining)return "Insufficient remaining authorized quantity.";
 return null;
}
// Request turnaround is not provider encounter completion or authorship.
export function requestPerformance(users,rows,now=new Date()){
 return users.map(u=>{
 const mine=rows.filter(r=>r.assignedToUserId===u.id);
 const responded=mine.filter(r=>r.status==="RESPONDED");
 const durations=responded.filter(r=>r.resolvedAt&&new Date(r.resolvedAt)>=new Date(r.createdAt)).map(r=>(new Date(r.resolvedAt)-new Date(r.createdAt))/3600000);
 return {id:u.id,name:u.displayName||u.email,role:u.role,assigned:mine.length,responded:responded.length,pending:mine.length-responded.length,overdue:mine.filter(r=>r.status!=="RESPONDED"&&r.dueAt&&new Date(r.dueAt)<now).length,meanRequestHours:durations.length?Math.round(durations.reduce((a,b)=>a+b,0)/durations.length*10)/10:null};
 });
}
