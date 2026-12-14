const { PrismaClient } = require("@prisma/client");

async function main() {
  const prisma = new PrismaClient();
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "EscrowTransaction", "SplitBill", "MonthlyMasterBill", "DummyMeterReading", "Membership", "SubRoom", "Listing" CASCADE'
  );
  await prisma.$disconnect();
  console.log("Existing demo hierarchy records cleared");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
