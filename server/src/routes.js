import { Router } from "express";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import multer from "multer";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { prisma } from "./db.js";
import {
  ACCESS_TOKEN_COOKIE_MAX_AGE_MS,
  ACCESS_TOKEN_LIFETIME_SECONDS,
  requireAuth,
  requireRole,
  requireVerified,
  signAccessToken,
  signRefreshToken
} from "./auth.js";
import { applyLateFees } from "./lateFeeEngine.js";

export const router = Router();
const nodeRequire = createRequire(import.meta.url);
const receiptFontPath = path.join(
  path.dirname(nodeRequire.resolve("@fontsource/noto-sans-devanagari/package.json")),
  "files",
  "noto-sans-devanagari-devanagari-400-normal.woff"
);
const privateUploadDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../private-uploads/kyc");
mkdirSync(privateUploadDir, { recursive: true });
const kycUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, privateUploadDir),
    filename: (_req, file, callback) => {
      const extensions = { "image/jpeg": ".jpg", "image/png": ".png", "application/pdf": ".pdf" };
      callback(null, `${randomUUID()}${extensions[file.mimetype]}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "application/pdf"].includes(file.mimetype)) {
      const error = new Error("Upload a JPG, PNG, or PDF document");
      error.status = 400;
      return callback(error);
    }
    callback(null, true);
  }
});

const decimal = (value) => Number(value ?? 0);

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function parseDueDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw httpError("Enter a valid due date", 400);
  }
  return date;
}

function splitAmount(amount, members, shareField) {
  if (!members.length) return [];
  const totalCents = Math.round((Number(amount) + Number.EPSILON) * 100);
  const hasConfiguredShare = members.some((member) => member[shareField] !== null && member[shareField] !== undefined);
  const allConfigured = members.every((member) => member[shareField] !== null && member[shareField] !== undefined);
  if (hasConfiguredShare && !allConfigured) {
    throw httpError("Configure shares for every approved permanent member before generating bills", 400);
  }
  const configured = hasConfiguredShare;
  const weights = configured ? members.map((member) => decimal(member[shareField])) : members.map(() => 1);
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);

  if (weightTotal <= 0 || (configured && Math.abs(weightTotal - 100) > 0.01)) {
    throw httpError(`${shareField} values must total 100% before using configured splits`, 400);
  }

  const exactShares = weights.map((weight) => (totalCents * weight) / weightTotal);
  const cents = exactShares.map(Math.floor);
  let remaining = totalCents - cents.reduce((sum, value) => sum + value, 0);
  const remainderOrder = exactShares
    .map((share, index) => ({ index, fraction: share - cents[index] }))
    .sort((left, right) => right.fraction - left.fraction);
  for (let index = 0; index < remaining; index += 1) cents[remainderOrder[index].index] += 1;

  return members.map((member, index) => ({ member, amount: cents[index] / 100 }));
}

function validBillingMonth(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function listingJson(listing) {
  return listing ? {
    ...listing,
    totalMonthlyRent: decimal(listing.totalMonthlyRent),
    securityDeposit: decimal(listing.securityDeposit),
    electricityRate: decimal(listing.electricityRate),
    dailyLateFeeAmount: decimal(listing.dailyLateFeeAmount)
  } : null;
}

async function userContext(user) {
  const [ownedListing, memberships, roomMemberships] = await Promise.all([
    prisma.listing.findFirst({ where: { ownerId: user.id }, select: { id: true } }),
    prisma.membership.findMany({
      where: { userId: user.id, status: "APPROVED" },
      select: { role: true }
    }),
    prisma.roomMember.findMany({
      where: { userId: user.id, status: "APPROVED", isPermanent: true },
      select: { role: true }
    })
  ]);
  const isLandlord = user.accountType === "LANDLORD" || Boolean(ownedListing);
  const isFlatAdmin = memberships.some((membership) => membership.role === "FLAT_ADMIN") ||
    roomMemberships.some((membership) => membership.role === "FLAT_ADMIN");
  return {
    id: user.id,
    fullName: user.fullName,
    username: user.username,
    email: user.email,
    kycStatus: user.kycStatus,
    isAdmin: user.accountType === "ADMIN",
    isLandlord,
    isFlatAdmin,
    defaultWorkspace: user.accountType === "ADMIN" ? "admin" : isLandlord ? "landlord" : isFlatAdmin ? "flat-admin" : "tenant"
  };
}

router.post("/auth/register", async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2),
    username: z.string().trim().min(3).max(30).regex(/^[a-zA-Z0-9_-]+$/).transform((value) => value.toLowerCase()),
    email: z.string().trim().email().transform((value) => value.toLowerCase()),
    phone: z.string().trim().min(10),
    password: z.string().min(8),
    accountType: z.enum(["LANDLORD", "TENANT"]).optional().default("TENANT")
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  if (await prisma.user.findFirst({
    where: {
      OR: [
        { username: parsed.data.username },
        { email: parsed.data.email },
        { phone: parsed.data.phone }
      ]
    }
  })) {
    return res.status(409).json({ error: "Username, email, or phone is already registered" });
  }
  const user = await prisma.user.create({
    data: {
      fullName: parsed.data.fullName,
      username: parsed.data.username,
      email: parsed.data.email,
      phone: parsed.data.phone,
      passwordHash: await bcrypt.hash(parsed.data.password, 12),
      accountType: parsed.data.accountType
    }
  });
  res.status(201).json({ user: await userContext(user) });
});

router.post("/auth/login", async (req, res) => {
  const schema = z.object({
    identifier: z.string().trim().min(1).optional(),
    username: z.string().trim().min(1).optional(),
    email: z.string().trim().min(1).optional(),
    password: z.string().min(1)
  }).refine((value) => value.identifier || value.username || value.email, {
    message: "Enter your username or email"
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  const identifier = (parsed.data.identifier ?? parsed.data.username ?? parsed.data.email).toLowerCase();
  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { username: identifier },
        { email: identifier }
      ]
    }
  });
  if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
    return res.status(401).json({ error: "Invalid username/email or password" });
  }
  const sameSite = process.env.NODE_ENV === "production" ? "none" : "lax";
  res.cookie("accessToken", signAccessToken(user), {
    httpOnly: true,
    sameSite,
    secure: process.env.NODE_ENV === "production",
    maxAge: ACCESS_TOKEN_COOKIE_MAX_AGE_MS
  });
  res.cookie("refreshToken", signRefreshToken(user), { httpOnly: true, sameSite, secure: process.env.NODE_ENV === "production", maxAge: 7 * 24 * 60 * 60 * 1000 });
  res.json({ user: await userContext(user) });
});

router.post("/auth/refresh", (req, res) => {
  try {
    const payload = jwt.verify(req.cookies?.refreshToken, process.env.JWT_REFRESH_SECRET);
    res.cookie("accessToken", jwt.sign({ sub: payload.sub }, process.env.JWT_ACCESS_SECRET, {
      expiresIn: ACCESS_TOKEN_LIFETIME_SECONDS
    }), {
      httpOnly: true, sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      secure: process.env.NODE_ENV === "production", maxAge: ACCESS_TOKEN_COOKIE_MAX_AGE_MS
    });
    res.json({ success: true });
  } catch {
    res.status(401).json({ error: "Refresh session expired" });
  }
});

router.post("/auth/logout", (_req, res) => {
  res.clearCookie("accessToken");
  res.clearCookie("refreshToken");
  res.json({ success: true });
});

router.post("/auth/kyc-verify", requireAuth, kycUpload.single("document"), async (req, res) => {
  const { docType = "GOVT_ID", docNumber = "" } = req.body;
  if (!req.file) return res.status(400).json({ error: "Upload a JPG, PNG, or PDF identity document" });
  const user = await prisma.user.update({
    where: { id: req.user.id },
    data: {
      kycDocType: docType,
      kycDocNumber: docNumber ? `masked:${docNumber.slice(-4)}` : null,
      kycDocImageUrl: req.file.filename,
      kycStatus: "PENDING"
    }
  });
  res.json({ kycStatus: user.kycStatus, message: "KYC submitted for manual review" });
});

router.get("/auth/me", requireAuth, async (req, res) => {
  res.json({ user: await userContext(req.user) });
});

router.get("/admin/kyc-requests", requireAuth, requireRole("ADMIN"), async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { kycStatus: "PENDING" },
    select: {
      id: true,
      fullName: true,
      email: true,
      phone: true,
      kycDocType: true,
      kycDocNumber: true,
      kycDocImageUrl: true,
      updatedAt: true
    },
    orderBy: { updatedAt: "asc" }
  });
  res.json({ requests: users });
});

router.get("/admin/dashboard-summary", requireAuth, requireRole("ADMIN"), async (_req, res) => {
  const [totalRoomsCreated, confirmedMemberUsers, totalTenantAccounts, totalLandlordAccounts, totalListings, paidBills, pendingBills] = await Promise.all([
    prisma.subRoom.count(),
    prisma.roomMember.groupBy({
      by: ["userId"],
      where: { status: "APPROVED", isPermanent: true }
    }),
    prisma.user.count({ where: { accountType: "TENANT" } }),
    prisma.user.count({ where: { accountType: "LANDLORD" } }),
    prisma.listing.count(),
    prisma.paymentLedgerBill.aggregate({
      where: { status: "PAID" },
      _count: { _all: true },
      _sum: { totalAmount: true }
    }),
    prisma.paymentLedgerBill.aggregate({
      where: { status: { in: ["PENDING", "OVERDUE"] } },
      _count: { _all: true },
      _sum: { totalAmount: true }
    })
  ]);
  res.json({
    totalRoomsCreated,
    totalConfirmedMembers: confirmedMemberUsers.length,
    totalTenantAccounts,
    totalLandlordAccounts,
    totalListings,
    totalPaidBills: {
      count: paidBills._count._all,
      amount: decimal(paidBills._sum.totalAmount)
    },
    totalPendingBills: {
      count: pendingBills._count._all,
      amount: decimal(pendingBills._sum.totalAmount)
    }
  });
});

router.get("/admin/landlords", requireAuth, requireRole("ADMIN"), async (_req, res) => {
  const landlords = await prisma.user.findMany({
    where: { accountType: "LANDLORD" },
    select: {
      id: true,
      fullName: true,
      username: true,
      email: true,
      phone: true,
      kycStatus: true,
      createdAt: true,
      ownedListings: {
        include: {
          subRooms: {
            include: {
              roomMembers: { select: { status: true, isPermanent: true } }
            },
            orderBy: { createdAt: "asc" }
          }
        },
        orderBy: { createdAt: "desc" }
      }
    },
    orderBy: { fullName: "asc" }
  });

  res.json({
    landlords: landlords.map((landlord) => ({
      id: landlord.id,
      fullName: landlord.fullName,
      username: landlord.username,
      email: landlord.email,
      phone: landlord.phone,
      kycStatus: landlord.kycStatus,
      createdAt: landlord.createdAt,
      listings: landlord.ownedListings.map((listing) => ({
        id: listing.id,
        title: listing.title,
        description: listing.description,
        category: listing.category,
        city: listing.city,
        pincode: listing.pincode,
        address: listing.address,
        totalFloors: listing.totalFloors,
        totalMonthlyRent: decimal(listing.totalMonthlyRent),
        securityDeposit: decimal(listing.securityDeposit),
        electricityRate: decimal(listing.electricityRate),
        dueDayOfMonth: listing.dueDayOfMonth,
        dailyLateFeeAmount: decimal(listing.dailyLateFeeAmount),
        isPublicListed: listing.isPublicListed,
        isSplitConfigured: listing.isSplitConfigured,
        createdAt: listing.createdAt,
        flats: listing.subRooms.map((flat) => ({
          id: flat.id,
          name: flat.name || flat.roomName,
          floor: flat.floor,
          bhkSize: flat.bhkSize,
          areaSqFt: flat.areaSqFt,
          furnishing: flat.furnishing,
          capacity: flat.capacity,
          monthlyRent: decimal(flat.monthlyRent),
          securityDeposit: decimal(flat.securityDeposit),
          dailyLateFee: decimal(flat.dailyLateFee),
          gracePeriodDays: flat.gracePeriodDays,
          amenities: flat.amenities,
          notes: flat.notes,
          isPublishedToMarketplace: flat.isPublishedToMarketplace,
          confirmedMembers: flat.roomMembers.filter((member) => member.status === "APPROVED" && member.isPermanent).length,
          pendingRequests: flat.roomMembers.filter((member) => member.status === "PENDING").length
        }))
      }))
    }))
  });
});

router.delete("/admin/flats/:flatId", requireAuth, requireRole("ADMIN"), async (req, res) => {
  const flat = await prisma.subRoom.findUnique({
    where: { id: req.params.flatId },
    select: { id: true }
  });
  if (!flat) return res.status(404).json({ error: "Flat not found" });

  await prisma.subRoom.delete({ where: { id: flat.id } });
  res.json({ message: "Flat and its linked room records were deleted." });
});

router.get("/admin/dashboard-details", requireAuth, requireRole("ADMIN"), async (req, res) => {
  const parsedSection = z.enum(["rooms", "members", "tenants", "paid", "pending"]).safeParse(req.query.section);
  if (!parsedSection.success) {
    return res.status(400).json({ error: "Section must be rooms, members, tenants, paid, or pending" });
  }
  const section = parsedSection.data;

  if (section === "rooms") {
    const rooms = await prisma.subRoom.findMany({
      include: {
        listing: { include: { owner: { select: { fullName: true, email: true, phone: true } } } },
        roomMembers: { select: { status: true, isPermanent: true } }
      },
      orderBy: { createdAt: "desc" }
    });
    return res.json({
      items: rooms.map((room) => ({
        id: room.id,
        flatName: room.name || room.roomName,
        propertyTitle: room.listing.title,
        address: room.listing.address,
        city: room.listing.city,
        pincode: room.listing.pincode,
        landlordName: room.listing.owner.fullName,
        landlordEmail: room.listing.owner.email,
        landlordPhone: room.listing.owner.phone,
        floor: room.floor,
        bhkSize: room.bhkSize,
        areaSqFt: room.areaSqFt,
        furnishing: room.furnishing,
        capacity: room.capacity,
        monthlyRent: decimal(room.monthlyRent),
        securityDeposit: decimal(room.securityDeposit),
        dailyLateFee: decimal(room.dailyLateFee),
        gracePeriodDays: room.gracePeriodDays,
        amenities: room.amenities,
        notes: room.notes,
        isPublishedToMarketplace: room.isPublishedToMarketplace,
        confirmedMembers: room.roomMembers.filter((member) => member.status === "APPROVED" && member.isPermanent).length,
        pendingRequests: room.roomMembers.filter((member) => member.status === "PENDING").length
      }))
    });
  }

  if (section === "members") {
    const members = await prisma.user.findMany({
      where: { roomMembers: { some: { status: "APPROVED", isPermanent: true } } },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        roomMembers: {
          where: { status: "APPROVED", isPermanent: true },
          include: {
            ledgerBills: { select: { status: true, totalAmount: true } },
            subRoom: {
              include: {
                listing: { include: { owner: { select: { fullName: true, email: true, phone: true } } } }
              }
            }
          },
          orderBy: { createdAt: "desc" }
        }
      },
      orderBy: { fullName: "asc" }
    });
    return res.json({
      items: members.map((member) => ({
        id: member.id,
        fullName: member.fullName,
        email: member.email,
        phone: member.phone,
        flats: member.roomMembers.map((roomMember) => ({
          role: roomMember.role,
          joinedAt: roomMember.joinedAt,
          flatName: roomMember.subRoom.name || roomMember.subRoom.roomName,
          propertyTitle: roomMember.subRoom.listing.title,
          address: roomMember.subRoom.listing.address,
          city: roomMember.subRoom.listing.city,
          floor: roomMember.subRoom.floor,
          bhkSize: roomMember.subRoom.bhkSize,
          areaSqFt: roomMember.subRoom.areaSqFt,
          furnishing: roomMember.subRoom.furnishing,
          monthlyRent: decimal(roomMember.subRoom.monthlyRent),
          landlord: roomMember.subRoom.listing.owner,
          totalPaid: roomMember.ledgerBills
            .filter((bill) => bill.status === "PAID")
            .reduce((sum, bill) => sum + decimal(bill.totalAmount), 0),
          pendingBillCount: roomMember.ledgerBills.filter((bill) => bill.status === "PENDING" || bill.status === "OVERDUE").length
        })),
        totalPaid: member.roomMembers.flatMap((roomMember) => roomMember.ledgerBills)
          .filter((bill) => bill.status === "PAID")
          .reduce((sum, bill) => sum + decimal(bill.totalAmount), 0),
        pendingBillCount: member.roomMembers.flatMap((roomMember) => roomMember.ledgerBills)
          .filter((bill) => bill.status === "PENDING" || bill.status === "OVERDUE").length
      }))
    });
  }

  if (section === "tenants") {
    const tenants = await prisma.user.findMany({
      where: { accountType: "TENANT" },
      select: {
        id: true,
        fullName: true,
        username: true,
        email: true,
        phone: true,
        kycStatus: true,
        createdAt: true,
        memberships: {
          select: {
            role: true,
            status: true,
            joinedAt: true,
            listing: {
              select: {
                title: true,
                address: true,
                city: true,
                pincode: true,
                owner: { select: { fullName: true, email: true, phone: true } }
              }
            },
            subRoom: {
              select: {
                name: true,
                roomName: true,
                floor: true,
                bhkSize: true,
                areaSqFt: true,
                furnishing: true,
                capacity: true,
                monthlyRent: true,
                securityDeposit: true,
                dailyLateFee: true,
                gracePeriodDays: true,
                amenities: true,
                notes: true,
                isPublishedToMarketplace: true
              }
            }
          }
        }
      },
      orderBy: { fullName: "asc" }
    });
    return res.json({
      items: tenants.map((tenant) => ({
        ...tenant,
        memberships: tenant.memberships.map((membership) => ({
          role: membership.role,
          status: membership.status,
          joinedAt: membership.joinedAt,
          propertyTitle: membership.listing.title,
          address: membership.listing.address,
          city: membership.listing.city,
          pincode: membership.listing.pincode,
          landlord: membership.listing.owner,
          flat: membership.subRoom ? {
            name: membership.subRoom.name || membership.subRoom.roomName,
            floor: membership.subRoom.floor,
            bhkSize: membership.subRoom.bhkSize,
            areaSqFt: membership.subRoom.areaSqFt,
            furnishing: membership.subRoom.furnishing,
            capacity: membership.subRoom.capacity,
            monthlyRent: decimal(membership.subRoom.monthlyRent),
            securityDeposit: decimal(membership.subRoom.securityDeposit),
            dailyLateFee: decimal(membership.subRoom.dailyLateFee),
            gracePeriodDays: membership.subRoom.gracePeriodDays,
            amenities: membership.subRoom.amenities,
            notes: membership.subRoom.notes,
            isPublishedToMarketplace: membership.subRoom.isPublishedToMarketplace
          } : null
        }))
      }))
    });
  }

  const bills = await prisma.paymentLedgerBill.findMany({
    where: section === "paid" ? { status: "PAID" } : { status: { in: ["PENDING", "OVERDUE"] } },
    include: {
      member: { include: { user: { select: { fullName: true, email: true } } } },
      subRoom: { include: { listing: { include: { owner: { select: { fullName: true } } } } } }
    },
    orderBy: section === "paid" ? [{ paidAt: "desc" }, { createdAt: "desc" }] : [{ dueDate: "asc" }, { createdAt: "desc" }]
  });
  res.json({
    items: bills.map((bill) => ({
      id: bill.id,
      billType: bill.billType,
      billingMonth: bill.billingMonth,
      status: bill.status,
      baseAmount: decimal(bill.baseAmount),
      lateFeeAccrued: decimal(bill.lateFeeAccrued),
      totalAmount: decimal(bill.totalAmount),
      dueDate: bill.dueDate,
      paidAt: bill.paidAt,
      receiptRef: bill.receiptRef,
      memberName: bill.member.user.fullName,
      memberEmail: bill.member.user.email,
      flatName: bill.subRoom.name || bill.subRoom.roomName,
      propertyTitle: bill.subRoom.listing.title,
      address: bill.subRoom.listing.address,
      city: bill.subRoom.listing.city,
      landlordName: bill.subRoom.listing.owner.fullName
    }))
  });
});

router.get("/admin/kyc-requests/:userId/document", requireAuth, requireRole("ADMIN"), async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.params.userId },
    select: { kycDocImageUrl: true }
  });
  if (!user?.kycDocImageUrl) return res.status(404).json({ error: "KYC document not found" });
  res.sendFile(path.join(privateUploadDir, path.basename(user.kycDocImageUrl)));
});

router.patch("/admin/kyc-requests/:userId", requireAuth, requireRole("ADMIN"), async (req, res) => {
  const action = String(req.body.action || "").toUpperCase();
  if (!["APPROVE", "REJECT"].includes(action)) {
    return res.status(400).json({ error: "Use APPROVE or REJECT" });
  }
  const user = await prisma.user.findUnique({ where: { id: req.params.userId } });
  if (!user || user.kycStatus !== "PENDING") {
    return res.status(404).json({ error: "Pending KYC request not found" });
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { kycStatus: action === "APPROVE" ? "VERIFIED" : "REJECTED" }
  });
  res.json({ user: await userContext(updated) });
});

router.post("/admin/run-late-fees", requireAuth, async (req, res, next) => {
  const isAdmin = req.user.accountType === "ADMIN";
  const isDevelopmentLandlord = process.env.NODE_ENV !== "production" &&
    (req.user.accountType === "LANDLORD" || await prisma.listing.findFirst({ where: { ownerId: req.user.id }, select: { id: true } }));
  if (!isAdmin && !isDevelopmentLandlord) {
    return res.status(403).json({ error: "Only an administrator or development landlord can run late-fee accrual" });
  }
  const flatId = typeof req.body?.flatId === "string" ? req.body.flatId : undefined;
  if (!isAdmin && !flatId) {
    return res.status(403).json({ error: "Development landlords must specify their own flatId" });
  }
  if (flatId && !isAdmin) {
    const flat = await prisma.subRoom.findUnique({
      where: { id: flatId },
      include: { listing: { select: { ownerId: true } } }
    });
    if (!flat || flat.listing.ownerId !== req.user.id) return res.status(403).json({ error: "You can only trigger fees for your own flat" });
  }
  try {
    res.json(await applyLateFees({ flatId }));
  } catch (error) {
    next(error);
  }
});

function publicFlatCard(flat) {
  return {
    id: flat.id,
    propertyTitle: flat.listing.title,
    flatName: flat.name || flat.roomName,
    city: flat.listing.city,
    address: flat.listing.address,
    floor: flat.floor,
    bhkSize: flat.bhkSize,
    furnishing: flat.furnishing,
    areaSqFt: flat.areaSqFt,
    monthlyRent: decimal(flat.monthlyRent),
    securityDeposit: decimal(flat.securityDeposit),
    dailyLateFee: decimal(flat.dailyLateFee),
    gracePeriodDays: flat.gracePeriodDays,
    amenities: Array.isArray(flat.amenities) ? flat.amenities : [],
    landlordName: flat.listing.owner.fullName,
    landlordVerified: flat.listing.owner.kycStatus === "VERIFIED",
    notes: flat.notes
  };
}

router.get("/marketplace/listings", async (req, res) => {
  const search = String(req.query.search || "").trim();
  const city = String(req.query.city || req.query.location || "").trim();
  const bhkSize = String(req.query.bhkSize || req.query.category || "").trim();
  const furnishing = String(req.query.furnishing || "").trim();
  const maxRent = req.query.maxRent === undefined || req.query.maxRent === "" ? undefined : Number(req.query.maxRent);
  if (maxRent !== undefined && (!Number.isFinite(maxRent) || maxRent < 0)) {
    return res.status(400).json({ error: "Maximum rent must be a non-negative number" });
  }
  const normalizedBhk = bhkSize.toLowerCase().includes("shared") ? "Shared" : bhkSize;
  const listings = await prisma.subRoom.findMany({
    where: {
      isPublishedToMarketplace: true,
      listing: {
        isPublicListed: true,
        ...(city ? { city: { contains: city, mode: "insensitive" } } : {})
      },
      ...(normalizedBhk && normalizedBhk !== "All" ? { bhkSize: normalizedBhk } : {}),
      ...(furnishing && furnishing !== "All" ? { furnishing: { equals: furnishing, mode: "insensitive" } } : {}),
      ...(maxRent !== undefined ? { monthlyRent: { lte: maxRent } } : {}),
      ...(search ? {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { roomName: { contains: search, mode: "insensitive" } },
          { notes: { contains: search, mode: "insensitive" } },
          { listing: { title: { contains: search, mode: "insensitive" } } },
          { listing: { address: { contains: search, mode: "insensitive" } } },
          { listing: { city: { contains: search, mode: "insensitive" } } }
        ]
      } : {})
    },
    include: { listing: { include: { owner: { select: { fullName: true, kycStatus: true } } } } },
    orderBy: { createdAt: "desc" }
  });
  res.json({ listings: listings.map(publicFlatCard) });
});

router.get("/marketplace/flats/:id", async (req, res) => {
  const flat = await prisma.subRoom.findFirst({
    where: {
      id: req.params.id,
      isPublishedToMarketplace: true,
      listing: { isPublicListed: true }
    },
    include: { listing: { include: { owner: { select: { fullName: true, kycStatus: true } } } } }
  });
  if (!flat) return res.status(404).json({ error: "Listing not found" });
  res.json({ listing: publicFlatCard(flat) });
});

router.get("/marketplace/listings/:id", async (req, res) => {
  const listing = await prisma.listing.findFirst({
    where: { id: req.params.id, isPublicListed: true },
    select: {
      id: true, title: true, description: true, city: true, address: true, pincode: true,
      owner: { select: { fullName: true } }
    }
  });
  if (!listing) return res.status(404).json({ error: "Listing not found" });
  res.json({ listing });
});

router.post("/listings", requireAuth, requireVerified, async (req, res) => {
  const schema = z.object({
    title: z.string().min(3),
    description: z.string().min(10),
    category: z.enum(["FLAT_HOUSE", "PG_HOSTEL", "VEHICLE", "CAMERA_GEAR", "TURF_SPACE", "OTHER_ASSET"]),
    city: z.string().min(2),
    pincode: z.string().min(4),
    address: z.string().min(5),
    totalMonthlyRent: z.number().positive(),
    securityDeposit: z.number().nonnegative()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  const inviteCode = `RNT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const listing = await prisma.listing.create({
    data: { ...parsed.data, ownerId: req.user.id, inviteCode }
  });
  res.status(201).json({ listing: listingJson(listing) });
});

