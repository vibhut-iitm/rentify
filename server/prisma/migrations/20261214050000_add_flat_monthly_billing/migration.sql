-- Add flat-level meter readings, split shares, monthly bill metadata, and escrow links.
ALTER TABLE "DummyMeterReading"
ADD COLUMN "subRoomId" TEXT;

ALTER TABLE "RoomMember"
ADD COLUMN "rentSharePct" DECIMAL(5,2),
ADD COLUMN "utilitySharePct" DECIMAL(5,2);

ALTER TABLE "PaymentLedgerBill"
ADD COLUMN "dueDate" TIMESTAMP(3);

ALTER TABLE "EscrowTransaction"
ALTER COLUMN "masterBillId" DROP NOT NULL,
ADD COLUMN "ledgerBillId" TEXT;

CREATE UNIQUE INDEX "PaymentLedgerBill_subRoomId_memberId_billType_billingMonth_key"
ON "PaymentLedgerBill"("subRoomId", "memberId", "billType", "billingMonth");

ALTER TABLE "DummyMeterReading"
ADD CONSTRAINT "DummyMeterReading_subRoomId_fkey"
FOREIGN KEY ("subRoomId") REFERENCES "SubRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EscrowTransaction"
ADD CONSTRAINT "EscrowTransaction_ledgerBillId_fkey"
FOREIGN KEY ("ledgerBillId") REFERENCES "PaymentLedgerBill"("id") ON DELETE SET NULL ON UPDATE CASCADE;
