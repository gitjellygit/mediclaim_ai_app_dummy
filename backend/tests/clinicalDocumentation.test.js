import test from "node:test";
import assert from "node:assert/strict";
import { documentationRequestWhere, summarizeDocumentationRequests } from "../src/services/clinicalDocumentation.js";

test("BH01 dashboard scopes requests to organization and excludes deleted claims", () => {
  const where = documentationRequestWhere({id:"provider",organizationId:"org",role:"PROVIDER"});
  assert.equal(where.assignedToUserId,"provider");
  assert.deepEqual(where.claim,{organizationId:"org",deletedAt:null});
  assert.equal(where.organizationId,"org");
  assert.ok(where.requestType.in.includes("SIGNATURE_ATTESTATION"));
  assert.equal(documentationRequestWhere({id:"manager",organizationId:"org",role:"CLAIMS_MANAGER"}).assignedToUserId,undefined);
  assert.throws(()=>documentationRequestWhere({id:"x"}));
});

test("BH01 counts incomplete and overdue requests without treating responses as signatures", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  const result = summarizeDocumentationRequests([
    {id:"1",status:"OPEN",requestType:"SIGNATURE_ATTESTATION",dueAt:"2026-12-13T00:00:00Z"},
    {id:"2",status:"RESPONDED",requestType:"SIGNATURE_ATTESTATION",dueAt:"2026-12-13T00:00:00Z",assignedToUserId:"u"},
    {id:"3",status:"UNABLE_TO_COMPLETE",requestType:"PROGRESS_NOTE",dueAt:"2026-12-13T00:00:00Z",assignedToUserId:"u"},
    {id:"4",status:"OPEN",requestType:"PROGRESS_NOTE",dueAt:null,assignedToUserId:"u"}
  ],now);
  assert.deepEqual(result.counts,{total:4,responded:1,incomplete:3,signaturePending:1,overdue:2,unassigned:1});
  assert.equal(result.items[1].overdue,false);
  assert.equal(result.items[1].signaturePending,false);
  assert.equal(result.items[1].signed,undefined);
  assert.equal(result.items[3].overdue,false);
  assert.equal(summarizeDocumentationRequests([],now).counts.total,0);
});