router.post("/listings/join", requireAuth, requireVerified, async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { inviteCode: req.body.inviteCode } });
  if (!listing) return res.status(404).json({ error: "Invalid invite code" });
  const existing = await prisma.membership.findUnique({ where: { userId_listingId: { userId: req.user.id, listingId: listing.id } } });
  if (existing) return res.status(409).json({ error: "Join request already exists" });
  const membership = await prisma.membership.create({
    data: { userId: req.user.id, listingId: listing.id, status: "PENDING", role: "TENANT" }
  });
  res.status(201).json({ membership });
});

router.get("/listings/:id/requests", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const requests = await prisma.membership.findMany({
    where: { listingId: req.params.id, status: "PENDING" },
    include: { user: true }
  });
  res.json({ requests });
});

router.patch("/listings/:id/members/:memberId/approve", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const membership = await prisma.membership.update({
    where: { id: req.params.memberId },
    data: { status: "APPROVED", subRoomId: req.body.subRoomId || null }
  });
  res.json({ membership });
});

router.patch("/listings/:id/settings", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const listing = await prisma.listing.update({
    where: { id: req.params.id },
    data: {
      ...(req.body.dailyLateFeeAmount !== undefined ? { dailyLateFeeAmount: Number(req.body.dailyLateFeeAmount) } : {}),
      ...(req.body.electricityRate !== undefined ? { electricityRate: Number(req.body.electricityRate) } : {}),
      ...(req.body.dueDayOfMonth !== undefined ? { dueDayOfMonth: Number(req.body.dueDayOfMonth) } : {})
    }
  });
  res.json({ listing: listingJson(listing) });
});

