import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { summarizeDocumentationRequests } from "../src/services/clinicalDocumentation.js";

const url = new URL(process.env.DATABASE_URL || "invalid:");
if (process.env.NODE_ENV === "production" ||
    process.env.BH01_SYNTHETIC_SEED !== "true" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/claim_ai") {
  throw new Error("BH01 seed requires explicit opt-in, non-production, and the local claim_ai database.");
}

const prisma = new PrismaClient();
const scenarios = [
  ["PROGRESS_NOTE", "RESPONDED", -2, 0, "Synthetic progress note requested and response recorded"],
  ["MISSING_DOCUMENTATION", "RESPONDED", -3, 1, "Synthetic treatment plan response recorded"],
  ["MEDICAL_NECESSITY", "RESPONDED", 2, 0, "Synthetic medical necessity response recorded"],
  ["SIGNATURE_ATTESTATION", "RESPONDED", -1, 1, "Synthetic signature evidence response; signature not verified"],
  ["SIGNATURE_ATTESTATION", "OPEN", -2, 0, "Synthetic progress note signature evidence needed"],
  ["SIGNATURE_ATTESTATION", "OPEN", 2, 1, "Synthetic treatment plan signature evidence needed"],
  ["SIGNATURE_ATTESTATION", "OPEN", null, null, "Synthetic unsigned-note evidence request"],
  ["PROGRESS_NOTE", "OPEN", -4, 0, "Synthetic progress note missing"],
  ["MISSING_DOCUMENTATION", "OPEN", 3, null, "Synthetic treatment plan missing"],
  ["MEDICAL_NECESSITY", "UNABLE_TO_COMPLETE", -1, 1, "Synthetic medical necessity evidence unresolved"],
  ["PROCEDURE_JUSTIFICATION", "OPEN", 5, 0, "Synthetic session duration clarification needed"],
  ["PRIOR_AUTH_EVIDENCE", "OPEN", 1, 1, "Synthetic authorization evidence needed"]
];
const day = (now, delta) => delta == null ? null : new Date(now.getTime() + delta * 86400000);
const key = (org, suffix) => "bh01-demo-" + crypto.createHash("sha256").update(org + ":" + suffix).digest("hex").slice(0,24);

async function main() {
  const now = new Date();
  const result = await prisma.$transaction(async tx => {
    const org = await tx.organization.findUnique({ where: { slug: "demo-hospital" } });
    if (!org) throw new Error("Local demo-hospital organization not found. Run the standard local account seed first.");
    const admin = await tx.user.findFirst({ where: { organizationId: org.id, role: "ADMIN", status: "ACTIVE" }, orderBy: { id: "asc" } });
    if (!admin) throw new Error("Active demo administrator required.");
    const staff = [];
    for (const [i, role] of ["PROVIDER", "CLINICAL_REVIEWER"].entries()) {
      const id = key(org.id, "staff-" + i);
      const email = id + "@example.invalid";
      const existing = await tx.user.findUnique({ where: { id } });
      if (existing && (existing.organizationId !== org.id || existing.email !== email || existing.role !== role || existing.status !== "ACTIVE")) throw new Error("Synthetic staff identity conflict.");
      staff.push(existing || await tx.user.create({ data: { id, organizationId: org.id, email, role, displayName: i === 0 ? "Demo Therapist" : "Demo Clinical Reviewer", passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString("hex"),12) } }));
    }
    let created = 0;
    const rows = [];
    for (const [i, scenario] of scenarios.entries()) {
      const [requestType,status,offset,staffIndex,requestText] = scenario;
      const id = key(org.id, "claim-" + i);
      const requestId = key(org.id, "request-" + i);
      const mrn = "BH01-SYNTHETIC-" + String(i+1).padStart(3,"0");
      const existing = await tx.claim.findUnique({ where: { id } });
      if (existing && (existing.organizationId !== org.id || existing.medicalRecordNumber !== mrn || existing.deletedAt || existing.fieldProvenance?.bh01Synthetic !== true)) throw new Error("Synthetic claim identity conflict.");
      if (!existing) await tx.claim.create({ data: {
        id, organizationId: org.id, createdById: admin.id, patientName: "Synthetic BH Patient " + (i+1),
        payerName: "Synthetic BH Payer", medicalRecordNumber: mrn, status: "DRAFT",
        payerConnectionMode: "LOCAL", dateOfService: day(now,-7-i), procedureText: "Synthetic behavioral health visit",
        fieldProvenance: { bh01Synthetic: true }
      } });
      const existingRequest = await tx.clinicalRequest.findUnique({ where: { id: requestId } });
      if (existingRequest && (existingRequest.organizationId !== org.id || existingRequest.claimId !== id)) throw new Error("Synthetic request identity conflict.");
      if (existingRequest) { rows.push(existingRequest); continue; }
      rows.push(await tx.clinicalRequest.create({ data: {
        id: requestId, organizationId: org.id, claimId: id, requestedByUserId: admin.id,
        assignedToUserId: staffIndex == null ? null : staff[staffIndex].id,
        requestType, requestText, status, dueAt: day(now,offset),
        responseText: status === "OPEN" ? null : status === "RESPONDED" ? "Synthetic response recorded; not verified clinical evidence." : "Synthetic evidence unavailable.",
        resolvedAt: status === "OPEN" ? null : day(now,-1)
      } }));
      created++;
    }
    return { created, counts: summarizeDocumentationRequests(rows,now).counts };
  });
  console.log("BH01 synthetic fixture results (existing fixtures preserved):", result);
}

try { await main(); } finally { await prisma.$disconnect(); }
