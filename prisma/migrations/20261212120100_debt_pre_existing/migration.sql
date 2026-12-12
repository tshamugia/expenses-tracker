-- A loan the user already had when registering it is not new debt in the
-- month it was added. Existing rows default to false (read as before).
-- AlterTable
ALTER TABLE "Debt" ADD COLUMN "preExisting" BOOLEAN NOT NULL DEFAULT false;
