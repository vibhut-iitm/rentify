ALTER TYPE "LedgerPaymentStatus" ADD VALUE 'AWAITING_VERIFICATION';

ALTER TABLE "PaymentLedgerBill"
ADD COLUMN "paymentSubmittedAt" TIMESTAMP(3),
ADD COLUMN "paymentVerifiedAt" TIMESTAMP(3);

CREATE TYPE "RentalBillingUnit" AS ENUM ('DAY', 'WEEK', 'MONTH');
CREATE TYPE "RentalRequestStatus" AS ENUM ('PENDING_OWNER_APPROVAL', 'APPROVED', 'REJECTED', 'COMPLETED');

CREATE TABLE "RentalItem" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "billingUnit" "RentalBillingUnit" NOT NULL,
    "terms" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RentalItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RentalItemPhoto" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RentalItemPhoto_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RentalRequest" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "renterId" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "billingUnits" INTEGER NOT NULL,
    "totalAmount" DECIMAL(10,2) NOT NULL,
    "status" "RentalRequestStatus" NOT NULL DEFAULT 'PENDING_OWNER_APPROVAL',
    "paymentReference" TEXT NOT NULL,
    "paymentSubmittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ownerDecisionAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RentalRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RentalRequest_paymentReference_key" ON "RentalRequest"("paymentReference");
CREATE INDEX "RentalItem_city_isActive_createdAt_idx" ON "RentalItem"("city", "isActive", "createdAt");
CREATE INDEX "RentalItem_ownerId_createdAt_idx" ON "RentalItem"("ownerId", "createdAt");
CREATE INDEX "RentalItemPhoto_itemId_idx" ON "RentalItemPhoto"("itemId");
CREATE INDEX "RentalRequest_itemId_status_startDate_endDate_idx" ON "RentalRequest"("itemId", "status", "startDate", "endDate");
CREATE INDEX "RentalRequest_renterId_createdAt_idx" ON "RentalRequest"("renterId", "createdAt");

ALTER TABLE "RentalItem"
ADD CONSTRAINT "RentalItem_ownerId_fkey"
FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RentalItemPhoto"
ADD CONSTRAINT "RentalItemPhoto_itemId_fkey"
FOREIGN KEY ("itemId") REFERENCES "RentalItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RentalRequest"
ADD CONSTRAINT "RentalRequest_itemId_fkey"
FOREIGN KEY ("itemId") REFERENCES "RentalItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RentalRequest"
ADD CONSTRAINT "RentalRequest_renterId_fkey"
FOREIGN KEY ("renterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
