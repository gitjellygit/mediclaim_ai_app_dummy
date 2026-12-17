import test from "node:test";
import assert from "node:assert/strict";
import { buildClaimCompleteness } from "../src/services/claimCompleteness.js";

function baseClaim(overrides = {}) {
  return {
    patientName: "Jane Doe",
    payerName: "Aetna",
    policyNo: "POL-1",
    memberId: "MEM-1",
    diagnosisText: "Low back pain",
    icd10Codes: [],
    serviceLines: [],
    dateOfService: new Date("2026-10-01T00:00:00.000Z"),
    amount: 100,
    totalBilledAmount: 100,
    eligibilityStatus: "VERIFIED",
    priorAuthRequired: false,
    priorAuthStatus: "NOT_REQUIRED",
    documents: [],
    codingSuggestions: [],
    ...overrides
  };
}

function byField(summary, field) {
  return summary.fields.find((item) => item.field === field);
}

test("Completeness - pending ICD/CPT suggestions are review, not missing", () => {
  const summary = buildClaimCompleteness(baseClaim({
    codingSuggestions: [
      { status: "PENDING", system: "ICD10_CM", suggestedCode: "M54.50" },
      { status: "PENDING", system: "CPT", suggestedCode: "99213" }
    ]
  }));

  assert.equal(byField(summary, "icd10Codes")?.state, "review");
  assert.equal(byField(summary, "icd10Codes")?.fixTarget, "coding-review");
  assert.equal(byField(summary, "serviceLines")?.state, "review");
  assert.equal(byField(summary, "serviceLines")?.fixTarget, "coding-review");
  assert.equal(summary.reviewFields >= 2, true);
});

test("Completeness - accepted ICD and verified CPT service line become complete", () => {
  const summary = buildClaimCompleteness(baseClaim({
    icd10Codes: ["M54.50"],
    serviceLines: [
      {
        cptHcpcsCode: "99213",
        verified: true,
        diagnosisPointers: ["M54.50"]
      }
    ]
  }));

  assert.equal(byField(summary, "icd10Codes")?.state, "complete");
  assert.equal(byField(summary, "serviceLines")?.state, "complete");
});

test("Completeness - no code and no suggestion remains genuinely missing", () => {
  const summary = buildClaimCompleteness(baseClaim());

  assert.equal(byField(summary, "icd10Codes")?.state, "missing");
  assert.equal(byField(summary, "serviceLines")?.state, "missing");
});


test("Completeness - saved provider taxonomy code clears review state", () => {
  const summary = buildClaimCompleteness(baseClaim({
    providerTaxonomyCode: "207Q00000X"
  }));

  assert.equal(byField(summary, "providerTaxonomyCode")?.state, "complete");
  assert.equal(byField(summary, "providerTaxonomy") == null, true);
});


test("Completeness - self-pay skips insurance-only requirements", () => {
  const summary = buildClaimCompleteness(baseClaim({
    payerName: "Self Pay",
    policyNo: null,
    memberId: null,
    eligibilityStatus: "NOT_CHECKED",
    priorAuthRequired: null,
    priorAuthStatus: "NOT_CHECKED"
  }));

  assert.equal(byField(summary, "payerName")?.state, "not_applicable");
  assert.equal(byField(summary, "policyNo")?.state, "not_applicable");
  assert.equal(byField(summary, "memberId")?.state, "not_applicable");
  assert.equal(byField(summary, "eligibilityStatus")?.state, "not_applicable");
  assert.equal(byField(summary, "priorAuthStatus")?.state, "not_applicable");
});

test("Completeness - selecting claim form activates only its additional requirements",()=>{
 const before=buildClaimCompleteness(baseClaim({claimForm:null}));
 const after=buildClaimCompleteness(baseClaim({claimForm:"INSTITUTIONAL"}));
 assert.equal(after.missingFields,before.missingFields+1);
 assert.equal(byField(after,"typeOfBill").state,"missing");
 assert.equal(byField(after,"revenueCode").state,"missing");
 assert.equal(byField(after,"placeOfService").state,"not_applicable");
 assert.equal(after.requiredFields,before.requiredFields+2);
});
test("Completeness - blank and nonpositive money remain missing; recommended review separate",()=>{
 for(const amount of [null,"",0,-1,"invalid"]){const s=buildClaimCompleteness(baseClaim({amount,totalBilledAmount:amount}));assert.equal(byField(s,"amount").state,"missing");assert.equal(byField(s,"totalBilledAmount").state,"missing");assert.equal(s.reviewFields,s.requiredReviewFields+s.recommendedReviewFields);}
});