router.post("/listings/:id/dummy-meter", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) return res.status(404).json({ error: "Listing not found" });
  const currentReading = Number(req.body.currentReading);
  const latest = await prisma.dummyMeterReading.findFirst({ where: { listingId: listing.id }, orderBy: { recordedAt: "desc" } });
  const previousReading = latest ? decimal(latest.currentReading) : 0;
  const unitsConsumed = currentReading - previousReading;
  if (!Number.isFinite(unitsConsumed) || unitsConsumed < 0) return res.status(400).json({ error: "Current reading must not decrease" });
  const month = new Date().toISOString().slice(0, 7);
  const calculatedCost = unitsConsumed * decimal(listing.electricityRate);
  const result = await prisma.$transaction(async (tx) => {
    await tx.dummyMeterReading.create({
      data: {
        listingId: listing.id,
        previousReading,
        currentReading,
        unitsConsumed,
        ratePerUnit: listing.electricityRate,
        calculatedCost,
        billingMonth: month,
        sourceType: "MANUAL"
      }
    });
    const bill = await tx.monthlyMasterBill.findUnique({ where: { listingId_billingMonth: { listingId: listing.id, billingMonth: month } } });
    if (!bill) return null;
    const updated = await tx.monthlyMasterBill.update({
      where: { id: bill.id },
      data: {
        electricityUnits: unitsConsumed,
        electricityAmount: calculatedCost,
        expectedTotalAmount: decimal(bill.fixedRentAmount) + calculatedCost
      }
    });
    for (const splitBill of await tx.splitBill.findMany({ where: { masterBillId: bill.id } })) {
      if (splitBill.status !== "PAID_LOCKED") {
        const utilityShare = await tx.membership.findFirst({ where: { userId: splitBill.tenantId, listingId: listing.id } });
        const utilityAmount = calculatedCost * decimal(utilityShare?.utilitySharePct) / 100;
        await tx.splitBill.update({
          where: { id: splitBill.id },
          data: {
            utilityShareAmount: utilityAmount,
            totalPayable: decimal(splitBill.rentShareAmount) + utilityAmount + decimal(splitBill.lateFeeAccrued)
          }
        });
      }
    }
    return updated;
  });
  res.json({ unitsConsumed, calculatedCost, bill: result });
});

