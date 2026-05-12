-- Create reports table for publication denuncias
CREATE TABLE "reports" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "publicationId" TEXT NOT NULL,
  "publicationTitle" TEXT,
  "reason" TEXT NOT NULL,
  "details" TEXT,
  "fullName" TEXT NOT NULL,
  "contact" TEXT NOT NULL,
  "email" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "reports_publicationId_idx" ON "reports"("publicationId");
CREATE INDEX "reports_createdAt_idx" ON "reports"("createdAt");
