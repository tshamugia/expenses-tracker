-- CreateTable
CREATE TABLE "IncomeAccrualSkip" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "externalId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IncomeAccrualSkip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IncomeAccrualSkip_userId_externalId_key" ON "IncomeAccrualSkip"("userId", "externalId");

-- AddForeignKey
ALTER TABLE "IncomeAccrualSkip" ADD CONSTRAINT "IncomeAccrualSkip_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
