import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const month = new Date().toISOString().slice(0, 7);

async function main() {
  await prisma.paymentLedgerBill.deleteMany();
  await prisma.escrowTransaction.deleteMany();
  await prisma.splitBill.deleteMany();
  await prisma.monthlyMasterBill.deleteMany();
  await prisma.dummyMeterReading.deleteMany();
  await prisma.roomMember.deleteMany();
  await prisma.membership.deleteMany();
  await prisma.subRoom.deleteMany();
  await prisma.listing.deleteMany();
  await prisma.user.deleteMany();

  const passwordHash = await bcrypt.hash("Password@123", 12);
  const landlord = await prisma.user.create({
    data: {
      accountType: "LANDLORD",
      fullName: "Bhupendra Singh",
      username: "landlord",
      email: "landlord@rentify.test",
      phone: "9000000001",
      passwordHash,
      kycStatus: "VERIFIED"
    }
  });

  const listing = await prisma.listing.create({
    data: {
      ownerId: landlord.id,
      title: "GreenView Apartments",
      description: "Verified apartment building with individually managed flats.",
      category: "FLAT_HOUSE",
      city: "Prayagraj",
      pincode: "211003",
      address: "GreenView Apartments, Prayagraj, Uttar Pradesh",
      inviteCode: "GREEN302",
      totalFloors: 3,
      totalMonthlyRent: 12000,
      securityDeposit: 24000,
      electricityRate: 8,
      dueDayOfMonth: 6,
      dailyLateFeeAmount: 10,
      isPublicListed: true,
      isSplitConfigured: true
    }
  });

  const rooms = await Promise.all([
    prisma.subRoom.create({
      data: {
        listingId: listing.id,
        roomName: "Flat 1",
        name: "Flat 1",
        roomCode: "RNT-4821",
        floor: "1st Floor",
        bhkSize: "2 BHK",
        areaSqFt: 920,
        furnishing: "Semi-Furnished",
        monthlyRent: 12000,
        securityDeposit: 24000,
        meterNumber: "GV-METER-101",
        amenities: ["Wi-Fi", "Power Backup", "Parking", "RO Water"],
        notes: "Quiet family flat near the north stairway.",
        capacity: 10,
        utilitySharePct: 33.33,
        dailyLateFee: 100,
        gracePeriodDays: 2,
        isPublishedToMarketplace: true
      }
    }),
    prisma.subRoom.create({
      data: {
        listingId: listing.id,
        roomName: "Flat 2",
        name: "Flat 2",
        roomCode: "RNT-4822",
        floor: "2nd Floor",
        bhkSize: "3 BHK",
        areaSqFt: 1180,
        furnishing: "Fully Furnished",
        monthlyRent: 15000,
        securityDeposit: 30000,
        meterNumber: "GV-METER-202",
        amenities: ["Wi-Fi", "Power Backup", "Parking", "AC"],
        notes: "Fully furnished with dedicated covered parking.",
        capacity: 10,
        utilitySharePct: 33.33,
        dailyLateFee: 100,
        gracePeriodDays: 2,
        isPublishedToMarketplace: true
      }
    }),
    prisma.subRoom.create({
      data: {
        listingId: listing.id,
        roomName: "Flat 3",
        name: "Flat 3",
        roomCode: "RNT-4823",
        floor: "3rd Floor",
        bhkSize: "1 BHK",
        areaSqFt: 610,
        furnishing: "Unfurnished",
        monthlyRent: 9000,
        securityDeposit: 18000,
        meterNumber: "GV-METER-303",
        amenities: ["Power Backup", "RO Water"],
        notes: "Independent compact flat.",
        capacity: 10,
        utilitySharePct: 33.34,
        dailyLateFee: 100,
        gracePeriodDays: 2,
        isPublishedToMarketplace: true
      }
    })
  ]);

  const tenantData = [
    ["Gopansh", "gopansh@rentify.test", "9000000002", rooms[0].id, "FLAT_ADMIN"],
    ["Rohan", "rohan@rentify.test", "9000000003", rooms[0].id, "TENANT"],
    ["Aman", "aman@rentify.test", "9000000004", rooms[1].id, "TENANT"],
    ["Karan", "karan@rentify.test", "9000000005", rooms[1].id, "TENANT"],
    ["Vikram", "vikram@rentify.test", "9000000006", rooms[2].id, "TENANT"],
    ["Neha", "neha@rentify.test", "9000000007", rooms[1].id, "TENANT"]
  ];

  const users = {};
  const memberSplits = {
    [rooms[0].id]: { Gopansh: 50, Rohan: 50 },
    [rooms[1].id]: { Aman: 50, Karan: 50 },
    [rooms[2].id]: { Vikram: 100 }
  };
  for (const [name, email, phone, subRoomId, role] of tenantData) {
    const user = await prisma.user.create({
      data: { fullName: name, username: email.split("@")[0], email, phone, passwordHash, kycStatus: "VERIFIED" }
    });
    users[name] = user;
    const approved = name !== "Neha";
    await prisma.membership.create({
      data: {
        userId: user.id,
        listingId: listing.id,
        subRoomId,
        role,
        status: approved ? "APPROVED" : "PENDING"
      }
    });
    await prisma.roomMember.create({
      data: {
        subRoomId,
        userId: user.id,
        status: approved ? "APPROVED" : "PENDING",
        isPermanent: approved,
        role,
        rentSharePercent: approved ? memberSplits[subRoomId][name] : null,
        utilitySharePercent: approved ? memberSplits[subRoomId][name] : null,
        joinedAt: approved ? new Date() : null
      }
    });
  }

  const approvedRoomMembers = await prisma.roomMember.findMany({
    where: { status: "APPROVED" },
    include: { subRoom: true }
  });
  const currentDueDate = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0));

  for (const member of approvedRoomMembers) {
    const flatMemberCount = approvedRoomMembers.filter((item) => item.subRoomId === member.subRoomId).length;
    const rentShare = Number(member.subRoom.monthlyRent) / flatMemberCount;
    await prisma.paymentLedgerBill.create({
      data: {
        subRoomId: member.subRoomId,
        memberId: member.id,
        status: "PAID",
        amount: rentShare,
        baseAmount: rentShare,
        totalAmount: rentShare,
        billType: "RENT",
        billingMonth: "2026-11",
        dueDate: new Date("2026-11-06T00:00:00.000Z"),
        paidAt: new Date("2026-11-04T10:30:00.000Z"),
        receiptRef: `RCPT-${member.id.slice(0, 8).toUpperCase()}`
      }
    });
    await prisma.paymentLedgerBill.create({
      data: {
        subRoomId: member.subRoomId,
        memberId: member.id,
        status: "PENDING",
        amount: 800,
        baseAmount: 800,
        totalAmount: 800,
        billType: "ELECTRICITY",
        billingMonth: month,
        dueDate: currentDueDate
      }
    });
  }

  await prisma.dummyMeterReading.create({
    data: {
      listingId: listing.id,
      subRoomId: rooms[0].id,
      previousReading: 625,
      currentReading: 1000,
      unitsConsumed: 375,
      ratePerUnit: 8,
      calculatedCost: 3000,
      billingMonth: month,
      sourceType: "DUMMY_SEED"
    }
  });

  const now = new Date();
  const dueDate = new Date(now.getFullYear(), now.getMonth(), listing.dueDayOfMonth, 23, 59, 59);
  if (dueDate < now) dueDate.setMonth(dueDate.getMonth() + 1);

  const masterBill = await prisma.monthlyMasterBill.create({
    data: {
      listingId: listing.id,
      billingMonth: month,
      fixedRentAmount: 12000,
      electricityUnits: 375,
      electricityAmount: 3000,
      expectedTotalAmount: 15000,
      dueDate,
      status: "UNPAID"
    }
  });

  for (const membership of await prisma.membership.findMany({
    where: { listingId: listing.id, status: "APPROVED" },
    include: { subRoom: true }
  })) {
    await prisma.splitBill.create({
      data: {
        masterBillId: masterBill.id,
        tenantId: membership.userId,
        rentShareAmount: 2400,
        utilityShareAmount: membership.subRoomId === rooms[2].id ? 1000 : 500,
        lateFeeAccrued: 0,
        totalPayable: membership.subRoomId === rooms[2].id ? 3400 : 2900
      }
    });
  }

  console.log("Seeded hierarchy demo data.");
  console.log("Landlord: landlord@rentify.test / Password@123");
  console.log("Pending tenant: neha@rentify.test / Password@123");
  console.log("Room codes: RNT-4821, RNT-4822, RNT-4823");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => prisma.$disconnect());
