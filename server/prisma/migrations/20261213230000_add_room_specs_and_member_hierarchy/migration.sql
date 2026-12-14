-- CreateEnum
CREATE TYPE "RoomMemberStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "LedgerPaymentStatus" AS ENUM ('PAID', 'PENDING', 'OVERDUE');

-- CreateEnum
CREATE TYPE "BillType" AS ENUM ('RENT', 'ELECTRICITY', 'WATER', 'MAINTENANCE');

-- AlterTable
ALTER TABLE "EscrowTransaction" ADD COLUMN     "memberId" TEXT,
ADD COLUMN     "subRoomId" TEXT;

-- AlterTable
ALTER TABLE "Listing" ADD COLUMN     "totalFloors" INTEGER;

-- AlterTable
ALTER TABLE "SubRoom" ADD COLUMN     "amenities" JSONB,
ADD COLUMN     "areaSqFt" INTEGER,
ADD COLUMN     "bhkSize" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "floor" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "furnishing" TEXT,
ADD COLUMN     "meterNumber" TEXT,
ADD COLUMN     "monthlyRent" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "name" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "roomCode" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "securityDeposit" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "RoomMember" (
    "id" TEXT NOT NULL,
    "subRoomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "RoomMemberStatus" NOT NULL DEFAULT 'PENDING',
    "isPermanent" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoomMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentLedgerBill" (
    "id" TEXT NOT NULL,
    "subRoomId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "status" "LedgerPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "amount" DECIMAL(10,2) NOT NULL,
    "billType" "BillType" NOT NULL,
    "billingMonth" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "receiptRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentLedgerBill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RoomMember_subRoomId_userId_key" ON "RoomMember"("subRoomId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "SubRoom_roomCode_key" ON "SubRoom"("roomCode");

-- AddForeignKey
ALTER TABLE "RoomMember" ADD CONSTRAINT "RoomMember_subRoomId_fkey" FOREIGN KEY ("subRoomId") REFERENCES "SubRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomMember" ADD CONSTRAINT "RoomMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscrowTransaction" ADD CONSTRAINT "EscrowTransaction_subRoomId_fkey" FOREIGN KEY ("subRoomId") REFERENCES "SubRoom"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentLedgerBill" ADD CONSTRAINT "PaymentLedgerBill_subRoomId_fkey" FOREIGN KEY ("subRoomId") REFERENCES "SubRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentLedgerBill" ADD CONSTRAINT "PaymentLedgerBill_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "RoomMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
