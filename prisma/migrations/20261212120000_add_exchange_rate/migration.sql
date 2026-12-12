-- CreateTable
CREATE TABLE "ExchangeRate" (
    "code" TEXT NOT NULL,
    "rate" DECIMAL(14,6) NOT NULL,
    "rateDate" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExchangeRate_pkey" PRIMARY KEY ("code")
);
