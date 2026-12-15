import "dotenv/config";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import request from "supertest";
import { prisma } from "../src/db.js";

process.env.NODE_ENV = "test";
const { default: app } = await import("../src/index.js");

after(async () => {
  await prisma.$disconnect();
});

test("health endpoint is available", async () => {
  const response = await request(app).get("/api/health");
  assert.equal(response.status, 200);
  assert.equal(response.body.status, "ok");
});

test("admin dashboard summary reflects persisted rooms, members, and ledger bills", async () => {
  const suffix = randomUUID();
  const email = `admin-summary-${suffix}@example.test`;
  let adminId;
  let landlordId;
  let tenantId;
  let listingId;
  let flatId;
  let escrowTransactionId;
  try {
    const admin = await prisma.user.create({
      data: {
        fullName: "Summary Test Admin",
        username: `admin-summary-${suffix.slice(0, 8)}`,
        email,
        phone: `ADMIN-SUM-${suffix.slice(0, 12)}`,
        accountType: "ADMIN",
        kycStatus: "VERIFIED",
        passwordHash: await bcrypt.hash("SummaryTest123!", 4)
      }
    });
    adminId = admin.id;
    const adminSession = request.agent(app);
    await adminSession.post("/api/auth/login").send({ email, password: "SummaryTest123!" }).expect(200);

    const landlord = await prisma.user.create({
      data: {
        fullName: "Landlord Inventory Test",
        username: `landlord-inventory-${suffix.slice(0, 8)}`,
        email: `landlord-inventory-${suffix}@example.test`,
        phone: `LND-${suffix.slice(0, 12)}`,
        accountType: "LANDLORD",
        passwordHash: await bcrypt.hash("SummaryTest123!", 4)
      }
    });
    landlordId = landlord.id;
    const tenant = await prisma.user.create({
      data: {
        fullName: "Tenant Inventory Test",
        username: `tenant-inventory-${suffix.slice(0, 8)}`,
        email: `tenant-inventory-${suffix}@example.test`,
        phone: `TNT-${suffix.slice(0, 12)}`,
        passwordHash: await bcrypt.hash("SummaryTest123!", 4)
      }
    });
    tenantId = tenant.id;
    const listing = await prisma.listing.create({
      data: {
        ownerId: landlord.id,
        title: "Inventory Test Property",
        description: "Test listing for the admin landlord inventory.",
        category: "FLAT_HOUSE",
        city: "Prayagraj",
        pincode: "211003",
        address: "10 Test Road",
        inviteCode: `TEST-${suffix}`,
        totalMonthlyRent: 12000,
        securityDeposit: 24000
      }
    });
    listingId = listing.id;
    const flat = await prisma.subRoom.create({
      data: {
        listingId: listing.id,
        roomName: "Test Flat",
        name: "Test Flat",
        roomCode: `ROOM-${suffix}`,
        capacity: 3,
        floor: "2nd Floor",
        bhkSize: "2 BHK",
        areaSqFt: 900,
        furnishing: "Semi-Furnished",
        monthlyRent: 12000,
        securityDeposit: 24000,
        amenities: ["Parking", "Wi-Fi"],
        meterNumber: "PRIVATE-METER-TEST"
      }
    });
    flatId = flat.id;
    await prisma.membership.create({
      data: {
        userId: tenant.id,
        listingId: listing.id,
        subRoomId: flat.id,
        role: "TENANT",
        status: "APPROVED"
      }
    });
    const roomMember = await prisma.roomMember.create({
      data: {
        subRoomId: flat.id,
        userId: tenant.id,
        status: "APPROVED",
        isPermanent: true,
        joinedAt: new Date()
      }
    });
    const secondFlat = await prisma.subRoom.create({
      data: {
        listingId: listing.id,
        roomName: "Test Flat 2",
        name: "Test Flat 2",
        roomCode: `ROOM-2-${suffix}`,
        capacity: 3,
        floor: "3rd Floor",
        bhkSize: "2 BHK",
        areaSqFt: 920,
        furnishing: "Semi-Furnished",
        monthlyRent: 12500,
        securityDeposit: 25000
      }
    });
    await prisma.roomMember.create({
      data: {
        subRoomId: secondFlat.id,
        userId: tenant.id,
        status: "APPROVED",
        isPermanent: true,
        joinedAt: new Date()
      }
    });
    const bill = await prisma.paymentLedgerBill.create({
      data: {
        subRoomId: flat.id,
        memberId: roomMember.id,
        status: "PAID",
        amount: 12000,
        baseAmount: 12000,
        totalAmount: 12000,
        billType: "RENT",
        billingMonth: "2026-12",
        dueDate: new Date(),
        paidAt: new Date()
      }
    });
    const transaction = await prisma.escrowTransaction.create({
      data: {
        type: "RENT",
        amount: 12000,
        referenceId: `flat-delete-${suffix}`,
        subRoomId: flat.id,
        memberId: roomMember.id,
        ledgerBillId: bill.id,
        userId: tenant.id
      }
    });
    escrowTransactionId = transaction.id;

    const [rooms, memberUsers, rawMemberCount, tenants, landlords, listings, paid, pending] = await Promise.all([
      prisma.subRoom.count(),
      prisma.roomMember.groupBy({ by: ["userId"], where: { status: "APPROVED", isPermanent: true } }),
      prisma.roomMember.count({ where: { status: "APPROVED", isPermanent: true } }),
      prisma.user.count({ where: { accountType: "TENANT" } }),
      prisma.user.count({ where: { accountType: "LANDLORD" } }),
      prisma.listing.count(),
      prisma.paymentLedgerBill.aggregate({ where: { status: "PAID" }, _count: { _all: true }, _sum: { totalAmount: true } }),
      prisma.paymentLedgerBill.aggregate({ where: { status: { in: ["PENDING", "OVERDUE"] } }, _count: { _all: true }, _sum: { totalAmount: true } })
    ]);

    const response = await adminSession.get("/api/admin/dashboard-summary").expect(200);
    assert.equal(response.body.totalRoomsCreated, rooms);
    assert.equal(response.body.totalConfirmedMembers, memberUsers.length);
    assert.ok(rawMemberCount > memberUsers.length);
    assert.equal(response.body.totalTenantAccounts, tenants);
    assert.equal(response.body.totalLandlordAccounts, landlords);
    assert.equal(response.body.totalListings, listings);
    assert.equal(response.body.totalPaidBills.count, paid._count._all);
    assert.equal(response.body.totalPaidBills.amount, Number(paid._sum.totalAmount || 0));
    assert.equal(response.body.totalPendingBills.count, pending._count._all);
    assert.equal(response.body.totalPendingBills.amount, Number(pending._sum.totalAmount || 0));

    const [roomDetails, memberDetails, paidDetails, pendingDetails] = await Promise.all(
      ["rooms", "members", "paid", "pending"].map((section) =>
        adminSession.get(`/api/admin/dashboard-details?section=${section}`).expect(200)
      )
    );
    assert.ok(roomDetails.body.items.some((room) => room.id === flat.id));
    assert.equal(memberDetails.body.items.length, memberUsers.length);
    assert.equal(paidDetails.body.items.length, paid._count._all);
    assert.equal(pendingDetails.body.items.length, pending._count._all);
    assert.ok(roomDetails.body.items.every((room) => !("roomCode" in room)));
    const uniqueTenantMember = memberDetails.body.items.find((member) => member.id === tenant.id);
    assert.equal(uniqueTenantMember.flats.length, 2);
    assert.ok(memberDetails.body.items.every((member) => member.flats.length > 0));
    assert.ok(paidDetails.body.items.every((bill) => bill.status === "PAID" && bill.memberName));
    assert.ok(pendingDetails.body.items.every((bill) => ["PENDING", "OVERDUE"].includes(bill.status)));
    const landlordDetails = await adminSession.get("/api/admin/landlords").expect(200);
    const testLandlord = landlordDetails.body.landlords.find((item) => item.id === landlord.id);
    assert.equal(testLandlord.listings[0].title, listing.title);
    assert.equal(testLandlord.listings[0].flats[0].areaSqFt, 900);
    assert.deepEqual(testLandlord.listings[0].flats[0].amenities, ["Parking", "Wi-Fi"]);
    assert.equal("passwordHash" in testLandlord, false);
    assert.equal("roomCode" in testLandlord.listings[0].flats[0], false);
    assert.equal("meterNumber" in testLandlord.listings[0].flats[0], false);
    const tenantDetails = await adminSession.get("/api/admin/dashboard-details?section=tenants").expect(200);
    const testTenant = tenantDetails.body.items.find((item) => item.id === tenant.id);
    assert.equal(testTenant.email, tenant.email);
    assert.equal(testTenant.memberships.length, 1);
    assert.equal(testTenant.memberships[0].flat.name, "Test Flat");
    assert.equal(testTenant.memberships[0].flat.areaSqFt, 900);
    assert.equal("passwordHash" in testTenant, false);
    const landlordSession = request.agent(app);
    await landlordSession.post("/api/auth/login").send({ email: landlord.email, password: "SummaryTest123!" }).expect(200);
    const landlordSummary = await landlordSession.get("/api/landlord/dashboard-summary").expect(200);
    assert.equal(landlordSummary.body.totalConfirmedMembers, 1);
    const landlordProperties = await landlordSession.get("/api/landlord/rooms").expect(200);
    assert.equal(landlordProperties.body.properties[0].totalMembers, 1);
    await request(app).delete(`/api/admin/flats/${flat.id}`).expect(401);
    await adminSession.delete(`/api/admin/flats/${flat.id}`).expect(200);
    assert.equal(await prisma.subRoom.findUnique({ where: { id: flat.id } }), null);
    assert.equal(await prisma.roomMember.findUnique({ where: { id: roomMember.id } }), null);
    assert.equal(await prisma.paymentLedgerBill.findUnique({ where: { id: bill.id } }), null);
    const preservedTransaction = await prisma.escrowTransaction.findUnique({ where: { id: transaction.id } });
    assert.ok(preservedTransaction);
    assert.equal(preservedTransaction.subRoomId, null);
    assert.equal(preservedTransaction.ledgerBillId, null);
    await adminSession.delete(`/api/admin/flats/${flat.id}`).expect(404);
    await adminSession.get("/api/admin/dashboard-details?section=unknown").expect(400);
  } finally {
    if (escrowTransactionId) await prisma.escrowTransaction.deleteMany({ where: { id: escrowTransactionId } });
    if (adminId) await prisma.user.delete({ where: { id: adminId } });
    if (listingId) await prisma.listing.delete({ where: { id: listingId } });
    if (landlordId) await prisma.user.delete({ where: { id: landlordId } });
    if (tenantId) await prisma.user.delete({ where: { id: tenantId } });
  }
});

