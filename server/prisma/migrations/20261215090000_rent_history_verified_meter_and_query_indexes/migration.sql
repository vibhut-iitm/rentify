ALTER TABLE "SubRoom"
ADD COLUMN "nameKey" TEXT;

UPDATE "SubRoom"
SET "floor" = btrim("floor")
WHERE "floor" IS DISTINCT FROM btrim("floor");

WITH normalized_rooms AS (
  SELECT
    "id",
    "listingId",
    "floor",
    lower(btrim(coalesce(nullif("name", ''), "roomName"))) AS normalized_name,
    row_number() OVER (
      PARTITION BY "listingId", "floor", lower(btrim(coalesce(nullif("name", ''), "roomName")))
      ORDER BY "createdAt", "id"
    ) AS duplicate_number
  FROM "SubRoom"
)
UPDATE "SubRoom" AS room
SET "nameKey" = normalized_rooms.normalized_name
FROM normalized_rooms
WHERE room."id" = normalized_rooms."id"
  AND normalized_rooms.duplicate_number = 1;

CREATE UNIQUE INDEX "SubRoom_listingId_floor_nameKey_key"
ON "SubRoom"("listingId", "floor", "nameKey");
CREATE INDEX "SubRoom_listingId_floor_idx"
ON "SubRoom"("listingId", "floor");
CREATE INDEX "RoomMember_userId_status_isPermanent_idx"
ON "RoomMember"("userId", "status", "isPermanent");
CREATE INDEX "RoomMember_subRoomId_status_isPermanent_idx"
ON "RoomMember"("subRoomId", "status", "isPermanent");

ALTER TABLE "DummyMeterReading"
ADD COLUMN "isVerified" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "flatRentAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;
UPDATE "DummyMeterReading" AS reading
SET "isVerified" = EXISTS (
  SELECT 1 FROM "PaymentLedgerBill" AS bill
  WHERE bill."subRoomId" = reading."subRoomId"
    AND bill."billingMonth" = reading."billingMonth"
    AND bill."status" = 'PAID'
) AND NOT EXISTS (
  SELECT 1 FROM "PaymentLedgerBill" AS bill
  WHERE bill."subRoomId" = reading."subRoomId"
    AND bill."billingMonth" = reading."billingMonth"
    AND bill."status" <> 'PAID'
)
WHERE reading."sourceType" = 'MANUAL';
UPDATE "DummyMeterReading" AS reading
SET "flatRentAmount" = COALESCE((
  SELECT SUM(bill."baseAmount") FROM "PaymentLedgerBill" AS bill
  WHERE bill."subRoomId" = reading."subRoomId"
    AND bill."billingMonth" = reading."billingMonth"
    AND bill."billType" = 'RENT'
), 0)
WHERE reading."sourceType" = 'MANUAL';
CREATE INDEX "DummyMeterReading_subRoomId_isVerified_recordedAt_idx"
ON "DummyMeterReading"("subRoomId", "isVerified", "recordedAt");

CREATE TABLE "RentRevision" (
  "id" TEXT NOT NULL,
  "subRoomId" TEXT NOT NULL,
  "previousRent" DECIMAL(10,2) NOT NULL,
  "newRent" DECIMAL(10,2) NOT NULL,
  "effectiveDate" DATE NOT NULL,
  "reason" TEXT,
  "changedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RentRevision_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "RentRevision" ENABLE ROW LEVEL SECURITY;
CREATE INDEX "RentRevision_subRoomId_effectiveDate_idx"
ON "RentRevision"("subRoomId", "effectiveDate");
ALTER TABLE "RentRevision"
ADD CONSTRAINT "RentRevision_subRoomId_fkey"
FOREIGN KEY ("subRoomId") REFERENCES "SubRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RentRevision"
ADD CONSTRAINT "RentRevision_changedById_fkey"
FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "PaymentLedgerBill_subRoomId_billingMonth_status_idx"
ON "PaymentLedgerBill"("subRoomId", "billingMonth", "status");
