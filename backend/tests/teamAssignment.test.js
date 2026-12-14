import test from "node:test";
import assert from "node:assert/strict";
import { canRouteClinical, resolveClinicalTarget } from "../src/services/teamAssignment.js";
const team={id:"t",organizationId:"o",active:true,leadUserId:"lead"};
const lead={id:"lead",organizationId:"o",teamId:"t",status:"ACTIVE",role:"CLINICAL_REVIEWER"};
const member={...lead,id:"member",role:"PROVIDER"};
test("clinical team routing selects lead or eligible direct member",()=>{
 assert.equal(resolveClinicalTarget(team,[lead,member],null),lead);
 assert.equal(resolveClinicalTarget(team,[lead,member],"member"),member);
 assert.equal(resolveClinicalTarget(team,[{...lead,status:"SUSPENDED"}],null),null);
 assert.equal(resolveClinicalTarget(team,[{...member,teamId:"other"}],"member"),null);
 assert.equal(resolveClinicalTarget(team,[{...member,organizationId:"other"}],"member"),null);
});
test("only manager or own designated lead can route clinical request",()=>{
 assert.equal(canRouteClinical(lead,team,"t"),true);
 assert.equal(canRouteClinical(lead,team,"other"),false);
 assert.equal(canRouteClinical(member,team,"t"),false);
 assert.equal(canRouteClinical({...member,role:"ADMIN"},team,null),true);
 assert.equal(canRouteClinical({...lead,status:"SUSPENDED"},team,"t"),false);
});