test("seeded marketplace listing is public", async () => {
  const response = await request(app).get("/api/marketplace/listings?city=Prayagraj&bhkSize=2%20BHK&search=GreenView");
  assert.equal(response.status, 200);
  const listing = response.body.listings.find((item) => item.propertyTitle.includes("GreenView"));
  assert.ok(listing);
  assert.equal(listing.bhkSize, "2 BHK");
  assert.equal("roomCode" in listing, false);
  const cities = await request(app).get("/api/marketplace/cities").expect(200);
  assert.ok(cities.body.cities.includes(listing.city));
  const detail = await request(app).get(`/api/marketplace/flats/${listing.id}`);
  assert.equal(detail.status, 200);
  assert.equal("roomCode" in detail.body.listing, false);
});

test("signup assigns landlord and tenant workspaces", async () => {
  const suffix = randomUUID();
  const createdUsers = [];
  try {
    for (const [accountType, expectedWorkspace] of [
      ["LANDLORD", "landlord"],
      ["TENANT", "tenant"]
    ]) {
      const email = `${accountType.toLowerCase()}-${suffix}@example.test`;
      const response = await request(app).post("/api/auth/register").send({
        fullName: "Rentify Test",
        username: `${accountType.toLowerCase()}-${suffix.slice(0, 8)}`,
        email,
        phone: `SIGNUP-${suffix.slice(0, 12)}-${accountType}`,
        password: "TestPassword123!",
        accountType
      });
      assert.equal(response.status, 201);
      assert.equal(response.body.user.defaultWorkspace, expectedWorkspace);
      createdUsers.push(response.body.user.id);
    }
  } finally {
    if (createdUsers.length) await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
  }
});

