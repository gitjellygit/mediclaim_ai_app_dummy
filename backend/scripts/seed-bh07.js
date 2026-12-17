import "dotenv/config";
import {PrismaClient} from "@prisma/client";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
const url=new URL(process.env.DATABASE_URL||"invalid:");
if(process.env.NODE_ENV==="production"||process.env.BH07_SYNTHETIC_SEED!=="true"||!["localhost","127.0.0.1","[::1]"].includes(url.hostname)||url.pathname!=="/claim_ai")throw new Error("Explicit opt-in and local non-production claim_ai database required.");
const prisma=new PrismaClient();
const key=(org,s)=>"bh07-"+crypto.createHash("sha256").update(org+":"+s).digest("hex").slice(0,24);
const day=(offset)=>new Date(new Date().toISOString().slice(0,10)+"T00:00:00Z").getTime()+offset*86400000;
try{
 const result=await prisma.$transaction(async tx=>{
 const org=await tx.organization.findUnique({where:{slug:"demo-hospital"}});
 if(!org)throw new Error("Demo organization required.");
 const admin=await tx.user.findFirst({where:{organizationId:org.id,role:"ADMIN",status:"ACTIVE"}});
 if(!admin)throw new Error("Active demo administrator required.");
 const id=s=>key(org.id,s);
 const team=await tx.team.findUnique({where:{id:id("team")}});
 if(team&&(team.organizationId!==org.id||team.name!=="BH07 Synthetic Clinical"))throw new Error("Synthetic team identity conflict.");
 if(!team)await tx.team.create({data:{id:id("team"),organizationId:org.id,name:"BH07 Synthetic Clinical"}});
 const people=[];
 for(const [suffix,role,name] of [["provider","PROVIDER","BH07 Synthetic Therapist"],["reviewer","CLINICAL_REVIEWER","BH07 Synthetic Reviewer"],["billing","CLAIMS_SPECIALIST","BH07 Synthetic Billing"]]){
 const uid=id(suffix),email=uid+"@example.invalid";
 const current=await tx.user.findUnique({where:{id:uid}});
 if(current&&(current.organizationId!==org.id||current.email!==email||current.role!==role||current.status!=="ACTIVE"||current.teamId!==id("team")))throw new Error("Synthetic user identity conflict.");
 people.push(current||await tx.user.create({data:{id:uid,organizationId:org.id,email,role,displayName:name,teamId:id("team"),passwordHash:await bcrypt.hash(crypto.randomBytes(32).toString("hex"),12)}}));
 }
 if(!team)await tx.team.update({where:{id:id("team")},data:{leadUserId:people[1].id}});
 let created=0;
 for(let i=0;i<8;i++){
 const cid=id("claim"+i);
 const existing=await tx.claim.findUnique({where:{id:cid}});
 if(existing){if(existing.organizationId!==org.id||existing.deletedAt||existing.fieldProvenance?.bh07Synthetic!==true)throw new Error("Synthetic claim identity conflict.");continue;}
 const submitted=i>=4;
 await tx.claim.create({data:{id:cid,organizationId:org.id,createdById:admin.id,assignedToUserId:people[2].id,patientName:"BH07 Synthetic Patient "+i,payerName:"BH07 Synthetic Payer "+(i%2+1),medicalRecordNumber:"BH07-SYNTH-"+i,amount:150,status:submitted?(i===7?"DENIED":"SUBMITTED"):"DRAFT",dateOfService:new Date(day(-7)),claimSubmissionDate:submitted?new Date(day(-5)):null,paidAmount:i===6?100:null,eligibilityStatus:i===0?"NOT_CHECKED":"VERIFIED",eligibilityCheckedAt:i===0?null:new Date(day(-8)),priorAuthRequired:i<4,priorAuthStatus:i<4?"APPROVED":"NOT_REQUIRED",authorizationNo:i<4?"BH07-AUTH-"+i:null,fieldProvenance:{bh07Synthetic:true}}});
 await tx.serviceLine.create({data:{claimId:cid,cptHcpcsCode:i%2?"90834":"97802",verified:true,units:1,charge:150}});
 await tx.clinicalRequest.create({data:{id:id("request"+i),organizationId:org.id,claimId:cid,requestedByUserId:admin.id,assignedToUserId:i===0?null:people[i%2].id,assignedTeamId:i===0?null:id("team"),requestType:i%2?"PROGRESS_NOTE":"SIGNATURE_ATTESTATION",requestText:"Synthetic evidence request",status:i>=4?"RESPONDED":"OPEN",createdAt:new Date(day(-6)),dueAt:new Date(day(i%2?2:-2)),resolvedAt:i>=4?new Date(day(-4)):null,responseText:i>=4?"Synthetic response; not verified evidence":null}});
 if(i<4){
 const aid=id("auth"+i);
 await tx.priorAuthCase.create({data:{id:aid,organizationId:org.id,claimId:cid,status:"APPROVED",authorizationNo:"BH07-AUTH-"+i,effectiveFrom:new Date(day(-30)),effectiveTo:new Date(day(i===3?-1:30)),approvedQuantity:10,quantityUnit:"SESSION"}});
 for(let v=0;v<[4,8,10,3][i];v++)await tx.authorizationUsage.create({data:{id:id("usage"+i+"-"+v),organizationId:org.id,authorizationId:aid,visitReference:"SYNTH-VISIT-"+v,serviceDate:new Date(day(-7)),quantity:1,recordedByUserId:admin.id}});
 }
 created++;
 }
 return {created,existingPreserved:true};
 },{timeout:30000});
 console.log("BH07 local synthetic fixtures:",result);
}finally{await prisma.$disconnect();}
