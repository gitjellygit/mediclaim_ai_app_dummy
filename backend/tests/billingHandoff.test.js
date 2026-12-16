import test from "node:test";
import assert from "node:assert/strict";
import { assessBillingHandoff } from "../src/services/billingHandoff.js";
const base={status:"DRAFT",eligibilityStatus:"VERIFIED",eligibilityCheckedAt:new Date(),priorAuthRequired:false,priorAuthStatus:"NOT_REQUIRED",clinicalRequests:[],documents:[],serviceLines:[]};
test("BH03 never authorizes billing without trusted encounter evidence",()=>{
 const r=assessBillingHandoff(base);
 assert.equal(r.status,"REVIEW_REQUIRED");
 assert.equal(r.advisoryOnly,true);
 assert.ok(r.blockers.some(b=>b.code==="ENCOUNTER_EVIDENCE_UNVERIFIED"));
});
test("BH03 unresolved requests and eligibility/authorization gaps are explicit",()=>{
 const r=assessBillingHandoff({...base,eligibilityStatus:"NOT_CHECKED",priorAuthRequired:true,priorAuthStatus:"REQUIRED",clinicalRequests:[{status:"OPEN"}]});
 for(const code of ["ELIGIBILITY","AUTHORIZATION","OPEN_CLINICAL_REQUESTS"]) assert.ok(r.blockers.some(b=>b.code===code));
});