test("sign in accepts a username or email identifier", async () => {
  const suffix = randomUUID();
  const username = `login-${suffix.slice(0, 12)}`;
  const email = `login-${suffix}@example.test`;
  const password = "LoginTest123!";
  let userId;

  try {
    const registration = await request(app).post("/api/auth/register").send({
      fullName: "Login Test User",
      username,
      email,
      phone: `LOGIN-${suffix.slice(0, 12)}`,
      password
    }).expect(201);
    userId = registration.body.user.id;

    const usernameLogin = await request(app).post("/api/auth/login")
      .send({ identifier: username, password })
      .expect(200);
    assert.equal(usernameLogin.body.user.username, username);

    const emailLogin = await request(app).post("/api/auth/login")
      .send({ email, password })
      .expect(200);
    assert.equal(emailLogin.body.user.email, email);

    await request(app).post("/api/auth/login")
      .send({ username: username.toUpperCase(), password })
      .expect(200);
    await request(app).post("/api/auth/login")
      .send({ email: email.toUpperCase(), password })
      .expect(200);
    await request(app).post("/api/auth/register").send({
      fullName: "Duplicate Username",
      username: username.toUpperCase(),
      email: `duplicate-${suffix}@example.test`,
      phone: `DUPLICATE-${suffix.slice(0, 12)}`,
      password
    }).expect(409);
  } finally {
    if (userId) await prisma.user.delete({ where: { id: userId } });
  }
});

test("tenant KYC can be submitted and manually approved by an admin", async () => {
  const suffix = randomUUID();
  const tenantEmail = `kyc-tenant-${suffix}@example.test`;
  const adminEmail = `kyc-admin-${suffix}@example.test`;
  const tenantPassword = "TenantPassword123!";
  const adminPassword = "AdminPassword123!";
  let tenantId;
  let adminId;
  let documentPath;

  try {
    const registration = await request(app).post("/api/auth/register").send({
      fullName: "KYC Flow Tenant",
      username: `kyc-tenant-${suffix.slice(0, 8)}`,
      email: tenantEmail,
      phone: `KYC-TENANT-${suffix.slice(0, 12)}`,
      password: tenantPassword,
      accountType: "TENANT"
    });
    assert.equal(registration.status, 201);
    tenantId = registration.body.user.id;

    const admin = await prisma.user.create({
      data: {
        fullName: "KYC Test Admin",
        username: `kyc-admin-${suffix.slice(0, 8)}`,
        email: adminEmail,
        phone: `KYC-ADMIN-${suffix.slice(0, 12)}`,
        accountType: "ADMIN",
        kycStatus: "VERIFIED",
        passwordHash: await bcrypt.hash(adminPassword, 4)
      }
    });
    adminId = admin.id;

    const tenantSession = request.agent(app);
    await tenantSession.post("/api/auth/login").send({ email: tenantEmail, password: tenantPassword }).expect(200);
    const submission = await tenantSession
      .post("/api/auth/kyc-verify")
      .field("docType", "GOVT_ID")
      .field("docNumber", "TEST123456")
      .attach("document", Buffer.from("%PDF-1.4 test document"), {
        filename: "test-id.pdf",
        contentType: "application/pdf"
      })
      .expect(200);
    assert.equal(submission.body.kycStatus, "PENDING");

    const adminSession = request.agent(app);
    await adminSession.post("/api/auth/login").send({ email: adminEmail, password: adminPassword }).expect(200);
    const queue = await adminSession.get("/api/admin/kyc-requests").expect(200);
    assert.ok(queue.body.requests.some((item) => item.id === tenantId));
    const document = await adminSession.get(`/api/admin/kyc-requests/${tenantId}/document`);
    assert.equal(document.status, 200);

    const decision = await adminSession
      .patch(`/api/admin/kyc-requests/${tenantId}`)
      .send({ action: "APPROVE" })
      .expect(200);
    assert.equal(decision.body.user.kycStatus, "VERIFIED");
    const currentUser = await tenantSession.get("/api/auth/me").expect(200);
    assert.equal(currentUser.body.user.kycStatus, "VERIFIED");
  } finally {
    if (tenantId) {
      const tenant = await prisma.user.findUnique({ where: { id: tenantId }, select: { kycDocImageUrl: true } });
      if (tenant?.kycDocImageUrl) {
        documentPath = path.resolve("private-uploads/kyc", path.basename(tenant.kycDocImageUrl));
        await unlink(documentPath).catch(() => {});
      }
    }
    await prisma.user.deleteMany({ where: { id: { in: [tenantId, adminId].filter(Boolean) } } });
  }
});