router.post("/listings/:id/configure-splits", requireAuth, requireRole("FLAT_ADMIN"), async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) return res.status(404).json({ error: "Listing not found" });
  if (listing.isSplitConfigured) return res.status(409).json({ error: "Split configuration is already locked" });
  const approved = await prisma.membership.findMany({ where: { listingId: listing.id, status: "APPROVED" } });
  const rentTotal = approved.reduce((sum, member) => sum + Number(req.body.rentShares?.[member.userId] || 0), 0);
  const utilityTotal = approved.reduce((sum, member) => sum + Number(req.body.utilityShares?.[member.userId] || 0), 0);
  if (rentTotal !== 100 || utilityTotal !== 100) return res.status(400).json({ error: "Rent and utility shares must both total 100%" });

  await prisma.$transaction(async (tx) => {
    for (const member of approved) {
      await tx.membership.update({
        where: { id: member.id },
        data: {
          rentSharePct: Number(req.body.rentShares[member.userId]),
          utilitySharePct: Number(req.body.utilityShares[member.userId])
        }
      });
    }
    await tx.listing.update({ where: { id: listing.id }, data: { isSplitConfigured: true } });
  });
  res.json({ configured: true });
});

router.get("/landlord/dashboard", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const listings = await prisma.listing.findMany({
    where: { ownerId: req.user.id },
    include: {
      memberships: { include: { user: true } },
      monthlyBills: { include: { splitBills: true } },
      meterReadings: { orderBy: { recordedAt: "desc" }, take: 1 }
    }
  });
  const data = listings.map((listing) => {
    const bill = listing.monthlyBills[0];
    return {
      listing: listingJson(listing),
      fixedRent: decimal(listing.totalMonthlyRent),
      liveUnits: decimal(listing.meterReadings[0]?.unitsConsumed),
      liveElectricity: decimal(listing.meterReadings[0]?.calculatedCost),
      expectedTotal: decimal(bill?.expectedTotalAmount),
      escrowCollected: decimal(bill?.escrowCollected),
      paidCount: bill?.splitBills.filter((item) => item.status === "PAID_LOCKED").length || 0,
      tenantCount: bill?.splitBills.length || 0,
      status: bill?.status || "UNPAID",
      requests: listing.memberships.filter((item) => item.status === "PENDING"),
      approvedMembers: listing.memberships
        .filter((item) => item.status === "APPROVED")
        .map((item) => ({
          id: item.userId,
          fullName: item.user.fullName,
          subRoomId: item.subRoomId,
          role: item.role
        }))
    };
  });
  res.json({ listings: data });
});

router.get("/tenant/dashboard", requireAuth, requireVerified, async (req, res) => {
  const memberships = await prisma.membership.findMany({
    where: { userId: req.user.id, status: "APPROVED" },
    include: { listing: { include: { meterReadings: { orderBy: { recordedAt: "desc" }, take: 1 }, monthlyBills: { include: { splitBills: true } } } } }
  });
  const dashboards = memberships.map((membership) => {
    const listing = membership.listing;
    const bill = listing.monthlyBills[0];
    const splitBill = bill?.splitBills.find((item) => item.tenantId === req.user.id);
    return {
      listing: listingJson(listing),
      fixedRentShare: decimal(splitBill?.rentShareAmount),
      utilitySharePct: decimal(membership.utilitySharePct),
      utilityShareAmount: decimal(splitBill?.utilityShareAmount),
      liveUnits: decimal(listing.meterReadings[0]?.unitsConsumed),
      dueDate: bill?.dueDate,
      totalPayable: decimal(splitBill?.totalPayable),
      lateFeeAccrued: decimal(splitBill?.lateFeeAccrued),
      status: splitBill?.status || "PENDING",
      splitBillId: splitBill?.id || null
    };
  });
  res.json({ dashboards });
});

router.post("/bills/split/:splitBillId/pay", requireAuth, requireVerified, async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const splitBill = await tx.splitBill.findUnique({
        where: { id: req.params.splitBillId },
        include: { masterBill: { include: { listing: true, splitBills: true } } }
      });
      if (!splitBill) throw Object.assign(new Error("Split bill not found"), { status: 404 });
      if (splitBill.tenantId !== req.user.id) throw Object.assign(new Error("This split bill belongs to another tenant"), { status: 403 });
      if (splitBill.status === "PAID_LOCKED") throw Object.assign(new Error("Payment is already locked"), { status: 409 });
      const baseAmount = decimal(splitBill.rentShareAmount) + decimal(splitBill.utilityShareAmount);
      const lateFeeAmount = decimal(splitBill.lateFeeAccrued);
      const paidAt = new Date();
      const paymentRef = `SIM-${paidAt.getTime()}-${req.user.id.slice(0, 8)}`;
      await tx.splitBill.update({ where: { id: splitBill.id }, data: { status: "PAID_LOCKED", paidAt, paymentRef } });
      await tx.escrowTransaction.create({ data: { masterBillId: splitBill.masterBillId, userId: req.user.id, type: "TENANT_DEPOSIT_TO_ESCROW", amount: baseAmount + lateFeeAmount, referenceId: paymentRef } });
      const masterBill = await tx.monthlyMasterBill.update({ where: { id: splitBill.masterBillId }, data: { escrowCollected: decimal(splitBill.masterBill.escrowCollected) + baseAmount + lateFeeAmount } });
      const splitBills = await tx.splitBill.findMany({ where: { masterBillId: masterBill.id } });
      let disbursed = false;
      let finalMasterBill = masterBill;
      if (splitBills.length > 0 && splitBills.every((item) => item.status === "PAID_LOCKED") && decimal(masterBill.escrowCollected) >= decimal(masterBill.expectedTotalAmount)) {
        finalMasterBill = await tx.monthlyMasterBill.update({ where: { id: masterBill.id }, data: { status: "PAID", disbursedToLandlord: true, disbursedAt: paidAt } });
        await tx.escrowTransaction.create({ data: { masterBillId: masterBill.id, type: "AUTO_DISBURSE_TO_LANDLORD", amount: masterBill.escrowCollected, referenceId: `DISB-${paidAt.getTime()}` } });
        disbursed = true;
      }
      return { paymentRef, paidAt, disbursed, masterBill: finalMasterBill };
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.get("/landlord/dashboard-summary", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const properties = await prisma.listing.findMany({
    where: { ownerId: req.user.id },
    include: { subRooms: { include: { roomMembers: true, ledgerBills: true } } }
  });
  const rooms = properties.flatMap((property) => property.subRooms);
  const members = rooms.flatMap((room) => room.roomMembers);
  const bills = rooms.flatMap((room) => room.ledgerBills);
  const paid = bills.filter((bill) => bill.status === "PAID");
  const pending = bills.filter((bill) => bill.status !== "PAID");
  res.json({
    totalRoomsCreated: rooms.length,
    totalConfirmedMembers: new Set(
      members.filter((member) => member.status === "APPROVED" && member.isPermanent).map((member) => member.userId)
    ).size,
    totalPaidBills: { count: paid.length, amount: paid.reduce((sum, bill) => sum + decimal(bill.amount), 0) },
    totalPendingBills: { count: pending.length, amount: pending.reduce((sum, bill) => sum + decimal(bill.amount), 0) }
  });
});

