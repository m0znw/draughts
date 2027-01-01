ALTER TABLE "User" ADD COLUMN "passwordHash" TEXT;

ALTER TABLE "Session" ADD COLUMN "tokenHash" TEXT;

CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
