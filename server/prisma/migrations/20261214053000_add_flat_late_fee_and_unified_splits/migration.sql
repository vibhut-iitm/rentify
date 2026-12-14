ALTER TABLE "SubRoom"
ADD COLUMN "dailyLateFee" DECIMAL(8,2) NOT NULL DEFAULT 0,
ADD COLUMN "gracePeriodDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "isPublishedToMarketplace" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "RoomMember"
RENAME COLUMN "rentSharePct" TO "rentSharePercent";

ALTER TABLE "RoomMember"
RENAME COLUMN "utilitySharePct" TO "utilitySharePercent";

ALTER TABLE "RoomMember"
ADD COLUMN "role" "MemberRole" NOT NULL DEFAULT 'TENANT';

ALTER TABLE "SplitBill"
ADD COLUMN "lastLateFeeAppliedAt" TIMESTAMP(3);

ALTER TABLE "PaymentLedgerBill"
ADD COLUMN "baseAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "lateFeeAccrued" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "totalAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "lastLateFeeAppliedAt" TIMESTAMP(3);

UPDATE "PaymentLedgerBill"
SET "baseAmount" = "amount",
    "totalAmount" = "amount"
WHERE "baseAmount" = 0 AND "totalAmount" = 0;

UPDATE "PaymentLedgerBill"
SET "dueDate" = CASE
  WHEN "billingMonth" ~ '^\d{4}-(0[1-9]|1[0-2])$'
    THEN to_date("billingMonth" || '-06', 'YYYY-MM-DD')::timestamp
  ELSE CURRENT_TIMESTAMP
END
WHERE "dueDate" IS NULL;

ALTER TABLE "PaymentLedgerBill"
ALTER COLUMN "dueDate" SET DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "dueDate" SET NOT NULL;

CREATE INDEX "PaymentLedgerBill_status_dueDate_idx"
ON "PaymentLedgerBill"("status", "dueDate");