router.post("/landlord/properties", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const schema = z.object({
    title: z.string().min(2),
    address: z.string().min(3),
    city: z.string().min(2).optional().default("Prayagraj"),
    pincode: z.string().optional().default(""),
    description: z.string().optional().default(""),
    totalFloors: z.coerce.number().int().positive().optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  const property = await prisma.listing.create({
    data: {
      ownerId: req.user.id,
      title: parsed.data.title,
      description: parsed.data.description,
      category: "FLAT_HOUSE",
      city: parsed.data.city,
      pincode: parsed.data.pincode,
      address: parsed.data.address,
      inviteCode: `PROP-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      totalFloors: parsed.data.totalFloors || null,
      totalMonthlyRent: 0,
      securityDeposit: 0
    }
  });
  res.status(201).json({ property: listingJson(property) });
});

async function uniqueRoomCode() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = `RNT-${String(Math.floor(1000 + Math.random() * 9000))}`;
    if (!(await prisma.subRoom.findUnique({ where: { roomCode: code } }))) return code;
  }
  throw new Error("Could not generate a unique room code");
}

router.post("/landlord/rooms", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const schema = z.object({
    propertyId: z.string().optional(),
    name: z.string().trim().min(1),
    floor: z.string().min(1),
    bhkSize: z.string().min(1),
    areaSqFt: z.coerce.number().int().positive().optional(),
    furnishing: z.string().optional(),
    monthlyRent: z.coerce.number().positive(),
    securityDeposit: z.coerce.number().nonnegative().optional(),
    meterNumber: z.string().optional(),
    amenities: z.array(z.string()).optional(),
    notes: z.string().optional(),
    dailyLateFee: z.coerce.number().nonnegative().optional().default(0),
    gracePeriodDays: z.coerce.number().int().nonnegative().optional().default(0),
    isPublishedToMarketplace: z.coerce.boolean().optional().default(true)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  let property = parsed.data.propertyId
    ? await prisma.listing.findFirst({ where: { id: parsed.data.propertyId, ownerId: req.user.id } })
    : await prisma.listing.findFirst({ where: { ownerId: req.user.id }, orderBy: { createdAt: "asc" } });
  if (!property) {
    property = await prisma.listing.create({
      data: {
        ownerId: req.user.id,
        title: "My Properties",
        description: "Default property group",
        category: "FLAT_HOUSE",
        city: "Prayagraj",
        pincode: "",
        address: "Address pending",
        inviteCode: `PROP-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        totalMonthlyRent: 0,
        securityDeposit: 0
      }
    });
  }
  const duplicate = await prisma.subRoom.findFirst({
    where: {
      listingId: property.id,
      floor: parsed.data.floor,
      name: { equals: parsed.data.name, mode: "insensitive" }
    },
    select: { id: true }
  });
  if (duplicate) {
    return res.status(409).json({ error: "A flat with this name already exists on this floor in the selected property." });
  }
  const room = await prisma.subRoom.create({
    data: {
      listingId: property.id,
      roomName: parsed.data.name,
      name: parsed.data.name,
      roomCode: await uniqueRoomCode(),
      floor: parsed.data.floor,
      bhkSize: parsed.data.bhkSize,
      areaSqFt: parsed.data.areaSqFt || null,
      furnishing: parsed.data.furnishing || null,
      monthlyRent: parsed.data.monthlyRent,
      securityDeposit: parsed.data.securityDeposit || 0,
      meterNumber: parsed.data.meterNumber || null,
      amenities: parsed.data.amenities || [],
      notes: parsed.data.notes || null,
      dailyLateFee: parsed.data.dailyLateFee,
      gracePeriodDays: parsed.data.gracePeriodDays,
      isPublishedToMarketplace: parsed.data.isPublishedToMarketplace,
      capacity: 10,
      utilitySharePct: 33.33
    }
  });
  res.status(201).json({ room });
});

