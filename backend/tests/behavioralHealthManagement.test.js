import test from "node:test";
import assert from "node:assert/strict";
import {managementAnalytics} from "../src/services/behavioralHealthManagement.js";
const base={payerName:"Synthetic",claimSubmissionDate:"2026-12-01",assignedToUserId:"u",status:"SUBMITTED",serviceLines:[{verified:true,cptHcpcsCode:"90834"}],paidAmount:"100.25"};
test("BH06 counts unique claims and separates multi-code payment cohorts",()=>{
 const result=managementAnalytics([base,{...base,denialCases:[{},{}],serviceLines:[...base.serviceLines,{verified:true,cptHcpcsCode:"90837"}]},{...base,claimSubmissionDate:null,status:"DRAFT",paidAmount:null}],[{id:"u",displayName:"Synthetic staff"}]);
 assert.equal(result.staff[0].assigned,3);
 assert.equal(result.staff[0].submitted,2);
 assert.equal(result.payerService.length,2);
 assert.equal(result.payerService.reduce((n,g)=>n+g.recordedPaidAmount,0),200.5);
 assert.equal(result.payerService.find(g=>g.service==="MULTIPLE CODES").claimsWithDenial,1);
});
test("BH06 unknown payment remains unknown; unverified codes excluded",()=>{
 const r=managementAnalytics([{...base,paidAmount:null,serviceLines:[{verified:false,cptHcpcsCode:"90834"}],assignedToUserId:null}],[]);
 assert.equal(r.payerService[0].service,"UNKNOWN CODE");assert.equal(r.payerService[0].recordedPaidAmount,null);assert.equal(r.unassigned,1);
});
