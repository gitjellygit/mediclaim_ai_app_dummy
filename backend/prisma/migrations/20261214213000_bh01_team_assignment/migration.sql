ALTER TABLE "Team" ADD COLUMN "leadUserId" TEXT;
ALTER TABLE "ClinicalRequest" ADD COLUMN "assignedTeamId" TEXT;
ALTER TABLE "Team" ADD CONSTRAINT "Team_leadUserId_fkey" FOREIGN KEY ("leadUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClinicalRequest" ADD CONSTRAINT "ClinicalRequest_assignedTeamId_fkey" FOREIGN KEY ("assignedTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
