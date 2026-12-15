import test from "node:test";
import assert from "node:assert/strict";
import { evaluateConfiguredRules } from "../src/services/configurableRuleEngine.js";
import { operatorsForField } from "../src/services/ruleCatalog.js";

const rule = {
  code:"BH_PROGRESS_NOTE", category:"DOCUMENTATION", severity:"BLOCK", scope:"PAYER",
  payerEdiId:"DEMO-PAYER", enabled:true, version:"1", revision:1,
  definition:{field:"verifiedProgressNoteCount",operator:"GREATER_OR_EQUAL",value:1,
    appliesWhen:{field:"verifiedServiceCodes",operator:"CONTAINS",value:"90834"}}
};
const claim = {payerEdiId:"DEMO-PAYER",serviceLines:[{cptHcpcsCode:"90834",verified:true}],documents:[]};
const issues = (patch={},rules=[rule])=>evaluateConfiguredRules({...claim,...patch},rules);
test("BH02 configurable payer/service rule identifies absent reviewed progress note",()=>{
 assert.equal(issues().length,1);
 assert.equal(issues()[0].fixTarget,"documents");
 assert.equal(issues({payerEdiId:"OTHER"}).length,0);
 assert.equal(issues({serviceLines:[{cptHcpcsCode:"908340",verified:true}]}).length,0);
 assert.equal(issues({serviceLines:[{cptHcpcsCode:"90834",verified:false}]}).length,0);
 assert.deepEqual(operatorsForField("verifiedServiceCodes"),["CONTAINS"]);
});
test("BH02 pending, unverified, or appeal-only documents cannot satisfy rule",()=>{
 for (const doc of [
  {type:"PROGRESS_NOTE",verified:true,status:"PENDING"},
  {type:"PROGRESS_NOTE",verified:false,status:"PROCESSED"},
  {type:"PROGRESS_NOTE",verified:true,status:"PROCESSED",appealCaseId:"appeal"},
  {type:"OTHER",verified:true,status:"PROCESSED"}
 ]) assert.equal(issues({documents:[doc]}).length,1);
 assert.equal(issues({documents:[{type:"PROGRESS_NOTE",verified:true,status:"PROCESSED"}]}).length,0);
 assert.equal(issues({documents:undefined}).length,1);
});
test("BH02 administrator can configure reviewed authorization evidence independently",()=>{
 const auth={...rule,definition:{...rule.definition,field:"verifiedAuthorizationDocumentCount"}};
 assert.equal(issues({documents:[{type:"PROGRESS_NOTE",verified:true,status:"PROCESSED"}]},[auth]).length,1);
 assert.equal(issues({documents:[{type:"PRIOR_AUTHORIZATION",verified:true,status:"PROCESSED"}]},[auth]).length,0);
});
