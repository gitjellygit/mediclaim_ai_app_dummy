import {expect,request,test} from "@playwright/test";
test("BH07 integrated clinical assignment, handoff and manager reporting",async({page})=>{
 const api=await request.newContext({baseURL:"http://127.0.0.1:4101"});
 try{
 const email=process.env.E2E_EMAIL||"admin@hospital.com",password=process.env.E2E_PASSWORD||"admin123";
 const login=await api.post("/api/auth/login",{data:{email,password}});expect(login.ok()).toBeTruthy();
 const headers={Authorization:"Bearer "+(await login.json()).accessToken};
 const claimResponse=await api.post("/api/claims",{headers,data:{patientName:"BH07 Synthetic",payerName:"BH07 Synthetic Payer",amount:150}});
 expect(claimResponse.ok()).toBeTruthy();const claim=await claimResponse.json();
 const created=await api.post("/api/operations/clinical-requests",{headers,data:{claimId:claim.id,requestType:"SIGNATURE_ATTESTATION",requestText:"Synthetic signature evidence needed"}});
 expect(created.status()).toBe(201);const item=await created.json();
 const doc=await api.get("/api/operations/clinical-documentation",{headers});expect(doc.ok()).toBeTruthy();
 expect((await doc.json()).items.find(r=>r.id===item.id)?.signaturePending).toBe(true);
 const handoff=await api.get("/api/operations/billing-handoff",{headers});expect(handoff.ok()).toBeTruthy();
 const review=(await handoff.json()).items.find(r=>r.claimId===claim.id);
 expect(review.status).toBe("REVIEW_REQUIRED");expect(review.blockers.some(b=>b.code==="ENCOUNTER_EVIDENCE_UNVERIFIED")).toBe(true);
 for(const path of ["authorization-utilization","provider-request-performance","behavioral-management"]){const r=await api.get("/api/operations/"+path,{headers});expect(r.ok()).toBeTruthy();expect(await r.json()).toBeTruthy();}
 await page.goto("/login");await page.getByLabel("Email").fill(email);await page.getByLabel("Password").fill(password);await page.getByRole("button",{name:"Sign In"}).click();await expect(page).toHaveURL(/\/claims/);
 await page.goto("/clinical-documentation");await expect(page.getByTestId("clinical-documentation-page")).toBeVisible();
 await page.getByRole("button",{name:"Assess billing handoff"}).click();await expect(page.getByText(claim.id,{exact:true}).first()).toBeVisible();
 await page.getByRole("button",{name:"Load utilization and performance"}).click();await expect(page.getByText("Clinical request performance",{exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Load management analytics"}).click();await expect(page.getByText("Payer and service-code claim cohorts",{exact:true})).toBeVisible();
 }finally{await api.dispose();}
});