router.patch("/landlord/rooms/:roomId", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const schema = z.object({
    name: z.string().min(1).optional(),
    floor: z.string().min(1).optional(),
    bhkSize: z.string().min(1).optional(),
    areaSqFt: z.coerce.number().int().positive().nullable().optional(),
    furnishing: z.string().nullable().optional(),
    monthlyRent: z.coerce.number().positive().optional(),
    securityDeposit: z.coerce.number().nonnegative().optional(),
    meterNumber: z.string().nullable().optional(),
    amenities: z.array(z.string()).optional(),
    notes: z.string().nullable().optional(),
    dailyLateFee: z.coerce.number().nonnegative().optional(),
    gracePeriodDays: z.coerce.number().int().nonnegative().optional(),
    isPublishedToMarketplace: z.boolean().optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  if (!Object.keys(parsed.data).length) return res.status(400).json({ error: "Provide at least one flat field to update" });
  const current = await prisma.subRoom.findUnique({
    where: { id: req.params.roomId },
    include: { listing: { select: { ownerId: true } } }
  });
  if (!current || current.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
  const { name, ...fields } = parsed.data;
  const room = await prisma.subRoom.update({
    where: { id: current.id },
    data: {
      ...fields,
      ...(name !== undefined ? { name, roomName: name } : {})
    }
  });
  res.json({ room });
});

router.get("/landlord/rooms", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const properties = await prisma.listing.findMany({
    where: { ownerId: req.user.id },
    include: { subRooms: { include: { roomMembers: true, ledgerBills: true }, orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "asc" }
  });
  res.json({
    properties: properties.map((property) => ({
      id: property.id,
      title: property.title,
      address: property.address,
      city: property.city,
      totalFloors: property.totalFloors,
      totalFlats: property.subRooms.length,
      totalMembers: new Set(property.subRooms.flatMap((room) =>
        room.roomMembers
          .filter((member) => member.status === "APPROVED" && member.isPermanent)
          .map((member) => member.userId)
      )).size,
      flats: property.subRooms.map((room) => ({
        id: room.id,
        name: room.name || room.roomName,
        floor: room.floor,
        bhkSize: room.bhkSize,
        areaSqFt: room.areaSqFt,
        furnishing: room.furnishing,
        monthlyRent: decimal(room.monthlyRent),
        securityDeposit: decimal(room.securityDeposit),
        dailyLateFee: decimal(room.dailyLateFee),
        gracePeriodDays: room.gracePeriodDays,
        isPublishedToMarketplace: room.isPublishedToMarketplace,
        meterNumber: room.meterNumber,
        roomCode: room.roomCode,
        amenities: room.amenities,
        pendingRequests: room.roomMembers.filter((member) => member.status === "PENDING").length,
        confirmedMembers: room.roomMembers.filter((member) => member.status === "APPROVED" && member.isPermanent).length,
        pendingBills: room.ledgerBills.filter((bill) => bill.status !== "PAID").length
      }))
    }))
  });
});

router.get("/landlord/flats/:flatId/members", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const flat = await prisma.subRoom.findUnique({ where: { id: req.params.flatId }, include: { listing: true, roomMembers: { include: { user: true, ledgerBills: true }, orderBy: { createdAt: "asc" } } } });
  if (!flat || flat.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
  const latestMeterReading = await prisma.dummyMeterReading.findFirst({
    where: { subRoomId: flat.id },
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
  });
  res.json({
    flat: {
      id: flat.id, name: flat.name || flat.roomName, floor: flat.floor, bhkSize: flat.bhkSize,
      propertyId: flat.listingId, furnishing: flat.furnishing, monthlyRent: decimal(flat.monthlyRent), roomCode: flat.roomCode,
      meterNumber: flat.meterNumber, amenities: flat.amenities, areaSqFt: flat.areaSqFt,
      securityDeposit: decimal(flat.securityDeposit), notes: flat.notes,
      dailyLateFee: decimal(flat.dailyLateFee), gracePeriodDays: flat.gracePeriodDays,
      isPublishedToMarketplace: flat.isPublishedToMarketplace,
      electricityRate: decimal(flat.listing.electricityRate),
      latestMeterReading: latestMeterReading ? {
        currentReading: decimal(latestMeterReading.currentReading),
        billingMonth: latestMeterReading.billingMonth,
        recordedAt: latestMeterReading.recordedAt
      } : null
    },
    pendingRequests: flat.roomMembers.filter((member) => member.status === "PENDING").map((member) => ({
      id: member.id, userId: member.userId, fullName: member.user.fullName, email: member.user.email, phone: member.user.phone, requestedAt: member.createdAt
    })),
    confirmedMembers: flat.roomMembers.filter((member) => member.status === "APPROVED" && member.isPermanent).map((member) => ({
      id: member.id, userId: member.userId, fullName: member.user.fullName, email: member.user.email, phone: member.user.phone, joinedAt: member.joinedAt,
      role: member.role,
      rentSharePercent: member.rentSharePercent === null ? null : decimal(member.rentSharePercent),
      utilitySharePercent: member.utilitySharePercent === null ? null : decimal(member.utilitySharePercent),
      totalPaid: member.ledgerBills.filter((bill) => bill.status === "PAID").reduce((sum, bill) => sum + decimal(bill.totalAmount), 0),
      pendingBillCount: member.ledgerBills.filter((bill) => bill.status !== "PAID").length
    }))
  });
});

router.patch("/landlord/flats/:flatId/members/:memberId/role", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const role = String(req.body.role || "").toUpperCase();
  if (!["TENANT", "FLAT_ADMIN"].includes(role)) return res.status(400).json({ error: "Choose TENANT or FLAT_ADMIN" });
  const member = await prisma.roomMember.findFirst({
    where: { id: req.params.memberId, subRoomId: req.params.flatId, status: "APPROVED", isPermanent: true },
    include: { subRoom: { include: { listing: { select: { ownerId: true } } } } }
  });
  if (!member || member.subRoom.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Permanent flat member not found" });
  const updated = await prisma.roomMember.update({ where: { id: member.id }, data: { role } });
  res.json({ member: { id: updated.id, role: updated.role } });
});

router.get("/flat-admin/flats", requireAuth, requireRole("LANDLORD", "FLAT_ADMIN"), async (req, res) => {
  const [ownedRooms, assignedRooms, legacyMemberships] = await Promise.all([
    prisma.subRoom.findMany({
      where: { listing: { ownerId: req.user.id } },
      select: { id: true }
    }),
    prisma.subRoom.findMany({
      where: {
        roomMembers: {
          some: { userId: req.user.id, status: "APPROVED", isPermanent: true, role: "FLAT_ADMIN" }
        }
      },
      select: { id: true }
    }),
    prisma.membership.findMany({
      where: { userId: req.user.id, status: "APPROVED", role: "FLAT_ADMIN" },
      select: { listingId: true, subRoomId: true }
    })
  ]);
  const legacyRooms = legacyMemberships.length ? await prisma.subRoom.findMany({
    where: {
      OR: [
        { id: { in: legacyMemberships.map((member) => member.subRoomId).filter(Boolean) } },
        { listingId: { in: legacyMemberships.map((member) => member.listingId) } }
      ]
    },
    select: { id: true }
  }) : [];
  const flatIds = [...new Set([...ownedRooms, ...assignedRooms, ...legacyRooms].map((room) => room.id))];
  const flats = flatIds.length ? await prisma.subRoom.findMany({
    where: { id: { in: flatIds } },
    include: {
      listing: { select: { title: true, address: true, ownerId: true } },
      roomMembers: {
        where: { status: "APPROVED", isPermanent: true },
        include: { user: { select: { id: true, fullName: true } } },
        orderBy: { createdAt: "asc" }
      }
    },
    orderBy: [{ listing: { title: "asc" } }, { createdAt: "asc" }]
  }) : [];
  res.json({
    flats: flats.map((flat) => ({
      id: flat.id,
      name: flat.name || flat.roomName,
      floor: flat.floor,
      bhkSize: flat.bhkSize,
      monthlyRent: decimal(flat.monthlyRent),
      propertyTitle: flat.listing.title,
      members: flat.roomMembers.map((member) => ({
        id: member.id,
        userId: member.userId,
        fullName: member.user.fullName,
        role: member.role,
        rentSharePercent: member.rentSharePercent === null ? null : decimal(member.rentSharePercent),
        utilitySharePercent: member.utilitySharePercent === null ? null : decimal(member.utilitySharePercent)
      }))
    }))
  });
});

router.post("/landlord/flats/:flatId/splits", requireAuth, requireRole("LANDLORD", "FLAT_ADMIN"), async (req, res) => {
  const schema = z.object({
    rentShares: z.record(z.string(), z.coerce.number().min(0).max(100)),
    utilityShares: z.record(z.string(), z.coerce.number().min(0).max(100))
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  const flat = await prisma.subRoom.findUnique({
    where: { id: req.params.flatId },
    include: { listing: { select: { ownerId: true } } }
  });
  if (!flat) return res.status(404).json({ error: "Flat not found" });

  const [roomAdmin, legacyAdmin] = await Promise.all([
    prisma.roomMember.findFirst({
      where: { subRoomId: flat.id, userId: req.user.id, status: "APPROVED", isPermanent: true, role: "FLAT_ADMIN" },
      select: { id: true }
    }),
    prisma.membership.findFirst({
      where: {
        listingId: flat.listingId,
        userId: req.user.id,
        status: "APPROVED",
        role: "FLAT_ADMIN",
        OR: [{ subRoomId: null }, { subRoomId: flat.id }]
      },
      select: { id: true }
    })
  ]);
  if (flat.listing.ownerId !== req.user.id && !roomAdmin && !legacyAdmin) {
    return res.status(403).json({ error: "Only the property landlord or assigned flat admin can configure splits" });
  }

  const members = await prisma.roomMember.findMany({
    where: { subRoomId: flat.id, status: "APPROVED", isPermanent: true },
    select: { id: true, userId: true }
  });
  if (!members.length) return res.status(400).json({ error: "Approve at least one permanent member before configuring splits" });
  const memberIds = new Set(members.map((member) => member.userId));
  const rentKeys = Object.keys(parsed.data.rentShares);
  const utilityKeys = Object.keys(parsed.data.utilityShares);
  const validKeys = (keys) => keys.length === memberIds.size && keys.every((key) => memberIds.has(key));
  const rentTotal = rentKeys.reduce((sum, userId) => sum + parsed.data.rentShares[userId], 0);
  const utilityTotal = utilityKeys.reduce((sum, userId) => sum + parsed.data.utilityShares[userId], 0);
  if (!validKeys(rentKeys) || !validKeys(utilityKeys) ||
    Math.round(rentTotal * 100) !== 10000 || Math.round(utilityTotal * 100) !== 10000) {
    return res.status(400).json({ error: "Provide every approved member's shares; rent and utility shares must each total 100%" });
  }

  await prisma.$transaction(members.map((member) => prisma.roomMember.update({
    where: { id: member.id },
    data: {
      rentSharePercent: parsed.data.rentShares[member.userId],
      utilitySharePercent: parsed.data.utilityShares[member.userId]
    }
  })));
  res.json({ configured: true, message: "Split rules saved for this flat" });
});

router.post("/landlord/flats/:flatId/meter-reading", requireAuth, requireRole("LANDLORD"), async (req, res, next) => {
  const schema = z.object({
    billingMonth: z.string().refine(validBillingMonth, "Billing month must use YYYY-MM format"),
    previousReading: z.coerce.number().nonnegative().optional(),
    currentReading: z.coerce.number().nonnegative(),
    ratePerUnit: z.coerce.number().nonnegative().optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

  try {
    const flat = await prisma.subRoom.findUnique({
      where: { id: req.params.flatId },
      include: {
        listing: true,
        roomMembers: { where: { status: "APPROVED", isPermanent: true }, include: { user: { select: { fullName: true } } } }
      }
    });
    if (!flat || flat.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
    if (!flat.roomMembers.length) return res.status(400).json({ error: "Approve at least one permanent member before entering a meter reading" });

    const latestMeterReading = await prisma.dummyMeterReading.findFirst({
      where: { subRoomId: flat.id },
      orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
    });
    const previousReading = parsed.data.previousReading ?? decimal(latestMeterReading?.currentReading);
    if (parsed.data.currentReading < previousReading) {
      return res.status(400).json({ error: "Current reading must be greater than or equal to previous reading" });
    }

    const ratePerUnit = parsed.data.ratePerUnit ?? decimal(flat.listing.electricityRate);
    const dueDate = parseDueDate(parsed.data.dueDate);
    const unitsConsumed = parsed.data.currentReading - previousReading;
    const totalElectricityAmount = Math.round((unitsConsumed * ratePerUnit + Number.EPSILON) * 100) / 100;
    const allocations = splitAmount(totalElectricityAmount, flat.roomMembers, "utilitySharePercent");

    const result = await prisma.$transaction(async (tx) => {
      const reading = await tx.dummyMeterReading.create({
        data: {
          listingId: flat.listingId,
          subRoomId: flat.id,
          previousReading,
          currentReading: parsed.data.currentReading,
          unitsConsumed,
          ratePerUnit,
          calculatedCost: totalElectricityAmount,
          billingMonth: parsed.data.billingMonth,
          sourceType: "MANUAL"
        }
      });

      const bills = [];
      for (const { member, amount } of allocations) {
        const key = {
          subRoomId: flat.id,
          memberId: member.id,
          billType: "ELECTRICITY",
          billingMonth: parsed.data.billingMonth
        };
        const existing = await tx.paymentLedgerBill.findUnique({
          where: { subRoomId_memberId_billType_billingMonth: key }
        });
        if (existing?.status === "PAID") {
          throw httpError(`${member.user.fullName}'s electricity bill for this month is already paid`, 409);
        }
        bills.push(await tx.paymentLedgerBill.upsert({
          where: { subRoomId_memberId_billType_billingMonth: key },
          create: {
            ...key,
            amount,
            baseAmount: amount,
            lateFeeAccrued: 0,
            totalAmount: amount,
            dueDate,
            status: "PENDING"
          },
          update: {
            amount: amount + decimal(existing?.lateFeeAccrued),
            baseAmount: amount,
            totalAmount: amount + decimal(existing?.lateFeeAccrued),
            dueDate,
            status: decimal(existing?.lateFeeAccrued) > 0 ? "OVERDUE" : "PENDING",
            paidAt: null,
            receiptRef: null
          }
        }));
      }

      return { reading, bills };
    });

    res.status(201).json({
      message: "Meter reading saved and electricity bills updated",
      reading: {
        id: result.reading.id,
        billingMonth: result.reading.billingMonth,
        previousReading: decimal(result.reading.previousReading),
        currentReading: decimal(result.reading.currentReading),
        unitsConsumed: decimal(result.reading.unitsConsumed),
        ratePerUnit: decimal(result.reading.ratePerUnit),
        totalElectricityAmount,
        dueDate
      },
      bills: result.bills.map((bill) => ({
        id: bill.id,
        memberId: bill.memberId,
        amount: decimal(bill.amount),
        baseAmount: decimal(bill.baseAmount),
        lateFeeAccrued: decimal(bill.lateFeeAccrued),
        totalAmount: decimal(bill.totalAmount),
        billType: bill.billType,
        status: bill.status
      }))
    });
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ error: "An electricity bill already exists for a member and this month" });
    next(error);
  }
});

router.post("/landlord/flats/:flatId/generate-bills", requireAuth, requireRole("LANDLORD"), async (req, res, next) => {
  const schema = z.object({
    billingMonth: z.string().refine(validBillingMonth, "Billing month must use YYYY-MM format"),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    waterAmount: z.coerce.number().nonnegative().optional().default(0),
    maintenanceAmount: z.coerce.number().nonnegative().optional().default(0)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

  try {
    const flat = await prisma.subRoom.findUnique({
      where: { id: req.params.flatId },
      include: { listing: true, roomMembers: { where: { status: "APPROVED", isPermanent: true } } }
    });
    if (!flat || flat.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
    if (!flat.roomMembers.length) return res.status(400).json({ error: "Approve at least one permanent member before generating bills" });

    const dueDate = parseDueDate(parsed.data.dueDate);
    const charges = [
      { billType: "RENT", amount: decimal(flat.monthlyRent), shareField: "rentSharePercent" },
      ...(parsed.data.waterAmount > 0 ? [{ billType: "WATER", amount: parsed.data.waterAmount, shareField: "utilitySharePercent" }] : []),
      ...(parsed.data.maintenanceAmount > 0 ? [{ billType: "MAINTENANCE", amount: parsed.data.maintenanceAmount, shareField: "utilitySharePercent" }] : [])
    ];
    const billRows = charges.flatMap((charge) =>
      splitAmount(charge.amount, flat.roomMembers, charge.shareField).map(({ member, amount }) => ({
        subRoomId: flat.id,
        memberId: member.id,
        billType: charge.billType,
        billingMonth: parsed.data.billingMonth,
        dueDate,
        amount,
        baseAmount: amount,
        lateFeeAccrued: 0,
        totalAmount: amount,
        status: "PENDING"
      }))
    );

    const existing = await prisma.paymentLedgerBill.findFirst({
      where: {
        subRoomId: flat.id,
        billingMonth: parsed.data.billingMonth,
        billType: { in: charges.map((charge) => charge.billType) }
      },
      select: { id: true, billType: true }
    });
    if (existing) return res.status(409).json({ error: `${existing.billType} bills already exist for this flat and month` });

    const bills = await prisma.$transaction(async (tx) => {
      for (const bill of billRows) {
        await tx.paymentLedgerBill.create({ data: bill });
      }
      return tx.paymentLedgerBill.findMany({
        where: { subRoomId: flat.id, billingMonth: parsed.data.billingMonth, billType: { in: charges.map((charge) => charge.billType) } },
        orderBy: [{ billType: "asc" }, { createdAt: "asc" }]
      });
    });

    res.status(201).json({
      message: "Monthly bills generated",
      bills: bills.map((bill) => ({
        id: bill.id,
        memberId: bill.memberId,
        billType: bill.billType,
        billingMonth: bill.billingMonth,
        amount: decimal(bill.amount),
        baseAmount: decimal(bill.baseAmount),
        lateFeeAccrued: decimal(bill.lateFeeAccrued),
        totalAmount: decimal(bill.totalAmount),
        status: bill.status,
        dueDate: bill.dueDate
      }))
    });
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ error: "Bills already exist for this flat and month" });
    next(error);
  }
});

router.patch("/landlord/memberships/:membershipId/decision", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const action = String(req.body.action || "").toUpperCase();
  if (!["APPROVE", "REJECT"].includes(action)) return res.status(400).json({ error: "Use APPROVE or REJECT" });
  const member = await prisma.roomMember.findUnique({ where: { id: req.params.membershipId }, include: { subRoom: { include: { listing: true } } } });
  if (!member || member.subRoom.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Membership not found" });
  const updated = await prisma.roomMember.update({
    where: { id: member.id },
    data: action === "APPROVE"
      ? { status: "APPROVED", isPermanent: true, joinedAt: new Date() }
      : { status: "REJECTED", isPermanent: false, joinedAt: null }
  });
  res.json({ membership: updated });
});

router.get("/landlord/flats/:flatId/members/:userId/bills", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const flat = await prisma.subRoom.findUnique({ where: { id: req.params.flatId }, include: { listing: true } });
  if (!flat || flat.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
  const member = await prisma.roomMember.findUnique({
    where: { subRoomId_userId: { subRoomId: req.params.flatId, userId: req.params.userId } },
    include: { user: true, ledgerBills: { orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }] } }
  });
  if (!member) return res.status(404).json({ error: "Member not found" });
  res.json({
    member: { id: member.id, userId: member.userId, fullName: member.user.fullName, email: member.user.email },
    paidBills: member.ledgerBills.filter((bill) => bill.status === "PAID").map((bill) => ({
      id: bill.id, date: bill.paidAt, month: bill.billingMonth, billType: bill.billType,
      amount: decimal(bill.totalAmount), baseAmount: decimal(bill.baseAmount),
      lateFeeAccrued: decimal(bill.lateFeeAccrued), receiptRef: bill.receiptRef, status: "PAID"
    })),
    pendingBills: member.ledgerBills.filter((bill) => bill.status !== "PAID").map((bill) => ({
      id: bill.id, month: bill.billingMonth, billType: bill.billType, amount: decimal(bill.totalAmount),
      baseAmount: decimal(bill.baseAmount), lateFeeAccrued: decimal(bill.lateFeeAccrued),
      dueDate: bill.dueDate, status: bill.status
    }))
  });
});

router.post("/tenant/bills/:billId/pay", requireAuth, requireVerified, async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const bill = await tx.paymentLedgerBill.findUnique({
        where: { id: req.params.billId },
        include: {
          member: true,
          subRoom: { include: { listing: true } }
        }
      });
      if (!bill) throw httpError("Bill not found", 404);
      if (bill.member.userId !== req.user.id) throw httpError("This bill belongs to another tenant", 403);
      if (bill.member.status !== "APPROVED" || !bill.member.isPermanent) {
        throw httpError("Only confirmed room members can pay bills", 403);
      }
      if (!["PENDING", "OVERDUE"].includes(bill.status)) {
        throw httpError("This bill is not currently payable", 409);
      }

      const paidAt = new Date();
      const receiptRef = `TXN-${bill.billingMonth.replace("-", "")}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
      const claimedBill = await tx.paymentLedgerBill.updateMany({
        where: { id: bill.id, status: { in: ["PENDING", "OVERDUE"] } },
        data: { status: "PAID", paidAt, receiptRef }
      });
      if (claimedBill.count !== 1) throw httpError("This bill has already been paid", 409);
      const updatedBill = await tx.paymentLedgerBill.findUnique({ where: { id: bill.id } });
      await tx.escrowTransaction.create({
        data: {
          ledgerBillId: bill.id,
          userId: req.user.id,
          subRoomId: bill.subRoomId,
          memberId: bill.memberId,
          type: "COLLECTED",
          amount: bill.totalAmount,
          referenceId: receiptRef
        }
      });

      const monthBills = await tx.paymentLedgerBill.findMany({
        where: { subRoomId: bill.subRoomId, billingMonth: bill.billingMonth },
        select: { totalAmount: true, status: true }
      });
      let disbursement = null;
      if (monthBills.length && monthBills.every((monthBill) => monthBill.status === "PAID")) {
        const payoutPrefix = `DISB-${bill.billingMonth}-`;
        disbursement = await tx.escrowTransaction.findFirst({
          where: {
            subRoomId: bill.subRoomId,
            type: "DISBURSED",
            referenceId: { startsWith: payoutPrefix }
          },
          select: { referenceId: true, amount: true }
        });
        if (!disbursement) {
          const amount = monthBills.reduce((sum, monthBill) => sum + decimal(monthBill.totalAmount), 0);
          const payout = await tx.escrowTransaction.create({
            data: {
              userId: bill.subRoom.listing.ownerId,
              subRoomId: bill.subRoomId,
              type: "DISBURSED",
              amount,
              referenceId: `${payoutPrefix}${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`
            }
          });
          disbursement = { referenceId: payout.referenceId, amount: payout.amount };
        }
      }

      return { bill: updatedBill, disbursement };
    });

    res.json({
      bill: {
        id: result.bill.id,
        status: result.bill.status,
        amount: decimal(result.bill.amount),
        baseAmount: decimal(result.bill.baseAmount),
        lateFeeAccrued: decimal(result.bill.lateFeeAccrued),
        totalAmount: decimal(result.bill.totalAmount),
        billType: result.bill.billType,
        billingMonth: result.bill.billingMonth,
        paidAt: result.bill.paidAt,
        receiptRef: result.bill.receiptRef
      },
      receiptRef: result.bill.receiptRef,
      disbursed: Boolean(result.disbursement),
      disbursementReference: result.disbursement?.referenceId || null
    });
  } catch (error) {
    next(error);
  }
});

router.get("/bills/:billId/receipt.pdf", requireAuth, async (req, res, next) => {
  try {
    const bill = await prisma.paymentLedgerBill.findUnique({
      where: { id: req.params.billId },
      include: {
        member: { include: { user: true } },
        subRoom: { include: { listing: { include: { owner: true } } } }
      }
    });
    if (!bill) return res.status(404).json({ error: "Bill not found" });
    const isPayingTenant = bill.member.userId === req.user.id;
    const isOwningLandlord = bill.subRoom.listing.ownerId === req.user.id;
    if (!isPayingTenant && !isOwningLandlord) {
      return res.status(403).json({ error: "You are not allowed to download this receipt" });
    }
    if (bill.status !== "PAID" || !bill.receiptRef) {
      return res.status(409).json({ error: "A receipt is available only after payment" });
    }

    const tenant = bill.member.user;
    const flat = bill.subRoom;
    const property = flat.listing;
    const lastFour = String(tenant.kycDocNumber || "").replace(/\D/g, "").slice(-4);
    const maskedKyc = lastFour ? `XXXX-XXXX-${lastFour.padStart(4, "X")}` : "Not provided";
    const formatAmount = (value) => `₹${decimal(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const paidAt = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "long",
      timeStyle: "short"
    }).format(bill.paidAt || bill.createdAt);
    const filename = `Rentify-Receipt-${bill.receiptRef.replace(/[^A-Z0-9-]/gi, "")}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    const document = new PDFDocument({ size: "A4", margin: 48, info: { Title: "Rentify Verified Payment & HRA Rent Receipt" } });
    document.pipe(res);
    document.font(receiptFontPath);
    document.fontSize(20).fillColor("#0f172a").text("Rentify Verified Payment & HRA Rent Receipt");
    document.moveDown(0.5).fontSize(10).fillColor("#334155")
      .text(`Receipt Reference: ${bill.receiptRef}`)
      .text(`Payment Date/Time (Asia/Kolkata): ${paidAt}`);
    document.moveDown().fontSize(13).fillColor("#0f172a").text("Tenant Details");
    document.fontSize(10).fillColor("#334155")
      .text(`Full Name: ${tenant.fullName}`)
      .text(`Email: ${tenant.email}`)
      .text(`Phone: ${tenant.phone}`)
      .text(`KYC ID: ${maskedKyc}`)
      .text(`Membership: ${bill.member.isPermanent ? "Permanent Member" : "Member"}`);
    document.moveDown().fontSize(13).fillColor("#0f172a").text("Landlord & Property Details");
    document.fontSize(10).fillColor("#334155")
      .text(`Landlord: ${property.owner.fullName}`)
      .text(`Property: ${property.title}`)
      .text(`Address: ${property.address}, ${property.city}`)
      .text(`Flat: ${flat.name || flat.roomName}`)
      .text(`Floor: ${flat.floor || "Not specified"} · Configuration: ${flat.bhkSize || "Not specified"}`);
    document.moveDown().fontSize(13).fillColor("#0f172a").text("Payment Details");
    document.fontSize(10).fillColor("#334155")
      .text(`Billing Month: ${bill.billingMonth}`)
      .text(`Bill Category: ${bill.billType}`)
      .text(`Base Amount: ${formatAmount(bill.baseAmount)}`)
      .text(`Late Fee: ${formatAmount(bill.lateFeeAccrued)}`)
      .text(`Total Paid: ${formatAmount(bill.totalAmount)}`)
      .text("Payment Mode: Simulated Escrow / UPI")
      .text("Status: PAID");
    document.moveDown(1.5).fontSize(9).fillColor("#475569")
      .text("HRA Declaration: This receipt records rent paid for the billing period shown above and may be retained with supporting records for an HRA claim, subject to applicable rules.")
      .moveDown(0.5)
      .text("Digital verification: Issued by Rentify from its payment ledger. The transaction reference above can be used to verify this simulated payment.");
    document.end();
  } catch (error) {
    next(error);
  }
});

router.post("/tenant/join-room", requireAuth, requireVerified, async (req, res) => {
  const roomCode = String(req.body.roomCode || "").trim().toUpperCase();
  if (!roomCode) return res.status(400).json({ error: "Room code is required" });
  const room = await prisma.subRoom.findUnique({ where: { roomCode } });
  if (!room) return res.status(404).json({ error: "Invalid room code" });
  const existing = await prisma.roomMember.findUnique({ where: { subRoomId_userId: { subRoomId: room.id, userId: req.user.id } } });
  if (existing?.status === "PENDING") return res.status(409).json({ error: "A pending request already exists for this room" });
  if (existing?.status === "APPROVED" && existing.isPermanent) return res.status(409).json({ error: "You are already a permanent member of this room" });
  if (existing?.status === "REJECTED") {
    await prisma.roomMember.update({ where: { id: existing.id }, data: { status: "PENDING", isPermanent: false, joinedAt: null } });
  } else if (!existing) {
    await prisma.roomMember.create({ data: { subRoomId: room.id, userId: req.user.id, status: "PENDING", isPermanent: false } });
  }
  res.status(201).json({ message: "Request sent to landlord — awaiting approval", roomCode });
});

router.get("/tenant/my-rooms", requireAuth, requireVerified, async (req, res) => {
  const memberships = await prisma.roomMember.findMany({
    where: { userId: req.user.id },
    include: { subRoom: { include: { listing: true } } },
    orderBy: { createdAt: "desc" }
  });
  const result = await Promise.all(memberships.map(async (membership) => {
    const bills = await prisma.paymentLedgerBill.findMany({ where: { subRoomId: membership.subRoomId, memberId: membership.id }, orderBy: { createdAt: "desc" } });
    return {
      membershipId: membership.id,
      status: membership.status,
      isPermanent: membership.isPermanent,
      badge: membership.status === "PENDING" ? "PENDING APPROVAL" : membership.status === "APPROVED" && membership.isPermanent ? "PERMANENT MEMBER" : "REJECTED",
      joinedAt: membership.joinedAt,
      flat: {
        id: membership.subRoom.id, name: membership.subRoom.name || membership.subRoom.roomName, floor: membership.subRoom.floor,
        bhkSize: membership.subRoom.bhkSize, furnishing: membership.subRoom.furnishing, monthlyRent: decimal(membership.subRoom.monthlyRent),
        roomCode: membership.subRoom.roomCode, propertyTitle: membership.subRoom.listing.title
      },
      bills: bills.map((bill) => ({
        id: bill.id, month: bill.billingMonth, billType: bill.billType, amount: decimal(bill.totalAmount),
        baseAmount: decimal(bill.baseAmount), lateFeeAccrued: decimal(bill.lateFeeAccrued),
        status: bill.status, dueDate: bill.dueDate, paidAt: bill.paidAt, receiptRef: bill.receiptRef
      }))
    };
  }));
  res.json({ rooms: result });
});
