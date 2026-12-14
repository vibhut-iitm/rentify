require("dotenv").config();
const bcrypt = require("bcryptjs");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const password = process.env.DEMO_ACCOUNT_PASSWORD;

const landlordProperties = [
  {
    landlordIndex: 1,
    title: "Riverside Residency",
    city: "Prayagraj",
    pincode: "211003",
    address: "Riverside Residency, Civil Lines",
    totalMonthlyRent: 27000,
    securityDeposit: 54000,
    flats: [
      { name: "Flat 101", floor: "1st Floor", bhkSize: "2 BHK", areaSqFt: 920, furnishing: "Semi-Furnished", monthlyRent: 12000, securityDeposit: 24000, amenities: ["Wi-Fi", "Parking", "Power Backup"] },
      { name: "Flat 202", floor: "2nd Floor", bhkSize: "3 BHK", areaSqFt: 1180, furnishing: "Fully Furnished", monthlyRent: 15000, securityDeposit: 30000, amenities: ["Wi-Fi", "Parking", "AC", "Power Backup"] }
    ]
  },
  {
    landlordIndex: 2,
    title: "Lakeview Homes",
    city: "Lucknow",
    pincode: "226010",
    address: "Lakeview Homes, Gomti Nagar",
    totalMonthlyRent: 22000,
    securityDeposit: 44000,
    flats: [
      { name: "Flat A-1", floor: "Ground Floor", bhkSize: "1 BHK", areaSqFt: 640, furnishing: "Unfurnished", monthlyRent: 9000, securityDeposit: 18000, amenities: ["RO Water", "Power Backup"] },
      { name: "Flat B-2", floor: "2nd Floor", bhkSize: "2 BHK", areaSqFt: 980, furnishing: "Semi-Furnished", monthlyRent: 13000, securityDeposit: 26000, amenities: ["Wi-Fi", "Lift", "Parking"] }
    ]
  },
  {
    landlordIndex: 3,
    title: "Green Park Apartments",
    city: "Varanasi",
    pincode: "221002",
    address: "Green Park Apartments, Lanka",
    totalMonthlyRent: 18000,
    securityDeposit: 36000,
    flats: [
      { name: "Flat 3A", floor: "3rd Floor", bhkSize: "2 BHK", areaSqFt: 850, furnishing: "Fully Furnished", monthlyRent: 18000, securityDeposit: 36000, amenities: ["Wi-Fi", "Balcony", "Power Backup"] }
    ]
  }
];

async function main() {
  if (!password || password.length < 8) {
    throw new Error("Set DEMO_ACCOUNT_PASSWORD (at least 8 characters) before creating demo accounts.");
  }
  const passwordHash = await bcrypt.hash(password, 12);

  for (let index = 1; index <= 5; index += 1) {
    const suffix = String(index).padStart(2, "0");
    const email = `demo.tenant${suffix}@rentify.test`;
    await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        accountType: "TENANT",
        fullName: `Demo Tenant ${index}`,
        username: `demo_tenant${suffix}`,
        email,
        phone: `90100001${suffix}`,
        passwordHash
      }
    });
  }

  for (const property of landlordProperties) {
    const suffix = String(property.landlordIndex).padStart(2, "0");
    const email = `demo.landlord${suffix}@rentify.test`;
    const landlord = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        accountType: "LANDLORD",
        fullName: `Demo Landlord ${property.landlordIndex}`,
        username: `demo_landlord${suffix}`,
        email,
        phone: `90200001${suffix}`,
        kycStatus: "UNVERIFIED",
        passwordHash
      }
    });
    const inviteCode = `DEMO-RENT-${suffix}`;
    const listing = await prisma.listing.upsert({
      where: { inviteCode },
      update: {},
      create: {
        ownerId: landlord.id,
        title: property.title,
        description: `Sample rental property managed by Demo Landlord ${property.landlordIndex}.`,
        totalFloors: 4,
        category: "FLAT_HOUSE",
        city: property.city,
        pincode: property.pincode,
        address: property.address,
        inviteCode,
        totalMonthlyRent: property.totalMonthlyRent,
        securityDeposit: property.securityDeposit,
        electricityRate: 8,
        dueDayOfMonth: 6,
        dailyLateFeeAmount: 50,
        isPublicListed: true,
        isSplitConfigured: false
      }
    });

    for (const [flatIndex, flat] of property.flats.entries()) {
      const roomCode = `DEMO-FLAT-${suffix}-${flatIndex + 1}`;
      await prisma.subRoom.upsert({
        where: { roomCode },
        update: {},
        create: {
          listingId: listing.id,
          roomName: flat.name,
          name: flat.name,
          roomCode,
          floor: flat.floor,
          bhkSize: flat.bhkSize,
          areaSqFt: flat.areaSqFt,
          furnishing: flat.furnishing,
          capacity: 4,
          monthlyRent: flat.monthlyRent,
          securityDeposit: flat.securityDeposit,
          utilitySharePct: 100,
          dailyLateFee: 50,
          gracePeriodDays: 3,
          amenities: flat.amenities,
          notes: "Sample flat record for admin dashboard demonstration.",
          isPublishedToMarketplace: true
        }
      });
    }
  }

  console.log("Demo accounts and sample properties are ready.");
  console.log("Tenant accounts: demo.tenant01–demo.tenant05@rentify.test");
  console.log("Landlord accounts: demo.landlord01–demo.landlord03@rentify.test");
  console.log("Use DEMO_ACCOUNT_PASSWORD as their shared password.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
