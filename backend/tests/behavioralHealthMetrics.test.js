import test from "node:test";
import assert from "node:assert/strict";
import {utilization,validateUsage,requestPerformance} from "../src/services/behavioralHealthMetrics.js";
const now=new Date("2026-12-17T12:00:00Z");
const auth={status:"APPROVED",authorizationNo:"SYNTH",effectiveFrom:"2026-12-01",effectiveTo:"2026-12-31",approvedQuantity:10,usage:[{quantity:8}]};
test("quantity balances and date restrictions",()=>{assert.deepEqual(utilization(auth,now),{consumed:8,remaining:2,status:"LOW_BALANCE"});assert.equal(validateUsage(auth,{quantity:2,serviceDate:"2026-12-17"},now),null);assert.ok(validateUsage(auth,{quantity:3,serviceDate:"2026-12-17"},now));assert.ok(validateUsage(auth,{quantity:1,serviceDate:"2026-12-18"},now));assert.equal(utilization({...auth,approvedQuantity:null},now).remaining,null);});
test("request turnaround uses responded records only",()=>{const [r]=requestPerformance([{id:"u",displayName:"Synthetic"}],[{assignedToUserId:"u",status:"RESPONDED",createdAt:"2026-12-16T10:00Z",resolvedAt:"2026-12-16T12:00Z"},{assignedToUserId:"u",status:"OPEN",dueAt:"2026-12-16"}],now);assert.equal(r.meanRequestHours,2);assert.equal(r.pending,1);assert.equal(r.overdue,1);});
