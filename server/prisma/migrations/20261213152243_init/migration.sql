-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ListingCategory" AS ENUM ('FLAT_HOUSE', 'PG_HOSTEL', 'VEHICLE', 'CAMERA_GEAR', 'TURF_SPACE', 'OTHER_ASSET');

-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('LANDLORD', 'FLAT_ADMIN', 'TENANT');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BillStatus" AS ENUM ('UNPAID', 'PARTIAL', 'PAID', 'OVERDUE');

-- CreateEnum
CREATE TYPE "SplitPaymentStatus" AS ENUM ('PENDING', 'PAID_LOCKED', 'OVERDUE');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "kycDocType" TEXT,
    "kycDocNumber" TEXT,
    "kycDocImageUrl" TEXT,
    "kycStatus" "KycStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "reliabilityScore" INTEGER NOT NULL DEFAULT 100,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Listing" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "ListingCategory" NOT NULL,
    "city" TEXT NOT NULL,
    "pincode" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "inviteCode" TEXT NOT NULL,
    "totalMonthlyRent" DECIMAL(10,2) NOT NULL,
    "securityDeposit" DECIMAL(10,2) NOT NULL,
    "electricityRate" DECIMAL(6,2) NOT NULL DEFAULT 8.00,
    "dueDayOfMonth" INTEGER NOT NULL DEFAULT 6,
    "dailyLateFeeAmount" DECIMAL(8,2) NOT NULL DEFAULT 10.00,
    "isPublicListed" BOOLEAN NOT NULL DEFAULT true,
    "isSplitConfigured" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubRoom" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "utilitySharePct" DECIMAL(5,2) NOT NULL DEFAULT 33.33,

    CONSTRAINT "SubRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "subRoomId" TEXT,
    "role" "MemberRole" NOT NULL DEFAULT 'TENANT',
    "status" "MembershipStatus" NOT NULL DEFAULT 'PENDING',
    "rentSharePct" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "utilitySharePct" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DummyMeterReading" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "previousReading" DECIMAL(10,2) NOT NULL,
    "currentReading" DECIMAL(10,2) NOT NULL,
    "unitsConsumed" DECIMAL(10,2) NOT NULL,
    "ratePerUnit" DECIMAL(6,2) NOT NULL,
    "calculatedCost" DECIMAL(10,2) NOT NULL,
    "billingMonth" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'DUMMY_SEED',
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DummyMeterReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonthlyMasterBill" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "billingMonth" TEXT NOT NULL,
    "fixedRentAmount" DECIMAL(10,2) NOT NULL,
    "electricityUnits" DECIMAL(10,2) NOT NULL,
    "electricityAmount" DECIMAL(10,2) NOT NULL,
    "expectedTotalAmount" DECIMAL(10,2) NOT NULL,
    "escrowCollected" DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "status" "BillStatus" NOT NULL DEFAULT 'UNPAID',
    "disbursedToLandlord" BOOLEAN NOT NULL DEFAULT false,
    "disbursedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonthlyMasterBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SplitBill" (
    "id" TEXT NOT NULL,
    "masterBillId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rentShareAmount" DECIMAL(10,2) NOT NULL,
    "utilityShareAmount" DECIMAL(10,2) NOT NULL,
    "lateFeeAccrued" DECIMAL(8,2) NOT NULL DEFAULT 0.00,
    "totalPayable" DECIMAL(10,2) NOT NULL,
    "status" "SplitPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "paymentRef" TEXT,

    CONSTRAINT "SplitBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EscrowTransaction" (
    "id" TEXT NOT NULL,
    "masterBillId" TEXT NOT NULL,
    "userId" TEXT,
    "type" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "referenceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EscrowTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "Listing_inviteCode_key" ON "Listing"("inviteCode");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_userId_listingId_key" ON "Membership"("userId", "listingId");

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyMasterBill_listingId_billingMonth_key" ON "MonthlyMasterBill"("listingId", "billingMonth");

-- CreateIndex
CREATE UNIQUE INDEX "SplitBill_masterBillId_tenantId_key" ON "SplitBill"("masterBillId", "tenantId");

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubRoom" ADD CONSTRAINT "SubRoom_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_subRoomId_fkey" FOREIGN KEY ("subRoomId") REFERENCES "SubRoom"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DummyMeterReading" ADD CONSTRAINT "DummyMeterReading_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyMasterBill" ADD CONSTRAINT "MonthlyMasterBill_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SplitBill" ADD CONSTRAINT "SplitBill_masterBillId_fkey" FOREIGN KEY ("masterBillId") REFERENCES "MonthlyMasterBill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SplitBill" ADD CONSTRAINT "SplitBill_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscrowTransaction" ADD CONSTRAINT "EscrowTransaction_masterBillId_fkey" FOREIGN KEY ("masterBillId") REFERENCES "MonthlyMasterBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscrowTransaction" ADD CONSTRAINT "EscrowTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