test("monthly invoices use saved meter readings and require landlord payment verification", async () => {
  const suffix = randomUUID();
  const landlordEmail = `billing-landlord-${suffix}@example.test`;
  const tenantEmail = `billing-tenant-${suffix}@example.test`;
  const secondTenantEmail = `billing-tenant-two-${suffix}@example.test`;
  const password = "BillingTest123!";
  let landlordId;
  let tenantId;
  let secondTenantId;
  let flatId;

  try {
    const landlordRegistration = await request(app).post("/api/auth/register").send({
      fullName: "Billing Test Landlord",
      username: `billing-landlord-${suffix.slice(0, 8)}`,
      email: landlordEmail,
      phone: `BILLING-LANDLORD-${suffix.slice(0, 8)}`,
      password,
      accountType: "LANDLORD"
    }).expect(201);
    landlordId = landlordRegistration.body.user.id;

    const tenantRegistration = await request(app).post("/api/auth/register").send({
      fullName: "Billing Test Tenant",
      username: `billing-tenant-${suffix.slice(0, 8)}`,
      email: tenantEmail,
      phone: `BILLING-TENANT-${suffix.slice(0, 8)}`,
      password,
      accountType: "TENANT"
    }).expect(201);
    tenantId = tenantRegistration.body.user.id;
    await prisma.user.update({ where: { id: tenantId }, data: { kycStatus: "VERIFIED" } });

    const secondTenantRegistration = await request(app).post("/api/auth/register").send({
      fullName: "Billing Test Tenant Two",
      username: `billing-tenant2-${suffix.slice(0, 8)}`,
      email: secondTenantEmail,
      phone: `BILLING-TENANT2-${suffix.slice(0, 8)}`,
      password,
      accountType: "TENANT"
    }).expect(201);
    secondTenantId = secondTenantRegistration.body.user.id;
    await prisma.user.update({ where: { id: secondTenantId }, data: { kycStatus: "VERIFIED" } });

    const landlordSession = request.agent(app);
    await landlordSession.post("/api/auth/login").send({ email: landlordEmail, password }).expect(200);
    const tenantSession = request.agent(app);
    await tenantSession.post("/api/auth/login").send({ email: tenantEmail, password }).expect(200);
    const secondTenantSession = request.agent(app);
    await secondTenantSession.post("/api/auth/login").send({ email: secondTenantEmail, password }).expect(200);

    const initialRoomRequests = await Promise.all([
      landlordSession.post("/api/landlord/rooms").send({
        name: "Billing Test Flat",
        floor: "1st Floor",
        bhkSize: "1 BHK",
        monthlyRent: 1200
      }),
      landlordSession.post("/api/landlord/rooms").send({
        name: " Billing Test Flat ",
        floor: "1st Floor",
        bhkSize: "1 BHK",
        monthlyRent: 1200
      })
    ]);
    assert.deepEqual(initialRoomRequests.map((response) => response.status).sort(), [201, 409]);
    const createdRoom = initialRoomRequests.find((response) => response.status === 201);
    flatId = createdRoom.body.room.id;
    const duplicateRoom = await landlordSession.post("/api/landlord/rooms").send({
      name: " Billing Test Flat ",
      floor: "1st Floor",
      bhkSize: "1 BHK",
      monthlyRent: 1200
    }).expect(409);
    assert.match(duplicateRoom.body.error, /already exists/i);
    const concurrentRoomRequests = await Promise.all([
      landlordSession.post("/api/landlord/rooms").send({
        name: "Concurrent Billing Flat",
        floor: "2nd Floor",
        bhkSize: "1 BHK",
        monthlyRent: 1200
      }),
      landlordSession.post("/api/landlord/rooms").send({
        name: " Concurrent Billing Flat ",
        floor: "2nd Floor",
        bhkSize: "1 BHK",
        monthlyRent: 1200
      })
    ]);
    assert.deepEqual(concurrentRoomRequests.map((response) => response.status).sort(), [201, 409]);
    await tenantSession.post("/api/tenant/join-room").send({ roomCode: createdRoom.body.room.roomCode }).expect(201);
    await secondTenantSession.post("/api/tenant/join-room").send({ roomCode: createdRoom.body.room.roomCode }).expect(201);

    const pending = await landlordSession.get(`/api/landlord/flats/${flatId}/members`).expect(200);
    const joinRequest = pending.body.pendingRequests.find((member) => member.userId === tenantId);
    const secondJoinRequest = pending.body.pendingRequests.find((member) => member.userId === secondTenantId);
    assert.ok(joinRequest && secondJoinRequest);
    await landlordSession.patch(`/api/landlord/memberships/${joinRequest.id}/decision`).send({ action: "APPROVE" }).expect(200);
    await landlordSession.patch(`/api/landlord/memberships/${secondJoinRequest.id}/decision`).send({ action: "APPROVE" }).expect(200);
    await landlordSession.patch(`/api/landlord/flats/${flatId}/members/${joinRequest.id}/role`).send({ role: "FLAT_ADMIN" }).expect(200);
    const flatAdminContext = await tenantSession.get("/api/auth/me").expect(200);
    assert.equal(flatAdminContext.body.user.isFlatAdmin, true);
    const flatAdminWorkspace = await tenantSession.get("/api/flat-admin/flats").expect(200);
    assert.ok(flatAdminWorkspace.body.flats.some((flat) => flat.id === flatId));

    await tenantSession.post(`/api/landlord/flats/${flatId}/splits`).send({
      rentShares: { [tenantId]: 70, [secondTenantId]: 25 },
      utilityShares: { [tenantId]: 60, [secondTenantId]: 40 }
    }).expect(400);
    await tenantSession.post(`/api/landlord/flats/${flatId}/splits`).send({
      rentShares: { [tenantId]: 75, [secondTenantId]: 25 },
      utilityShares: { [tenantId]: 60, [secondTenantId]: 40 }
    }).expect(200);
    const flat = await prisma.subRoom.findUnique({ where: { id: flatId } });
    await prisma.dummyMeterReading.create({
      data: {
        listingId: flat.listingId,
        subRoomId: flatId,
        previousReading: 0,
        currentReading: 1200,
        unitsConsumed: 1200,
        ratePerUnit: 8,
        calculatedCost: 9600,
        billingMonth: "2026-11",
        sourceType: "MANUAL"
      }
    });
    const invoice = await landlordSession.post(`/api/landlord/flats/${flatId}/monthly-invoices`).send({
      billingMonth: "2026-12",
      currentReading: 1350,
      dueDate: "2026-12-31"
    }).expect(201);
    assert.equal(invoice.body.invoice.previousReading, 1200);
    assert.equal(invoice.body.invoice.unitsConsumed, 150);
    assert.equal(invoice.body.invoice.ratePerUnit, 8);
    assert.equal(invoice.body.invoice.electricityAmount, 1200);
    assert.equal(invoice.body.invoice.totalAmount, 2400);
    assert.equal(invoice.body.bills.length, 4);
    assert.deepEqual(
      invoice.body.bills.filter((bill) => bill.billType === "RENT").map((bill) => bill.amount).sort((a, b) => a - b),
      [300, 900]
    );
    assert.deepEqual(
      invoice.body.bills.filter((bill) => bill.billType === "ELECTRICITY").map((bill) => bill.amount).sort((a, b) => a - b),
      [480, 720]
    );
    await landlordSession.post(`/api/landlord/flats/${flatId}/monthly-invoices`).send({
      billingMonth: "2026-12",
      currentReading: 1400,
      dueDate: "2026-12-31"
    }).expect(409);
    const flatDetails = await landlordSession.get(`/api/landlord/flats/${flatId}/members`).expect(200);
    assert.equal(flatDetails.body.flat.latestMeterReading.currentReading, 1200);
    await landlordSession.post(`/api/landlord/flats/${flatId}/monthly-invoices`).send({
      billingMonth: "2027-01",
      currentReading: 1400,
      dueDate: "2027-01-31"
    }).expect(409);

    const tenantRooms = await tenantSession.get("/api/tenant/my-rooms").expect(200);
    const bills = tenantRooms.body.rooms[0].bills;
    assert.equal(bills.length, 2);
    assert.ok(bills.every((bill) => bill.status === "PENDING"));
    assert.ok(bills.every((bill) => bill.meterReading?.previousReading === 1200));
    assert.ok(bills.every((bill) => bill.meterReading?.currentReading === 1350));
    assert.ok(bills.every((bill) => bill.meterReading?.rentAmount === 1200));
    const secondTenantRooms = await secondTenantSession.get("/api/tenant/my-rooms").expect(200);
    const secondTenantBills = secondTenantRooms.body.rooms[0].bills;
    assert.equal(secondTenantBills.length, 2);

    const tenantPayment = await tenantSession.post(`/api/tenant/bills/${bills[0].id}/pay`).send({}).expect(200);
    assert.equal(tenantPayment.body.bills.length, 2);
    assert.ok(tenantPayment.body.bills.every((bill) => bill.status === "AWAITING_VERIFICATION"));
    assert.equal(tenantPayment.body.invoiceTotal, 1620);
    assert.match(tenantPayment.body.message, /awaiting landlord verification/i);
    await tenantSession.post(`/api/tenant/bills/${bills[1].id}/pay`).send({}).expect(409);
    const rejectedPayment = await landlordSession.patch(`/api/landlord/payment-verifications/${tenantPayment.body.bills[0].id}`).send({ action: "REJECT" }).expect(200);
    assert.match(rejectedPayment.body.message, /no funds were transferred/i);
    const billsAfterRejection = (await tenantSession.get("/api/tenant/my-rooms").expect(200)).body.rooms[0].bills;
    assert.ok(billsAfterRejection.every((bill) => bill.status === "PENDING"));
    const resubmittedTenantPayment = await tenantSession.post(`/api/tenant/bills/${bills[0].id}/pay`).send({}).expect(200);
    assert.equal(resubmittedTenantPayment.body.invoiceTotal, 1620);
    const secondTenantPayment = await secondTenantSession.post(`/api/tenant/bills/${secondTenantBills[0].id}/pay`).send({}).expect(200);
    assert.equal(secondTenantPayment.body.invoiceTotal, 780);

    const verificationQueue = await landlordSession.get("/api/landlord/payment-verifications").expect(200);
    assert.equal(verificationQueue.body.invoices.length, 2);
    const tenantInvoice = verificationQueue.body.invoices.find((item) => item.userId === tenantId);
    const secondTenantInvoice = verificationQueue.body.invoices.find((item) => item.userId === secondTenantId);
    assert.ok(tenantInvoice && secondTenantInvoice);
    const verifiedTenantPayment = await landlordSession.patch(`/api/landlord/payment-verifications/${tenantInvoice.bills[0].id}`).send({ action: "APPROVE" }).expect(200);
    assert.equal(verifiedTenantPayment.body.bills.length, 2);
    assert.ok(verifiedTenantPayment.body.bills.every((bill) => bill.status === "PAID"));
    assert.match(verifiedTenantPayment.body.receiptRef, /^TXN-202612-[A-F0-9]{8}$/);
    assert.equal(verifiedTenantPayment.body.disbursed, false);
    const verifiedSecondPayment = await landlordSession.patch(`/api/landlord/payment-verifications/${secondTenantInvoice.bills[0].id}`).send({ action: "APPROVE" }).expect(200);
    assert.equal(verifiedSecondPayment.body.disbursed, true);
    await tenantSession.post(`/api/tenant/bills/${bills[0].id}/pay`).send({}).expect(409);

    const summary = await landlordSession.get("/api/landlord/dashboard-summary").expect(200);
    assert.equal(summary.body.totalPaidBills.count, 4);
    assert.equal(summary.body.totalPaidBills.amount, 2400);
    const ledger = await landlordSession.get(`/api/landlord/flats/${flatId}/members/${tenantId}/bills`).expect(200);
    assert.equal(ledger.body.paidBills.length, 2);
    assert.ok(ledger.body.paidBills.every((bill) => bill.receiptRef.startsWith("TXN-202612-")));
    const paidRent = bills.find((bill) => bill.billType === "RENT");
    const tenantInvoicePdf = await tenantSession.get(`/api/bills/${paidRent.id}/invoice.pdf`).expect(200);
    assert.match(tenantInvoicePdf.headers["content-type"], /application\/pdf/);
    assert.ok(tenantInvoicePdf.body.length > 500);
    const tenantReceipt = await tenantSession.get(`/api/bills/${paidRent.id}/receipt.pdf`).expect(200);
    assert.match(tenantReceipt.headers["content-type"], /application\/pdf/);
    assert.match(tenantReceipt.headers["content-disposition"], /Rentify-Receipt-TXN-202612-/);
    assert.ok(tenantReceipt.body.length > 500);
    await landlordSession.get(`/api/bills/${paidRent.id}/receipt.pdf`).expect(200);
    await secondTenantSession.get(`/api/bills/${paidRent.id}/receipt.pdf`).expect(403);

    await landlordSession.patch(`/api/landlord/rooms/${flatId}`).send({
      monthlyRent: 1800,
      rentEffectiveDate: "2027-01-01",
      rentReason: "Annual rent review"
    }).expect(200);
    const rentHistory = await landlordSession.get(`/api/landlord/flats/${flatId}/members`).expect(200);
    assert.equal(rentHistory.body.flat.rentRevisions.length, 1);
    assert.equal(rentHistory.body.flat.rentRevisions[0].previousRent, 1200);
    assert.equal(rentHistory.body.flat.rentRevisions[0].newRent, 1800);
    assert.equal(rentHistory.body.flat.latestMeterReading.currentReading, 1350);
    const historicalRentBills = await prisma.paymentLedgerBill.findMany({
      where: { subRoomId: flatId, billingMonth: "2026-12", billType: "RENT", status: "PAID" }
    });
    assert.equal(historicalRentBills.reduce((sum, bill) => sum + Number(bill.baseAmount), 0), 1200);

    await landlordSession.post(`/api/landlord/flats/${flatId}/monthly-invoices`).send({
      billingMonth: "2027-01",
      currentReading: 1340,
      dueDate: "2027-01-31"
    }).expect(400);
    const nextInvoice = await landlordSession.post(`/api/landlord/flats/${flatId}/monthly-invoices`).send({
      billingMonth: "2027-01",
      currentReading: 1400,
      dueDate: "2027-01-31"
    }).expect(201);
    assert.equal(nextInvoice.body.invoice.previousReading, 1350);
    assert.equal(nextInvoice.body.invoice.rentAmount, 1800);
    assert.equal(nextInvoice.body.invoice.electricityAmount, 400);
    assert.equal(nextInvoice.body.invoice.totalAmount, 2200);
  } finally {
    if (flatId) await prisma.escrowTransaction.deleteMany({ where: { subRoomId: flatId } });
    if (landlordId) await prisma.listing.deleteMany({ where: { ownerId: landlordId } });
    await prisma.user.deleteMany({ where: { id: { in: [landlordId, tenantId, secondTenantId].filter(Boolean) } } });
  }
});

