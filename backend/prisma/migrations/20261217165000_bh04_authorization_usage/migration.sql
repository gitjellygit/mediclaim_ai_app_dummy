ALTER TABLE "PriorAuthCase" ADD COLUMN "approvedQuantity" INTEGER, ADD COLUMN "quantityUnit" TEXT;
CREATE TABLE "AuthorizationUsage" (
"id" TEXT NOT NULL PRIMARY KEY, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
"organizationId" TEXT NOT NULL, "authorizationId" TEXT NOT NULL, "visitReference" TEXT NOT NULL,
"serviceDate" DATE NOT NULL, "quantity" INTEGER NOT NULL CHECK ("quantity">0), "recordedByUserId" TEXT NOT NULL,
CONSTRAINT "AuthorizationUsage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
CONSTRAINT "AuthorizationUsage_authorizationId_fkey" FOREIGN KEY ("authorizationId") REFERENCES "PriorAuthCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE UNIQUE INDEX "AuthorizationUsage_authorizationId_visitReference_key" ON "AuthorizationUsage"("authorizationId","visitReference");
CREATE INDEX "AuthorizationUsage_organizationId_authorizationId_idx" ON "AuthorizationUsage"("organizationId","authorizationId");
ALTER TABLE "PriorAuthCase" ADD CONSTRAINT "PriorAuthCase_quantity_check" CHECK (("approvedQuantity" IS NULL AND "quantityUnit" IS NULL) OR ("approvedQuantity" IS NOT NULL AND "approvedQuantity">0 AND "quantityUnit" IS NOT NULL AND "quantityUnit" IN ('SESSION','UNIT')));
