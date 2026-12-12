-- Link an early (lump-sum) debt repayment in the ledger to its debt, so it
-- counts as principal repaid instead of discretionary spending.
-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN "prepaidDebtId" UUID;
