require("dotenv").config();
const bcrypt = require("bcryptjs");
const { PrismaClient } = require("@prisma/client");

async function main() {
  const username = process.env.ADMIN_USERNAME;
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !/^[a-zA-Z0-9_-]{3,30}$/.test(username) || !email || !password || password.length < 12) {
    throw new Error("Set a valid ADMIN_USERNAME, ADMIN_EMAIL, and an ADMIN_PASSWORD of at least 12 characters.");
  }

  const prisma = new PrismaClient();
  const normalizedUsername = username.toLowerCase();
  const normalizedEmail = email.trim().toLowerCase();
  const user = await prisma.user.upsert({
    where: { email: normalizedEmail },
    update: {
      username: normalizedUsername,
      accountType: "ADMIN",
      passwordHash: await bcrypt.hash(password, 12)
    },
    create: {
      fullName: "Rentify Administrator",
      username: normalizedUsername,
      email: normalizedEmail,
      phone: `A${Date.now()}`,
      accountType: "ADMIN",
      kycStatus: "VERIFIED",
      passwordHash: await bcrypt.hash(password, 12)
    },
    select: { username: true, email: true, accountType: true }
  });
  console.log(`Platform admin ready: ${user.username} (${user.email})`);
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
