import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const ui=fs.readFileSync(new URL("../../frontend/src/modules/operations/Operations.jsx",import.meta.url),"utf8");
const route=fs.readFileSync(new URL("../src/routes/operations.js",import.meta.url),"utf8");
test("Operations edits are explicit save actions, not dropdown mutations",()=>{
 assert.match(ui,/onClick=\{saveUserEdit\}/);
 assert.match(ui,/onClick=\{saveLeadEdit\}/);
 assert.doesNotMatch(ui,/onChange=\{[^\n]*OperationsApi\.(updateUser|setTeamLead)/);
 assert.match(ui,/Current team lead/);
 assert.match(ui,/Save changes/);
 assert.match(ui,/Save lead/);
});
test("Team lead failures expose safe actionable codes",()=>{
 for(const code of ["LEAD_NOT_ACTIVE","LEAD_WRONG_TEAM","LEAD_ROLE_NOT_ELIGIBLE","TEAM_LEAD_SCHEMA_NOT_READY","TEAM_LEAD_REASSIGN_REQUIRED"]) assert.ok(route.includes(code));
});