test("rental items support bounded photos, date requests, and owner decisions", async () => {
  const suffix = randomUUID();
  const ownerEmail = `item-owner-${suffix}@example.test`;
  const renterEmail = `item-renter-${suffix}@example.test`;
  const password = "RentalTest123!";
  let ownerId;
  let renterId;
  try {
    const ownerRegistration = await request(app).post("/api/auth/register").send({
      fullName: "Item Owner",
      username: `item-owner-${suffix.slice(0, 8)}`,
      email: ownerEmail,
      phone: `ITEM-OWNER-${suffix.slice(0, 8)}`,
      password,
      accountType: "LANDLORD"
    }).expect(201);
    ownerId = ownerRegistration.body.user.id;

    const renterRegistration = await request(app).post("/api/auth/register").send({
      fullName: "Item Renter",
      username: `item-renter-${suffix.slice(0, 8)}`,
      email: renterEmail,
      phone: `ITEM-RENTER-${suffix.slice(0, 8)}`,
      password,
      accountType: "TENANT"
    }).expect(201);
    renterId = renterRegistration.body.user.id;
    await prisma.user.update({ where: { id: renterId }, data: { kycStatus: "VERIFIED" } });

    const ownerSession = request.agent(app);
    await ownerSession.post("/api/auth/login").send({ email: ownerEmail, password }).expect(200);
    const renterSession = request.agent(app);
    await renterSession.post("/api/auth/login").send({ email: renterEmail, password }).expect(200);

    let tooManyPhotos = ownerSession.post("/api/rental-items");
    for (let index = 0; index < 6; index += 1) {
      tooManyPhotos = tooManyPhotos.attach("photos", Buffer.from([0xff, 0xd8, 0xff, 0xd9]), {
        filename: `camera-${index}.jpg`,
        contentType: "image/jpeg"
      });
    }
    await tooManyPhotos.expect(400);

    const fillItemFields = (upload) => upload
      .field("title", "Test Camera")
      .field("description", "A camera available for short rentals.")
      .field("category", "Camera")
      .field("city", "Lucknow")
      .field("address", "Gomti Nagar")
      .field("price", "100")
      .field("billingUnit", "DAY")
      .field("terms", "Return the camera in its case.");
    await fillItemFields(ownerSession.post("/api/rental-items")).expect(400);
    const created = await fillItemFields(ownerSession.post("/api/rental-items"))
      .attach("photos", Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { filename: "camera.jpg", contentType: "image/jpeg" })
      .expect(201);
    const itemId = created.body.item.id;
    assert.equal(created.body.item.photos.length, 1);
    assert.equal(created.body.item.price, 100);
    assert.equal(created.body.item.billingUnit, "DAY");

    const photo = await request(app).get(created.body.item.photos[0].url).expect(200);
    assert.match(photo.headers["content-type"], /image\/jpeg/);
    assert.match(photo.headers["cache-control"], /max-age=86400/);
    const marketplace = await request(app).get("/api/marketplace/rental-items?city=Lucknow").expect(200);
    assert.equal(marketplace.body.items.length, 1);
    assert.equal(marketplace.body.items[0].photos.length, 1);
    assert.equal("data" in marketplace.body.items[0].photos[0], false);
    assert.equal((await request(app).get("/api/marketplace/rental-items?city=Delhi").expect(200)).body.items.length, 0);

    const startDate = new Date();
    startDate.setUTCDate(startDate.getUTCDate() + 2);
    const endDate = new Date(startDate);
    endDate.setUTCDate(endDate.getUTCDate() + 2);
    const toDateInput = (value) => value.toISOString().slice(0, 10);
    const dates = { startDate: toDateInput(startDate), endDate: toDateInput(endDate) };

    const submitted = await renterSession.post(`/api/rental-items/${itemId}/requests`).send(dates).expect(201);
    assert.equal(submitted.body.request.status, "PENDING_OWNER_APPROVAL");
    assert.equal(submitted.body.request.totalAmount, 200);
    assert.equal(submitted.body.simulatedPayment, true);
    await renterSession.post(`/api/rental-items/${itemId}/requests`).send(dates).expect(409);

    const ownerHistory = await ownerSession.get("/api/rental-items/mine").expect(200);
    assert.equal(ownerHistory.body.items[0].requests.length, 1);
    assert.equal(ownerHistory.body.items[0].requests[0].renter.id, renterId);
    const rejected = await ownerSession.patch(`/api/rental-requests/${submitted.body.request.id}/decision`).send({ action: "REJECT" }).expect(200);
    assert.equal(rejected.body.request.status, "REJECTED");
    assert.match(rejected.body.message, /no funds were transferred/i);

    const resubmitted = await renterSession.post(`/api/rental-items/${itemId}/requests`).send(dates).expect(201);
    const approved = await ownerSession.patch(`/api/rental-requests/${resubmitted.body.request.id}/decision`).send({ action: "APPROVE" }).expect(200);
    assert.equal(approved.body.request.status, "APPROVED");
    const renterHistory = await renterSession.get("/api/rental-items/mine").expect(200);
    assert.equal(renterHistory.body.rentals.length, 2);
    assert.ok(renterHistory.body.rentals.some((rental) => rental.status === "APPROVED"));
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, renterId].filter(Boolean) } } });
  }
});

test("flat late fees respect grace periods and accrue once per Kolkata day", async () => {
  const suffix = randomUUID();
  const landlordEmail = `late-landlord-${suffix}@example.test`;
  const tenantEmail = `late-tenant-${suffix}@example.test`;
  const password = "LateFeeTest123!";
  let landlordId;
  let tenantId;
  let flatId;

  try {
    const landlordRegistration = await request(app).post("/api/auth/register").send({
      fullName: "Late Fee Test Landlord",
      username: `late-landlord-${suffix.slice(0, 8)}`,
      email: landlordEmail,
      phone: `LATE-LANDLORD-${suffix.slice(0, 8)}`,
      password,
      accountType: "LANDLORD"
    }).expect(201);
    landlordId = landlordRegistration.body.user.id;

    const tenantRegistration = await request(app).post("/api/auth/register").send({
      fullName: "Late Fee Test Tenant",
      username: `late-tenant-${suffix.slice(0, 8)}`,
      email: tenantEmail,
      phone: `LATE-TENANT-${suffix.slice(0, 8)}`,
      password,
      accountType: "TENANT"
    }).expect(201);
    tenantId = tenantRegistration.body.user.id;
    await prisma.user.update({ where: { id: tenantId }, data: { kycStatus: "VERIFIED" } });

    const landlordSession = request.agent(app);
    const tenantSession = request.agent(app);
    await landlordSession.post("/api/auth/login").send({ email: landlordEmail, password }).expect(200);
    await tenantSession.post("/api/auth/login").send({ email: tenantEmail, password }).expect(200);
    const createdRoom = await landlordSession.post("/api/landlord/rooms").send({
      name: "Late Fee Test Flat",
      floor: "Ground Floor",
      bhkSize: "1 RK",
      monthlyRent: 1000,
      dailyLateFee: 25,
      gracePeriodDays: 2
    }).expect(201);
    flatId = createdRoom.body.room.id;
    await tenantSession.post("/api/tenant/join-room").send({ roomCode: createdRoom.body.room.roomCode }).expect(201);
    const pending = await landlordSession.get(`/api/landlord/flats/${flatId}/members`).expect(200);
    await landlordSession.patch(`/api/landlord/memberships/${pending.body.pendingRequests[0].id}/decision`).send({ action: "APPROVE" }).expect(200);

    await landlordSession.post(`/api/landlord/flats/${flatId}/generate-bills`).send({
      billingMonth: "2020-01",
      dueDate: "2020-01-01"
    }).expect(201);
    const overdueBill = await prisma.paymentLedgerBill.findFirst({
      where: { subRoomId: flatId, billingMonth: "2020-01", billType: "RENT" }
    });
    await landlordSession.post("/api/admin/run-late-fees").send({ flatId }).expect(200);
    const firstRun = await prisma.paymentLedgerBill.findUnique({ where: { id: overdueBill.id } });
    assert.equal(firstRun.status, "OVERDUE");
    assert.equal(Number(firstRun.lateFeeAccrued), 25);
    assert.equal(Number(firstRun.totalAmount), 1025);

    await landlordSession.post("/api/admin/run-late-fees").send({ flatId }).expect(200);
    const secondRun = await prisma.paymentLedgerBill.findUnique({ where: { id: overdueBill.id } });
    assert.equal(Number(secondRun.lateFeeAccrued), 25);

    const futureDueDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await landlordSession.post(`/api/landlord/flats/${flatId}/generate-bills`).send({
      billingMonth: "2030-01",
      dueDate: futureDueDate
    }).expect(201);
    await landlordSession.post("/api/admin/run-late-fees").send({ flatId }).expect(200);
    const gracePeriodBill = await prisma.paymentLedgerBill.findFirst({
      where: { subRoomId: flatId, billingMonth: "2030-01", billType: "RENT" }
    });
    assert.equal(gracePeriodBill.status, "PENDING");
    assert.equal(Number(gracePeriodBill.lateFeeAccrued), 0);
  } finally {
    if (flatId) await prisma.escrowTransaction.deleteMany({ where: { subRoomId: flatId } });
    if (landlordId) await prisma.listing.deleteMany({ where: { ownerId: landlordId } });
    await prisma.user.deleteMany({ where: { id: { in: [landlordId, tenantId].filter(Boolean) } } });
  }
});
