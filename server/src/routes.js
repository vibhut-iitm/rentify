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
const rentalItemUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 5, fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      const error = new Error("Rental photos must be JPG, PNG, or WebP images");
      error.status = 400;
      return callback(error);
    }
    callback(null, true);
  }
});
const rentalItemPhotosMiddleware = (req, res, next) => {
  rentalItemUpload.array("photos", 5)(req, res, (error) => {
    if (!error) return next();
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : error.status || 400;
    return res.status(status).json({
      error: error.code === "LIMIT_FILE_SIZE"
        ? "Each rental photo must be no larger than 2 MB"
        : error.code === "LIMIT_FILE_COUNT"
          ? "Upload no more than 5 rental photos"
          : error.message
    });
  });
};

const decimal = (value) => Number(value ?? 0);

function currentBillingMonthStart() {
  return new Date(`${new Date().toISOString().slice(0, 7)}-01T00:00:00.000Z`);
}

function effectiveMonthlyRent(flat) {
  const monthStart = currentBillingMonthStart();
  const revision = (flat.rentRevisions || []).find((entry) => new Date(entry.effectiveDate) <= monthStart);
  return decimal(revision?.newRent ?? flat.monthlyRent);
}

function rentForBillingMonth(flat, billingMonth) {
  const monthStart = new Date(`${billingMonth}-01T00:00:00.000Z`);
  const revisions = flat.rentRevisions || [];
  let applicableRevision = null;
  for (const revision of revisions) {
    if (new Date(revision.effectiveDate) <= monthStart) applicableRevision = revision;
  }
  return applicableRevision
    ? decimal(applicableRevision.newRent)
    : revisions.length
      ? decimal(revisions[0].previousRent)
      : decimal(flat.monthlyRent);
}

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function verifiedToken(token, secret) {
  if (!token) return null;
  try {
    return jwt.verify(token, secret);
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) return null;
    throw error;
  }
}

function sessionCookieOptions(maxAge) {
  const production = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    sameSite: production ? "none" : "lax",
    secure: production,
    maxAge
  };
}

function clearSessionCookies(res) {
  const production = process.env.NODE_ENV === "production";
  const options = {
    httpOnly: true,
    sameSite: production ? "none" : "lax",
    secure: production,
    path: "/"
  };
  res.clearCookie("accessToken", options);
  res.clearCookie("refreshToken", options);
}

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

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

function rentalItemJson(item) {
  return {
    id: item.id,
    ownerId: item.ownerId,
    ownerName: item.owner?.fullName || null,
    title: item.title,
    description: item.description,
    category: item.category,
    city: item.city,
    address: item.address,
    price: decimal(item.price),
    billingUnit: item.billingUnit,
    terms: item.terms,
    isActive: item.isActive,
    createdAt: item.createdAt,
    photos: (item.photos || []).map((photo) => ({
      id: photo.id,
      url: `/api/rental-items/${item.id}/photos/${photo.id}`
    }))
  };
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
  res.cookie("accessToken", signAccessToken(user), sessionCookieOptions(ACCESS_TOKEN_COOKIE_MAX_AGE_MS));
  res.cookie("refreshToken", signRefreshToken(user), sessionCookieOptions(7 * 24 * 60 * 60 * 1000));
  res.json({ user: await userContext(user) });
});

router.post("/auth/refresh", asyncRoute(async (req, res) => {
  const payload = verifiedToken(req.cookies?.refreshToken, process.env.JWT_REFRESH_SECRET);
  if (!payload) {
    clearSessionCookies(res);
    return res.json({ success: false });
  }
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) {
    clearSessionCookies(res);
    return res.json({ success: false });
  }
  res.cookie("accessToken", signAccessToken(user), sessionCookieOptions(ACCESS_TOKEN_COOKIE_MAX_AGE_MS));
  res.json({ success: true });
}));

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

router.get("/auth/me", asyncRoute(async (req, res) => {
  const accessPayload = verifiedToken(req.cookies?.accessToken, process.env.JWT_ACCESS_SECRET);
  const refreshPayload = accessPayload ? null : verifiedToken(req.cookies?.refreshToken, process.env.JWT_REFRESH_SECRET);
  const payload = accessPayload || refreshPayload;
  if (!payload) {
    if (req.cookies?.accessToken || req.cookies?.refreshToken) clearSessionCookies(res);
    return res.json({ user: null });
  }
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) {
    clearSessionCookies(res);
    return res.json({ user: null });
  }
  if (refreshPayload) {
    res.cookie("accessToken", signAccessToken(user), sessionCookieOptions(ACCESS_TOKEN_COOKIE_MAX_AGE_MS));
  }
  res.json({ user: await userContext(user) });
}));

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
  const [totalRoomsCreated, confirmedMemberUsers, totalTenantAccounts, totalLandlordAccounts, totalListings, totalRentalItems, totalRentalRequests, paidBills, pendingBills] = await Promise.all([
    prisma.subRoom.count(),
    prisma.roomMember.groupBy({
      by: ["userId"],
      where: { status: "APPROVED", isPermanent: true }
    }),
    prisma.user.count({ where: { accountType: "TENANT" } }),
    prisma.user.count({ where: { accountType: "LANDLORD" } }),
    prisma.listing.count(),
    prisma.rentalItem.count(),
    prisma.rentalRequest.count(),
    prisma.paymentLedgerBill.aggregate({
      where: { status: "PAID" },
      _count: { _all: true },
      _sum: { totalAmount: true }
    }),
    prisma.paymentLedgerBill.aggregate({
      where: { status: { in: ["PENDING", "OVERDUE", "AWAITING_VERIFICATION"] } },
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
    totalRentalItems,
    totalRentalRequests,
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
  const activeRentDate = currentBillingMonthStart();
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
              roomMembers: { select: { status: true, isPermanent: true } },
              rentRevisions: {
                where: { effectiveDate: { lte: activeRentDate } },
                select: { newRent: true },
                orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
                take: 1
              }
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
          monthlyRent: effectiveMonthlyRent(flat),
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
    const activeRentDate = currentBillingMonthStart();
    const rooms = await prisma.subRoom.findMany({
      include: {
        listing: { include: { owner: { select: { fullName: true, email: true, phone: true } } } },
        roomMembers: { select: { status: true, isPermanent: true } },
        rentRevisions: {
          where: { effectiveDate: { lte: activeRentDate } },
          select: { newRent: true },
          orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
          take: 1
        }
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
        monthlyRent: effectiveMonthlyRent(room),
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
    const activeRentDate = currentBillingMonthStart();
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
                listing: { include: { owner: { select: { fullName: true, email: true, phone: true } } } },
                rentRevisions: {
                  where: { effectiveDate: { lte: activeRentDate } },
                  select: { newRent: true },
                  orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
                  take: 1
                }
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
          monthlyRent: effectiveMonthlyRent(roomMember.subRoom),
          landlord: roomMember.subRoom.listing.owner,
          totalPaid: roomMember.ledgerBills
            .filter((bill) => bill.status === "PAID")
            .reduce((sum, bill) => sum + decimal(bill.totalAmount), 0),
          pendingBillCount: roomMember.ledgerBills.filter((bill) => bill.status !== "PAID").length
        })),
        totalPaid: member.roomMembers.flatMap((roomMember) => roomMember.ledgerBills)
          .filter((bill) => bill.status === "PAID")
          .reduce((sum, bill) => sum + decimal(bill.totalAmount), 0),
        pendingBillCount: member.roomMembers.flatMap((roomMember) => roomMember.ledgerBills)
          .filter((bill) => bill.status !== "PAID").length
      }))
    });
  }

  if (section === "tenants") {
    const activeRentDate = currentBillingMonthStart();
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
                isPublishedToMarketplace: true,
                rentRevisions: {
                  where: { effectiveDate: { lte: activeRentDate } },
                  select: { newRent: true },
                  orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
                  take: 1
                }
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
            monthlyRent: effectiveMonthlyRent(membership.subRoom),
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
    where: section === "paid" ? { status: "PAID" } : { status: { in: ["PENDING", "OVERDUE", "AWAITING_VERIFICATION"] } },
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
      paymentSubmittedAt: bill.paymentSubmittedAt,
      paymentVerifiedAt: bill.paymentVerifiedAt,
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
    monthlyRent: effectiveMonthlyRent(flat),
    securityDeposit: decimal(flat.securityDeposit),
    dailyLateFee: decimal(flat.dailyLateFee),
    gracePeriodDays: flat.gracePeriodDays,
    amenities: Array.isArray(flat.amenities) ? flat.amenities : [],
    landlordName: flat.listing.owner.fullName,
    landlordVerified: flat.listing.owner.kycStatus === "VERIFIED",
    notes: flat.notes
  };
}

router.get("/marketplace/cities", asyncRoute(async (_req, res) => {
  const [flatListings, rentalItems] = await Promise.all([
    prisma.listing.findMany({
      where: {
        isPublicListed: true,
        subRooms: { some: { isPublishedToMarketplace: true } }
      },
      select: { city: true },
      distinct: ["city"]
    }),
    prisma.rentalItem.findMany({
      where: { isActive: true },
      select: { city: true },
      distinct: ["city"]
    })
  ]);
  const cities = [...new Set([...flatListings, ...rentalItems].map(({ city }) => city.trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));
  res.json({ cities });
}));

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
  const activeRentDate = currentBillingMonthStart();
  const listings = await prisma.subRoom.findMany({
    where: {
      isPublishedToMarketplace: true,
      listing: {
        isPublicListed: true,
        ...(city ? { city: { contains: city, mode: "insensitive" } } : {})
      },
      ...(normalizedBhk && normalizedBhk !== "All" ? { bhkSize: normalizedBhk } : {}),
      ...(furnishing && furnishing !== "All" ? { furnishing: { equals: furnishing, mode: "insensitive" } } : {}),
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
    include: {
      listing: { include: { owner: { select: { fullName: true, kycStatus: true } } } },
      rentRevisions: {
        where: { effectiveDate: { lte: activeRentDate } },
        select: { newRent: true },
        orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
        take: 1
      }
    },
    orderBy: { createdAt: "desc" }
  });
  res.json({
    listings: listings.map(publicFlatCard).filter((listing) => maxRent === undefined || listing.monthlyRent <= maxRent)
  });
});

router.get("/marketplace/rental-items", asyncRoute(async (req, res) => {
  const search = String(req.query.search || "").trim();
  const city = String(req.query.city || req.query.location || "").trim();
  const category = String(req.query.category || "").trim();
  const items = await prisma.rentalItem.findMany({
    where: {
      isActive: true,
      ...(city ? { city: { contains: city, mode: "insensitive" } } : {}),
      ...(category ? { category: { equals: category, mode: "insensitive" } } : {}),
      ...(search ? {
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
          { category: { contains: search, mode: "insensitive" } },
          { city: { contains: search, mode: "insensitive" } },
          { address: { contains: search, mode: "insensitive" } }
        ]
      } : {})
    },
    select: {
      id: true, ownerId: true, title: true, description: true, category: true, city: true,
      address: true, price: true, billingUnit: true, terms: true, isActive: true, createdAt: true,
      owner: { select: { fullName: true } },
      photos: { select: { id: true }, orderBy: { createdAt: "asc" } }
    },
    orderBy: { createdAt: "desc" },
    take: 50
  });
  res.json({ items: items.map(rentalItemJson) });
}));

router.get("/rental-items/mine", requireAuth, asyncRoute(async (req, res) => {
  const [items, requests] = await Promise.all([
    prisma.rentalItem.findMany({
      where: { ownerId: req.user.id },
      include: {
        owner: { select: { fullName: true } },
        photos: { select: { id: true }, orderBy: { createdAt: "asc" } },
        requests: {
          include: { renter: { select: { id: true, fullName: true, email: true, phone: true } } },
          orderBy: { createdAt: "desc" }
        }
      },
      orderBy: { createdAt: "desc" }
    }),
    prisma.rentalRequest.findMany({
      where: { renterId: req.user.id },
      include: {
        renter: { select: { fullName: true } },
        item: {
          include: {
            owner: { select: { id: true, fullName: true } },
            photos: { select: { id: true }, orderBy: { createdAt: "asc" } }
          }
        }
      },
      orderBy: { createdAt: "desc" }
    })
  ]);
  res.json({
    items: items.map((item) => ({
      ...rentalItemJson(item),
      requests: item.requests.map((booking) => ({
        id: booking.id,
        renterId: booking.renterId,
        renter: booking.renter,
        startDate: booking.startDate,
        endDate: booking.endDate,
        billingUnits: booking.billingUnits,
        totalAmount: decimal(booking.totalAmount),
        status: booking.status,
        paymentReference: booking.paymentReference,
        paymentSubmittedAt: booking.paymentSubmittedAt,
        ownerDecisionAt: booking.ownerDecisionAt,
        createdAt: booking.createdAt
      }))
    })),
    rentals: requests.map((booking) => ({
      id: booking.id,
      startDate: booking.startDate,
      endDate: booking.endDate,
      billingUnits: booking.billingUnits,
      totalAmount: decimal(booking.totalAmount),
      status: booking.status,
      paymentReference: booking.paymentReference,
      paymentSubmittedAt: booking.paymentSubmittedAt,
      ownerDecisionAt: booking.ownerDecisionAt,
      createdAt: booking.createdAt,
      item: rentalItemJson(booking.item),
      owner: booking.item.owner
    }))
  });
}));

router.get("/admin/rental-items", requireAuth, requireRole("ADMIN"), asyncRoute(async (_req, res) => {
  const items = await prisma.rentalItem.findMany({
    include: {
      owner: { select: { id: true, fullName: true, email: true, phone: true } },
      photos: { select: { id: true }, orderBy: { createdAt: "asc" } },
      requests: {
        include: { renter: { select: { id: true, fullName: true, email: true, phone: true } } },
        orderBy: { createdAt: "desc" }
      }
    },
    orderBy: { createdAt: "desc" }
  });
  res.json({
    items: items.map((item) => ({
      ...rentalItemJson(item),
      owner: item.owner,
      requests: item.requests.map((booking) => ({
        id: booking.id,
        renter: booking.renter,
        startDate: booking.startDate,
        endDate: booking.endDate,
        billingUnits: booking.billingUnits,
        totalAmount: decimal(booking.totalAmount),
        status: booking.status,
        paymentReference: booking.paymentReference,
        paymentSubmittedAt: booking.paymentSubmittedAt,
        ownerDecisionAt: booking.ownerDecisionAt,
        createdAt: booking.createdAt
      }))
    }))
  });
}));

router.get("/rental-items/:itemId/photos/:photoId", asyncRoute(async (req, res) => {
  const photo = await prisma.rentalItemPhoto.findFirst({
    where: { id: req.params.photoId, itemId: req.params.itemId },
    select: { data: true, contentType: true }
  });
  if (!photo) return res.status(404).json({ error: "Rental photo not found" });
  res.setHeader("Content-Type", photo.contentType);
  res.setHeader("Cache-Control", "public, max-age=86400, immutable");
  res.send(Buffer.from(photo.data));
}));

router.post("/rental-items", requireAuth, rentalItemPhotosMiddleware, async (req, res, next) => {
  try {
    if (req.user.accountType === "ADMIN") return res.status(403).json({ error: "Only landlords and members can list rental items" });
    const schema = z.object({
      title: z.string().trim().min(3).max(120),
      description: z.string().trim().min(10).max(10000),
      category: z.string().trim().min(2).max(80),
      city: z.string().trim().min(2).max(80),
      address: z.string().trim().min(3).max(250),
      price: z.coerce.number().positive().max(10000000),
      billingUnit: z.enum(["DAY", "WEEK", "MONTH"]),
      terms: z.string().trim().min(3).max(5000)
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
    if (!req.files?.length || req.files.length > 5) {
      return res.status(400).json({ error: "Upload between 1 and 5 item photos" });
    }

    const invalidPhoto = req.files.find((file) => {
      const bytes = file.buffer;
      if (file.mimetype === "image/jpeg") return bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff;
      if (file.mimetype === "image/png") return bytes.length < 8 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      return bytes.length < 12 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP";
    });
    if (invalidPhoto) return res.status(400).json({ error: "One or more uploaded files are not valid images" });

    const item = await prisma.rentalItem.create({
      data: {
        ...parsed.data,
        ownerId: req.user.id,
        photos: { create: req.files.map((file) => ({ contentType: file.mimetype, data: file.buffer })) }
      },
      include: {
        owner: { select: { fullName: true } },
        photos: { select: { id: true }, orderBy: { createdAt: "asc" } }
      }
    });
    res.status(201).json({ item: rentalItemJson(item) });
  } catch (error) {
    next(error);
  }
});

router.patch("/rental-items/:itemId", requireAuth, asyncRoute(async (req, res) => {
  const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Provide an active or inactive listing state" });
  const item = await prisma.rentalItem.findFirst({
    where: { id: req.params.itemId, ownerId: req.user.id },
    select: { id: true }
  });
  if (!item) return res.status(404).json({ error: "Rental item not found" });
  const updated = await prisma.rentalItem.update({
    where: { id: item.id },
    data: { isActive: parsed.data.isActive },
    select: { id: true, isActive: true }
  });
  res.json({ item: updated });
}));

router.get("/rental-items/:itemId", asyncRoute(async (req, res) => {
  const item = await prisma.rentalItem.findFirst({
    where: { id: req.params.itemId, isActive: true },
    include: {
      owner: { select: { id: true, fullName: true } },
      photos: { select: { id: true }, orderBy: { createdAt: "asc" } }
    }
  });
  if (!item) return res.status(404).json({ error: "Rental item not found" });
  res.json({ item: { ...rentalItemJson(item), owner: item.owner } });
}));

router.post("/rental-items/:itemId/requests", requireAuth, requireVerified, async (req, res, next) => {
  const schema = z.object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a valid rental start and end date" });
  let startDate;
  let endDate;
  try {
    startDate = parseDueDate(parsed.data.startDate);
    endDate = parseDueDate(parsed.data.endDate);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (startDate < today || endDate <= startDate) {
    return res.status(400).json({ error: "Choose a future start date and an end date after it" });
  }
  const days = Math.ceil((endDate.getTime() - startDate.getTime()) / 86400000);
  if (days > 365) return res.status(400).json({ error: "A rental request cannot exceed 365 days" });

  try {
    const booking = await prisma.$transaction(async (tx) => {
      const item = await tx.rentalItem.findFirst({ where: { id: req.params.itemId, isActive: true } });
      if (!item) throw httpError("Rental item not found", 404);
      if (item.ownerId === req.user.id) throw httpError("You cannot rent your own item", 400);

      const conflictingRequest = await tx.rentalRequest.findFirst({
        where: {
          itemId: item.id,
          status: { in: ["PENDING_OWNER_APPROVAL", "APPROVED"] },
          startDate: { lt: endDate },
          endDate: { gt: startDate }
        },
        select: { id: true }
      });
      if (conflictingRequest) throw httpError("Those dates are already reserved or awaiting owner approval", 409);

      const unitSize = item.billingUnit === "WEEK" ? 7 : item.billingUnit === "MONTH" ? 30 : 1;
      const billingUnits = Math.ceil(days / unitSize);
      const totalAmount = Math.round((decimal(item.price) * billingUnits + Number.EPSILON) * 100) / 100;
      return tx.rentalRequest.create({
        data: {
          itemId: item.id,
          renterId: req.user.id,
          startDate,
          endDate,
          billingUnits,
          totalAmount,
          paymentReference: `ITEM-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`
        },
        include: { item: { select: { title: true, billingUnit: true } } }
      });
    }, { isolationLevel: "Serializable" });
    res.status(201).json({
      request: {
        id: booking.id,
        status: booking.status,
        startDate: booking.startDate,
        endDate: booking.endDate,
        billingUnits: booking.billingUnits,
        totalAmount: decimal(booking.totalAmount),
        paymentReference: booking.paymentReference,
        paymentSubmittedAt: booking.paymentSubmittedAt
      },
      simulatedPayment: true,
      message: "Simulated payment submitted; the owner must approve before the rental is confirmed. No real money was charged."
    });
  } catch (error) {
    if (error.code === "P2034") return res.status(409).json({ error: "The item dates were just reserved; refresh and choose different dates" });
    next(error);
  }
});

router.patch("/rental-requests/:requestId/decision", requireAuth, async (req, res, next) => {
  const action = String(req.body.action || "").toUpperCase();
  if (!["APPROVE", "REJECT"].includes(action)) return res.status(400).json({ error: "Use APPROVE or REJECT" });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const booking = await tx.rentalRequest.findUnique({
        where: { id: req.params.requestId },
        include: { item: { select: { ownerId: true } } }
      });
      if (!booking || booking.item.ownerId !== req.user.id) throw httpError("Rental request not found", 404);
      if (booking.status !== "PENDING_OWNER_APPROVAL") throw httpError("This rental request has already been decided", 409);
      if (action === "APPROVE") {
        const conflict = await tx.rentalRequest.findFirst({
          where: {
            itemId: booking.itemId,
            id: { not: booking.id },
            status: "APPROVED",
            startDate: { lt: booking.endDate },
            endDate: { gt: booking.startDate }
          },
          select: { id: true }
        });
        if (conflict) throw httpError("Another rental is already approved for these dates", 409);
      }
      return tx.rentalRequest.update({
        where: { id: booking.id },
        data: { status: action === "APPROVE" ? "APPROVED" : "REJECTED", ownerDecisionAt: new Date() }
      });
    });
    res.json({
      request: { id: result.id, status: result.status, ownerDecisionAt: result.ownerDecisionAt },
      message: action === "APPROVE"
        ? "Rental approved."
        : "Rental rejected. The payment was simulated only; no funds were transferred."
    });
  } catch (error) {
    next(error);
  }
});

router.patch("/rental-requests/:requestId/complete", requireAuth, async (req, res, next) => {
  try {
    const booking = await prisma.rentalRequest.findUnique({
      where: { id: req.params.requestId },
      include: { item: { select: { ownerId: true } } }
    });
    if (!booking || (booking.item.ownerId !== req.user.id && booking.renterId !== req.user.id)) {
      return res.status(404).json({ error: "Rental request not found" });
    }
    if (booking.status !== "APPROVED" || booking.endDate > new Date()) {
      return res.status(409).json({ error: "Only approved rentals that have ended can be completed" });
    }
    const updated = await prisma.rentalRequest.update({
      where: { id: booking.id },
      data: { status: "COMPLETED" }
    });
    res.json({ request: { id: updated.id, status: updated.status } });
  } catch (error) {
    next(error);
  }
});

router.get("/marketplace/flats/:id", async (req, res) => {
  const activeRentDate = currentBillingMonthStart();
  const flat = await prisma.subRoom.findFirst({
    where: {
      id: req.params.id,
      isPublishedToMarketplace: true,
      listing: { isPublicListed: true }
    },
    include: {
      listing: { include: { owner: { select: { fullName: true, kycStatus: true } } } },
      rentRevisions: {
        where: { effectiveDate: { lte: activeRentDate } },
        select: { newRent: true },
        orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
        take: 1
      }
    }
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
  const ownerRooms = { listing: { ownerId: req.user.id } };
  const [totalRoomsCreated, confirmedMembers, paidBills, pendingBills] = await Promise.all([
    prisma.subRoom.count({ where: ownerRooms }),
    prisma.roomMember.findMany({
      where: { status: "APPROVED", isPermanent: true, subRoom: ownerRooms },
      select: { userId: true },
      distinct: ["userId"]
    }),
    prisma.paymentLedgerBill.aggregate({
      where: { status: "PAID", subRoom: ownerRooms },
      _count: { _all: true },
      _sum: { totalAmount: true }
    }),
    prisma.paymentLedgerBill.aggregate({
      where: { status: { not: "PAID" }, subRoom: ownerRooms },
      _count: { _all: true },
      _sum: { totalAmount: true }
    })
  ]);
  res.json({
    totalRoomsCreated,
    totalConfirmedMembers: confirmedMembers.length,
    totalPaidBills: { count: paidBills._count._all, amount: decimal(paidBills._sum.totalAmount) },
    totalPendingBills: { count: pendingBills._count._all, amount: decimal(pendingBills._sum.totalAmount) }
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

function normalizedRoomName(name) {
  return name.trim().toLocaleLowerCase("en-US");
}

async function lockRoomName(tx, listingId, floor) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${listingId}), hashtext(${floor}))`;
}

async function lockFlatBilling(tx, flatId) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${flatId}), 0)`;
}

async function findRoomNameConflict(tx, listingId, floor, nameKey, excludingId) {
  if (excludingId) {
    const matches = await tx.$queryRaw`
      SELECT "id" FROM "SubRoom"
      WHERE "listingId" = ${listingId}
        AND "floor" = ${floor}
        AND "id" <> ${excludingId}
        AND (
          "nameKey" = ${nameKey}
          OR lower(btrim(coalesce(nullif("name", ''), "roomName"))) = ${nameKey}
        )
      LIMIT 1
    `;
    return matches.length > 0;
  }
  const matches = await tx.$queryRaw`
    SELECT "id" FROM "SubRoom"
    WHERE "listingId" = ${listingId}
      AND "floor" = ${floor}
      AND (
        "nameKey" = ${nameKey}
        OR lower(btrim(coalesce(nullif("name", ''), "roomName"))) = ${nameKey}
      )
    LIMIT 1
  `;
  return matches.length > 0;
}

router.post("/landlord/rooms", requireAuth, requireRole("LANDLORD"), async (req, res, next) => {
  const schema = z.object({
    propertyId: z.string().optional(),
    name: z.string().trim().min(1),
    floor: z.string().trim().min(1),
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
  if (parsed.data.propertyId && !property) return res.status(404).json({ error: "Property not found" });
  if (!property) {
    property = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${req.user.id}), hashtext('default-property'))`;
      const existing = await tx.listing.findFirst({
        where: { ownerId: req.user.id },
        orderBy: { createdAt: "asc" }
      });
      if (existing) return existing;
      return tx.listing.create({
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
    });
  }
  const nameKey = normalizedRoomName(parsed.data.name);
  try {
    const room = await prisma.$transaction(async (tx) => {
      await lockRoomName(tx, property.id, parsed.data.floor);
      if (await findRoomNameConflict(tx, property.id, parsed.data.floor, nameKey)) {
        throw httpError("A flat with this name already exists on this floor in the selected property.", 409);
      }
      return tx.subRoom.create({
        data: {
          listingId: property.id,
          roomName: parsed.data.name,
          name: parsed.data.name,
          nameKey,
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
    });
    res.status(201).json({ room });
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ error: "A flat with this name already exists on this floor in the selected property." });
    if (error.status === 409) return res.status(409).json({ error: error.message });
    next(error);
  }
});

router.patch("/landlord/rooms/:roomId", requireAuth, requireRole("LANDLORD"), async (req, res, next) => {
  const schema = z.object({
    name: z.string().trim().min(1).optional(),
    floor: z.string().trim().min(1).optional(),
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
    isPublishedToMarketplace: z.boolean().optional(),
    rentEffectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    rentReason: z.string().trim().max(500).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });
  if (!Object.keys(parsed.data).length) return res.status(400).json({ error: "Provide at least one flat field to update" });
  const current = await prisma.subRoom.findUnique({
    where: { id: req.params.roomId },
    include: { listing: { select: { ownerId: true } } }
  });
  if (!current || current.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
  const { name, rentEffectiveDate, rentReason, ...fields } = parsed.data;
  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockFlatBilling(tx, current.id);
      const latest = await tx.subRoom.findUnique({
        where: { id: current.id },
        include: { listing: { select: { ownerId: true } } }
      });
      if (!latest || latest.listing.ownerId !== req.user.id) throw httpError("Flat not found", 404);
      const nextName = name ?? (latest.name || latest.roomName);
      const nextFloor = fields.floor ?? latest.floor;
      const nameKey = normalizedRoomName(nextName);
      const { monthlyRent: requestedRent, ...otherFields } = fields;
      const rentHistory = requestedRent !== undefined ? await tx.rentRevision.findMany({
        where: { subRoomId: latest.id },
        select: { previousRent: true, newRent: true, effectiveDate: true },
        orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }]
      }) : [];
      const effectiveDate = requestedRent !== undefined
        ? parseDueDate(rentEffectiveDate || new Date().toISOString().slice(0, 10))
        : null;
      const mostRecentRevision = rentHistory[rentHistory.length - 1];
      let previousRevision = null;
      for (const historyEntry of rentHistory) {
        if (historyEntry.effectiveDate <= effectiveDate) previousRevision = historyEntry;
      }
      const previousRent = previousRevision
        ? previousRevision.newRent
        : rentHistory.length
          ? rentHistory[0].previousRent
          : latest.monthlyRent;
      const rentChanged = requestedRent !== undefined &&
        Math.round(requestedRent * 100) !== Math.round(decimal(previousRent) * 100);
      if (rentChanged && mostRecentRevision && effectiveDate < mostRecentRevision.effectiveDate) {
        throw httpError("Rent changes must be scheduled on or after the latest rent revision", 400);
      }
      if (requestedRent === undefined && (rentEffectiveDate || rentReason)) {
        throw httpError("Rent date and reason can only be supplied with a monthly rent value", 400);
      }
      if (name !== undefined || fields.floor !== undefined) {
        await lockRoomName(tx, latest.listingId, nextFloor);
        if (await findRoomNameConflict(tx, latest.listingId, nextFloor, nameKey, latest.id)) {
          throw httpError("A flat with this name already exists on this floor in the selected property.", 409);
        }
      }
      const updateData = {
        ...otherFields,
        ...(rentChanged && effectiveDate <= currentBillingMonthStart()
          ? { monthlyRent: requestedRent }
          : {}),
        ...(name !== undefined ? { name, roomName: name } : {}),
        ...(name !== undefined || fields.floor !== undefined ? { nameKey } : {})
      };
      const revision = rentChanged ? {
        previousRent,
        newRent: requestedRent,
        effectiveDate,
        reason: rentReason || "Monthly rent updated",
        changedById: req.user.id
      } : null;
      const room = await tx.subRoom.update({ where: { id: latest.id }, data: updateData });
      if (revision) {
        await tx.rentRevision.create({ data: { subRoomId: latest.id, ...revision } });
      }
      return { room, revision };
    });
    res.json({
      room: result.room,
      rentRevision: result.revision ? {
        previousRent: decimal(result.revision.previousRent),
        newRent: result.revision.newRent,
        effectiveDate: result.revision.effectiveDate,
        reason: result.revision.reason
      } : null
    });
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ error: "A flat with this name already exists on this floor in the selected property." });
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.get("/landlord/rooms", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const activeRentDate = currentBillingMonthStart();
  const properties = await prisma.listing.findMany({
    where: { ownerId: req.user.id },
    select: {
      id: true,
      title: true,
      address: true,
      city: true,
      totalFloors: true,
      subRooms: {
        select: {
          id: true,
          name: true,
          roomName: true,
          floor: true,
          bhkSize: true,
          areaSqFt: true,
          furnishing: true,
          monthlyRent: true,
          securityDeposit: true,
          dailyLateFee: true,
          gracePeriodDays: true,
          isPublishedToMarketplace: true,
          meterNumber: true,
          roomCode: true,
          amenities: true,
          rentRevisions: {
            where: { effectiveDate: { lte: activeRentDate } },
            select: { newRent: true },
            orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
            take: 1
          },
          roomMembers: { select: { userId: true, status: true, isPermanent: true } },
          ledgerBills: { select: { status: true } }
        },
        orderBy: { createdAt: "asc" }
      }
    },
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
        monthlyRent: decimal(room.rentRevisions[0]?.newRent ?? room.monthlyRent),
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
  const flat = await prisma.subRoom.findUnique({
    where: { id: req.params.flatId },
    include: {
      listing: { select: { ownerId: true, electricityRate: true } },
      roomMembers: {
        include: {
          user: { select: { fullName: true, email: true, phone: true } }
        },
        orderBy: { createdAt: "asc" }
      },
      rentRevisions: {
        include: { changedBy: { select: { fullName: true } } },
        orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }]
      }
    }
  });
  if (!flat || flat.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
  const [latestMeterReading, billGroups] = await Promise.all([
    prisma.dummyMeterReading.findFirst({
      where: { subRoomId: flat.id, isVerified: true },
      orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
    }),
    prisma.paymentLedgerBill.groupBy({
      by: ["memberId", "status"],
      where: { subRoomId: flat.id },
      _count: { _all: true },
      _sum: { totalAmount: true }
    })
  ]);
  const memberBillStats = new Map();
  for (const group of billGroups) {
    const stats = memberBillStats.get(group.memberId) || { totalPaid: 0, pendingBillCount: 0 };
    if (group.status === "PAID") stats.totalPaid += decimal(group._sum.totalAmount);
    else stats.pendingBillCount += group._count._all;
    memberBillStats.set(group.memberId, stats);
  }
  res.json({
    flat: {
      id: flat.id, name: flat.name || flat.roomName, floor: flat.floor, bhkSize: flat.bhkSize,
      propertyId: flat.listingId, furnishing: flat.furnishing, monthlyRent: effectiveMonthlyRent(flat), roomCode: flat.roomCode,
      meterNumber: flat.meterNumber, amenities: flat.amenities, areaSqFt: flat.areaSqFt,
      securityDeposit: decimal(flat.securityDeposit), notes: flat.notes,
      dailyLateFee: decimal(flat.dailyLateFee), gracePeriodDays: flat.gracePeriodDays,
      isPublishedToMarketplace: flat.isPublishedToMarketplace,
      electricityRate: decimal(flat.listing.electricityRate),
      rentRevisions: flat.rentRevisions.map((revision) => ({
        id: revision.id,
        previousRent: decimal(revision.previousRent),
        newRent: decimal(revision.newRent),
        effectiveDate: revision.effectiveDate,
        reason: revision.reason,
        changedBy: revision.changedBy?.fullName || "Former account",
        createdAt: revision.createdAt
      })),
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
      totalPaid: memberBillStats.get(member.id)?.totalPaid || 0,
      pendingBillCount: memberBillStats.get(member.id)?.pendingBillCount || 0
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
  const activeRentDate = currentBillingMonthStart();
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
      },
      rentRevisions: {
        where: { effectiveDate: { lte: activeRentDate } },
        select: { newRent: true },
        orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
        take: 1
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
      monthlyRent: decimal(flat.rentRevisions[0]?.newRent ?? flat.monthlyRent),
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

router.post("/landlord/flats/:flatId/monthly-invoices", requireAuth, requireRole("LANDLORD"), async (req, res, next) => {
  const schema = z.object({
    billingMonth: z.string().refine(validBillingMonth, "Billing month must use YYYY-MM format"),
    currentReading: z.coerce.number().nonnegative(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

  try {
    const dueDate = parseDueDate(parsed.data.dueDate);
    const result = await prisma.$transaction(async (tx) => {
      await lockFlatBilling(tx, req.params.flatId);
      const flat = await tx.subRoom.findUnique({
        where: { id: req.params.flatId },
        include: {
          listing: true,
          roomMembers: {
            where: { status: "APPROVED", isPermanent: true },
            include: { user: { select: { fullName: true } } }
          },
          rentRevisions: {
            select: { previousRent: true, newRent: true, effectiveDate: true },
            orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }]
          }
        }
      });
      if (!flat || flat.listing.ownerId !== req.user.id) throw httpError("Flat not found", 404);
      if (!flat.roomMembers.length) throw httpError("Approve at least one permanent member before creating an invoice", 400);

      const existing = await tx.paymentLedgerBill.findFirst({
        where: { subRoomId: flat.id, billingMonth: parsed.data.billingMonth },
        select: { id: true }
      });
      if (existing) throw httpError("An invoice already exists for this flat and month", 409);

      const unverifiedPreviousReading = await tx.dummyMeterReading.findFirst({
        where: { subRoomId: flat.id, isVerified: false, billingMonth: { lt: parsed.data.billingMonth } },
        select: { billingMonth: true }
      });
      if (unverifiedPreviousReading) {
        throw httpError(`Verify all payments for ${unverifiedPreviousReading.billingMonth} before generating another month's invoice`, 409);
      }

      const previousMeterReading = await tx.dummyMeterReading.findFirst({
        where: { subRoomId: flat.id, isVerified: true },
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
      });
      const previousReading = decimal(previousMeterReading?.currentReading);
      if (parsed.data.currentReading < previousReading) {
        throw httpError("Current reading must be greater than or equal to the last verified reading", 400);
      }

      const ratePerUnit = 8;
      const unitsConsumed = parsed.data.currentReading - previousReading;
      const electricityAmount = Math.round((unitsConsumed * ratePerUnit + Number.EPSILON) * 100) / 100;
      const rentAmount = rentForBillingMonth(flat, parsed.data.billingMonth);
      const rentAllocations = splitAmount(rentAmount, flat.roomMembers, "rentSharePercent");
      const electricityAllocations = splitAmount(electricityAmount, flat.roomMembers, "utilitySharePercent");
      const reading = await tx.dummyMeterReading.create({
        data: {
          listingId: flat.listingId,
          subRoomId: flat.id,
          previousReading,
          currentReading: parsed.data.currentReading,
          unitsConsumed,
          ratePerUnit,
          flatRentAmount: rentAmount,
          calculatedCost: electricityAmount,
          billingMonth: parsed.data.billingMonth,
          sourceType: "MANUAL",
          isVerified: false
        }
      });
      const billRows = [];
      for (let index = 0; index < flat.roomMembers.length; index += 1) {
        const member = flat.roomMembers[index];
        for (const [billType, amount] of [
          ["RENT", rentAllocations[index].amount],
          ["ELECTRICITY", electricityAllocations[index].amount]
        ]) {
          billRows.push({
            subRoomId: flat.id,
            memberId: member.id,
            billType,
            billingMonth: parsed.data.billingMonth,
            dueDate,
            amount,
            baseAmount: amount,
            totalAmount: amount,
            status: "PENDING"
          });
        }
      }
      await tx.paymentLedgerBill.createMany({ data: billRows });
      const bills = await tx.paymentLedgerBill.findMany({
        where: { subRoomId: flat.id, billingMonth: parsed.data.billingMonth },
        orderBy: [{ billType: "asc" }, { createdAt: "asc" }]
      });
      return {
        reading,
        bills,
        rentAmount,
        previousReading,
        currentReading: parsed.data.currentReading,
        unitsConsumed,
        ratePerUnit,
        electricityAmount
      };
    });
    res.status(201).json({
      message: `Monthly invoice created: ₹${(result.rentAmount + result.electricityAmount).toFixed(2)} total for the flat`,
      invoice: {
        billingMonth: parsed.data.billingMonth,
        rentAmount: result.rentAmount,
        previousReading: result.previousReading,
        currentReading: result.currentReading,
        unitsConsumed: result.unitsConsumed,
        ratePerUnit: result.ratePerUnit,
        electricityAmount: result.electricityAmount,
        totalAmount: result.rentAmount + result.electricityAmount,
        dueDate
      },
      bills: result.bills.map((bill) => ({
        id: bill.id,
        memberId: bill.memberId,
        billType: bill.billType,
        billingMonth: bill.billingMonth,
        amount: decimal(bill.totalAmount),
        status: bill.status,
        dueDate: bill.dueDate
      }))
    });
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ error: "An invoice already exists for this flat and month" });
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.get("/landlord/payment-verifications", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const bills = await prisma.paymentLedgerBill.findMany({
    where: {
      status: "AWAITING_VERIFICATION",
      subRoom: { listing: { ownerId: req.user.id } }
    },
    include: {
      member: { include: { user: { select: { id: true, fullName: true, email: true, phone: true } } } },
      subRoom: { include: { listing: { select: { title: true, city: true } } } }
    },
    orderBy: { paymentSubmittedAt: "asc" }
  });
  const invoices = new Map();
  for (const bill of bills) {
    const key = `${bill.subRoomId}:${bill.memberId}:${bill.billingMonth}`;
    if (!invoices.has(key)) {
      invoices.set(key, {
        key,
        memberId: bill.memberId,
        userId: bill.member.userId,
        member: bill.member.user,
        flatId: bill.subRoomId,
        flatName: bill.subRoom.name || bill.subRoom.roomName,
        propertyName: bill.subRoom.listing.title,
        city: bill.subRoom.listing.city,
        billingMonth: bill.billingMonth,
        submittedAt: bill.paymentSubmittedAt,
        bills: [],
        totalAmount: 0
      });
    }
    const invoice = invoices.get(key);
    invoice.bills.push({
      id: bill.id,
      billType: bill.billType,
      amount: decimal(bill.totalAmount),
      baseAmount: decimal(bill.baseAmount),
      lateFeeAccrued: decimal(bill.lateFeeAccrued),
      dueDate: bill.dueDate
    });
    invoice.totalAmount += decimal(bill.totalAmount);
  }
  res.json({ invoices: [...invoices.values()] });
});

router.patch("/landlord/payment-verifications/:billId", requireAuth, requireRole("LANDLORD"), async (req, res, next) => {
  const action = String(req.body.action || "").toUpperCase();
  if (!["APPROVE", "REJECT"].includes(action)) return res.status(400).json({ error: "Use APPROVE or REJECT" });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const selectedBill = await tx.paymentLedgerBill.findUnique({
        where: { id: req.params.billId },
        include: { subRoom: { include: { listing: true } }, member: true }
      });
      if (!selectedBill || selectedBill.subRoom.listing.ownerId !== req.user.id) {
        throw httpError("Bill not found", 404);
      }
      await lockFlatBilling(tx, selectedBill.subRoomId);
      if (selectedBill.status !== "AWAITING_VERIFICATION") {
        throw httpError("This bill is not awaiting landlord verification", 409);
      }
      const bills = await tx.paymentLedgerBill.findMany({
        where: {
          subRoomId: selectedBill.subRoomId,
          memberId: selectedBill.memberId,
          billingMonth: selectedBill.billingMonth,
          status: "AWAITING_VERIFICATION"
        }
      });
      if (!bills.length) throw httpError("No submitted bills remain to verify", 409);
      const now = new Date();
      const invoiceRef = `TXN-${selectedBill.billingMonth.replace("-", "")}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
      const totalAmount = bills.reduce((sum, bill) => sum + decimal(bill.totalAmount), 0);

      if (action === "REJECT") {
        for (const bill of bills) {
          await tx.paymentLedgerBill.update({
            where: { id: bill.id },
            data: {
              status: bill.dueDate < now ? "OVERDUE" : "PENDING",
              paymentSubmittedAt: null,
              paymentVerifiedAt: null,
              paidAt: null,
              receiptRef: null
            }
          });
        }
        await tx.escrowTransaction.create({
          data: {
            ledgerBillId: selectedBill.id,
            userId: selectedBill.member.userId,
            subRoomId: selectedBill.subRoomId,
            memberId: selectedBill.memberId,
            type: "SIMULATED_PAYMENT_REJECTED",
            amount: totalAmount,
            referenceId: `REJ-${invoiceRef}`
          }
        });
        return { bills: [], invoiceRef: null, disbursement: null, totalAmount };
      }

      const claimed = await tx.paymentLedgerBill.updateMany({
        where: { id: { in: bills.map((bill) => bill.id) }, status: "AWAITING_VERIFICATION" },
        data: { status: "PAID", paidAt: now, paymentVerifiedAt: now, receiptRef: invoiceRef }
      });
      if (claimed.count !== bills.length) throw httpError("The submitted invoice changed before verification; refresh and try again", 409);
      await tx.escrowTransaction.create({
        data: {
          ledgerBillId: selectedBill.id,
          userId: selectedBill.member.userId,
          subRoomId: selectedBill.subRoomId,
          memberId: selectedBill.memberId,
          type: "COLLECTED",
          amount: totalAmount,
          referenceId: invoiceRef
        }
      });

      const monthBills = await tx.paymentLedgerBill.findMany({
        where: { subRoomId: selectedBill.subRoomId, billingMonth: selectedBill.billingMonth },
        select: { totalAmount: true, status: true }
      });
      let disbursement = null;
      if (monthBills.length && monthBills.every((bill) => bill.status === "PAID")) {
        await tx.dummyMeterReading.updateMany({
          where: {
            subRoomId: selectedBill.subRoomId,
            billingMonth: selectedBill.billingMonth,
            isVerified: false
          },
          data: { isVerified: true }
        });
        const payoutPrefix = `DISB-${selectedBill.billingMonth}-`;
        disbursement = await tx.escrowTransaction.findFirst({
          where: { subRoomId: selectedBill.subRoomId, type: "DISBURSED", referenceId: { startsWith: payoutPrefix } },
          select: { referenceId: true, amount: true }
        });
        if (!disbursement) {
          const amount = monthBills.reduce((sum, bill) => sum + decimal(bill.totalAmount), 0);
          const payout = await tx.escrowTransaction.create({
            data: {
              userId: selectedBill.subRoom.listing.ownerId,
              subRoomId: selectedBill.subRoomId,
              type: "DISBURSED",
              amount,
              referenceId: `${payoutPrefix}${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`
            }
          });
          disbursement = { referenceId: payout.referenceId, amount: payout.amount };
        }
      }
      const updatedBills = await tx.paymentLedgerBill.findMany({ where: { id: { in: bills.map((bill) => bill.id) } } });
      return { bills: updatedBills, invoiceRef, disbursement, totalAmount };
    });
    res.json({
      message: action === "APPROVE"
        ? "Monthly payment verified and marked complete."
        : "Payment submission rejected; no funds were transferred in this simulated payment flow.",
      bills: result.bills.map((bill) => ({
        id: bill.id,
        status: bill.status,
        totalAmount: decimal(bill.totalAmount),
        paidAt: bill.paidAt,
        receiptRef: bill.receiptRef
      })),
      receiptRef: result.invoiceRef,
      totalAmount: result.totalAmount,
      disbursed: Boolean(result.disbursement),
      disbursementReference: result.disbursement?.referenceId || null
    });
  } catch (error) {
    next(error);
  }
});

router.post("/landlord/flats/:flatId/meter-reading", requireAuth, requireRole("LANDLORD"), async (req, res, next) => {
  const schema = z.object({
    billingMonth: z.string().refine(validBillingMonth, "Billing month must use YYYY-MM format"),
    currentReading: z.coerce.number().nonnegative(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

  try {
    const flat = await prisma.subRoom.findUnique({
      where: { id: req.params.flatId },
      include: {
        listing: true,
        roomMembers: { where: { status: "APPROVED", isPermanent: true }, include: { user: { select: { fullName: true } } } },
        rentRevisions: {
          select: { previousRent: true, newRent: true, effectiveDate: true },
          orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }]
        }
      }
    });
    if (!flat || flat.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
    if (!flat.roomMembers.length) return res.status(400).json({ error: "Approve at least one permanent member before entering a meter reading" });

    const dueDate = parseDueDate(parsed.data.dueDate);

    const result = await prisma.$transaction(async (tx) => {
      await lockFlatBilling(tx, flat.id);
      const monthBills = await tx.paymentLedgerBill.findMany({
        where: { subRoomId: flat.id, billingMonth: parsed.data.billingMonth },
        select: { status: true }
      });
      if (monthBills.some((bill) => bill.status === "PAID" || bill.status === "AWAITING_VERIFICATION")) {
        throw httpError("This month's bills are already paid or awaiting verification and cannot be changed", 409);
      }
      const unverifiedPreviousReading = await tx.dummyMeterReading.findFirst({
        where: { subRoomId: flat.id, isVerified: false, billingMonth: { lt: parsed.data.billingMonth } },
        select: { billingMonth: true }
      });
      if (unverifiedPreviousReading) {
        throw httpError(`Verify all payments for ${unverifiedPreviousReading.billingMonth} before entering another month's reading`, 409);
      }
      const latestMeterReading = await tx.dummyMeterReading.findFirst({
        where: { subRoomId: flat.id, isVerified: true },
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
      });
      const previousReading = decimal(latestMeterReading?.currentReading);
      if (parsed.data.currentReading < previousReading) {
        throw httpError("Current reading must be greater than or equal to the last verified reading", 400);
      }

      const ratePerUnit = 8;
      const unitsConsumed = parsed.data.currentReading - previousReading;
      const totalElectricityAmount = Math.round((unitsConsumed * ratePerUnit + Number.EPSILON) * 100) / 100;
      const allocations = splitAmount(totalElectricityAmount, flat.roomMembers, "utilitySharePercent");
      const existingReading = await tx.dummyMeterReading.findFirst({
        where: { subRoomId: flat.id, billingMonth: parsed.data.billingMonth },
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
      });
      const readingData = {
        listingId: flat.listingId,
        subRoomId: flat.id,
        previousReading,
        currentReading: parsed.data.currentReading,
        unitsConsumed,
        ratePerUnit,
        flatRentAmount: rentForBillingMonth(flat, parsed.data.billingMonth),
        calculatedCost: totalElectricityAmount,
        billingMonth: parsed.data.billingMonth,
        sourceType: "MANUAL",
        isVerified: false,
        recordedAt: new Date()
      };
      const reading = existingReading
        ? await tx.dummyMeterReading.update({ where: { id: existingReading.id }, data: readingData })
        : await tx.dummyMeterReading.create({ data: readingData });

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
        if (existing?.status === "PAID" || existing?.status === "AWAITING_VERIFICATION") {
          throw httpError(`${member.user.fullName}'s electricity bill for this month is already paid or awaiting verification`, 409);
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

      return { reading, bills, previousReading, unitsConsumed, ratePerUnit, totalElectricityAmount };
    });

    res.status(201).json({
      message: "Meter reading saved and electricity bills updated",
      reading: {
        id: result.reading.id,
        billingMonth: result.reading.billingMonth,
        previousReading: result.previousReading,
        currentReading: decimal(result.reading.currentReading),
        unitsConsumed: result.unitsConsumed,
        ratePerUnit: result.ratePerUnit,
        totalElectricityAmount: result.totalElectricityAmount,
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
    if (error.status) return res.status(error.status).json({ error: error.message });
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
      include: {
        listing: true,
        roomMembers: { where: { status: "APPROVED", isPermanent: true } },
        rentRevisions: {
          select: { previousRent: true, newRent: true, effectiveDate: true },
          orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }]
        }
      }
    });
    if (!flat || flat.listing.ownerId !== req.user.id) return res.status(404).json({ error: "Flat not found" });
    if (!flat.roomMembers.length) return res.status(400).json({ error: "Approve at least one permanent member before generating bills" });

    const dueDate = parseDueDate(parsed.data.dueDate);
    const charges = [
      { billType: "RENT", amount: rentForBillingMonth(flat, parsed.data.billingMonth), shareField: "rentSharePercent" },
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
      const monthBills = await tx.paymentLedgerBill.findMany({
        where: { subRoomId: bill.subRoomId, memberId: bill.memberId, billingMonth: bill.billingMonth }
      });
      if (monthBills.some((monthBill) => monthBill.status === "AWAITING_VERIFICATION")) {
        throw httpError("This month's payment is already awaiting landlord verification", 409);
      }
      const payableBills = monthBills.filter((monthBill) => ["PENDING", "OVERDUE"].includes(monthBill.status));
      if (!payableBills.length) throw httpError("This month's invoice is not currently payable", 409);

      const submittedAt = new Date();
      const referenceId = `SUB-${bill.billingMonth.replace("-", "")}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
      const claimedBills = await tx.paymentLedgerBill.updateMany({
        where: {
          id: { in: payableBills.map((monthBill) => monthBill.id) },
          status: { in: ["PENDING", "OVERDUE"] }
        },
        data: { status: "AWAITING_VERIFICATION", paymentSubmittedAt: submittedAt }
      });
      if (claimedBills.count !== payableBills.length) {
        throw httpError("This month's invoice changed before submission; refresh and try again", 409);
      }
      const updatedBills = await tx.paymentLedgerBill.findMany({
        where: { id: { in: payableBills.map((monthBill) => monthBill.id) } }
      });
      const invoiceTotal = updatedBills.reduce((sum, monthBill) => sum + decimal(monthBill.totalAmount), 0);
      await tx.escrowTransaction.create({
        data: {
          ledgerBillId: updatedBills[0].id,
          userId: req.user.id,
          subRoomId: bill.subRoomId,
          memberId: bill.memberId,
          type: "SIMULATED_PAYMENT_SUBMITTED",
          amount: invoiceTotal,
          referenceId
        }
      });
      return { bills: updatedBills, referenceId, invoiceTotal };
    });

    res.json({
      bills: result.bills.map((monthBill) => ({
        id: monthBill.id,
        status: monthBill.status,
        billType: monthBill.billType,
        billingMonth: monthBill.billingMonth,
        totalAmount: decimal(monthBill.totalAmount),
        paymentSubmittedAt: monthBill.paymentSubmittedAt
      })),
      paymentReference: result.referenceId,
      invoiceTotal: result.invoiceTotal,
      message: "Simulated payment submitted and awaiting landlord verification. No real money was charged."
    });
  } catch (error) {
    next(error);
  }
});

router.get("/bills/:billId/invoice.pdf", requireAuth, async (req, res, next) => {
  try {
    const bill = await prisma.paymentLedgerBill.findUnique({
      where: { id: req.params.billId },
      include: {
        member: { include: { user: true } },
        subRoom: { include: { listing: { include: { owner: true } } } }
      }
    });
    if (!bill) return res.status(404).json({ error: "Bill not found" });
    const isTenant = bill.member.userId === req.user.id;
    const isLandlord = bill.subRoom.listing.ownerId === req.user.id;
    if (!isTenant && !isLandlord && req.user.accountType !== "ADMIN") {
      return res.status(403).json({ error: "You are not allowed to download this invoice" });
    }

    const [bills, meterReading] = await Promise.all([
      prisma.paymentLedgerBill.findMany({
        where: {
          subRoomId: bill.subRoomId,
          memberId: bill.memberId,
          billingMonth: bill.billingMonth
        },
        orderBy: { billType: "asc" }
      }),
      prisma.dummyMeterReading.findFirst({
        where: { subRoomId: bill.subRoomId, billingMonth: bill.billingMonth },
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
      })
    ]);
    const tenant = bill.member.user;
    const flat = bill.subRoom;
    const property = flat.listing;
    const formatAmount = (value) => `₹${decimal(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const total = bills.reduce((sum, item) => sum + decimal(item.totalAmount), 0);
    const paymentStatus = bills.every((item) => item.status === "PAID")
      ? "COMPLETED"
      : bills.some((item) => item.status === "AWAITING_VERIFICATION")
        ? "AWAITING LANDLORD VERIFICATION"
        : "UNPAID";
    const filename = `Rentify-Invoice-${bill.billingMonth}-${bill.memberId.slice(0, 8)}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "no-store");
    const document = new PDFDocument({ size: "A4", margin: 48, info: { Title: "Rentify Monthly Rent Invoice" } });
    document.pipe(res);
    document.font(receiptFontPath);
    document.fontSize(22).fillColor("#0f172a").text("Rentify Monthly Invoice");
    document.moveDown(0.5).fontSize(10).fillColor("#334155")
      .text(`Billing month: ${bill.billingMonth}`)
      .text(`Invoice status: ${paymentStatus}`)
      .text(`Due date: ${new Date(bill.dueDate).toLocaleDateString("en-IN")}`);
    document.moveDown().fontSize(13).fillColor("#0f172a").text("Member");
    document.fontSize(10).fillColor("#334155")
      .text(`Name: ${tenant.fullName}`)
      .text(`Email: ${tenant.email}`)
      .text(`Phone: ${tenant.phone}`);
    document.moveDown().fontSize(13).fillColor("#0f172a").text("Property");
    document.fontSize(10).fillColor("#334155")
      .text(`Landlord: ${property.owner.fullName}`)
      .text(`Property: ${property.title}`)
      .text(`Address: ${property.address}, ${property.city}`)
      .text(`Flat: ${flat.name || flat.roomName} · ${flat.floor || "Floor not specified"}`);
    document.moveDown().fontSize(13).fillColor("#0f172a").text("Monthly charges");
    document.fontSize(10).fillColor("#334155");
    for (const item of bills) {
      document.text(`${item.billType}: ${formatAmount(item.baseAmount)}${decimal(item.lateFeeAccrued) ? ` + late fee ${formatAmount(item.lateFeeAccrued)}` : ""} = ${formatAmount(item.totalAmount)}`);
    }
    if (meterReading) {
      document.moveDown(0.5).fontSize(11).fillColor("#0f172a").text("Electricity meter calculation");
      document.fontSize(10).fillColor("#334155")
        .text(`Flat monthly rent: ${formatAmount(meterReading.flatRentAmount)}`)
        .text(`Previous reading: ${decimal(meterReading.previousReading)} units`)
        .text(`Current reading: ${decimal(meterReading.currentReading)} units`)
        .text(`Units used: ${decimal(meterReading.unitsConsumed)} × ₹${decimal(meterReading.ratePerUnit)} = ${formatAmount(meterReading.calculatedCost)}`);
    }
    document.moveDown().fontSize(13).fillColor("#0f172a").text(`Total due: ${formatAmount(total)}`);
    if (bills.some((item) => item.status === "AWAITING_VERIFICATION")) {
      document.fontSize(10).fillColor("#334155").text("Payment has been submitted in simulation and is not complete until the landlord verifies it. No real money is processed.");
    } else if (paymentStatus === "COMPLETED") {
      document.fontSize(10).fillColor("#334155").text(`Landlord verified at: ${new Date(bill.paymentVerifiedAt || bill.paidAt).toLocaleString("en-IN")}`);
    } else {
      document.fontSize(10).fillColor("#334155").text("This invoice is not a payment receipt. It is complete only after landlord verification.");
    }
    document.end();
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
  try {
    const existing = await prisma.roomMember.findUnique({ where: { subRoomId_userId: { subRoomId: room.id, userId: req.user.id } } });
    if (existing?.status === "PENDING") return res.status(409).json({ error: "A pending request already exists for this room" });
    if (existing?.status === "APPROVED" && existing.isPermanent) return res.status(409).json({ error: "You are already a permanent member of this room" });
    if (existing?.status === "REJECTED") {
      await prisma.roomMember.updateMany({
        where: { id: existing.id, status: "REJECTED" },
        data: { status: "PENDING", isPermanent: false, joinedAt: null }
      });
    } else if (!existing) {
      await prisma.roomMember.create({ data: { subRoomId: room.id, userId: req.user.id, status: "PENDING", isPermanent: false } });
    }
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ error: "A room request already exists or is being submitted. Refresh your room list." });
    throw error;
  }
  res.status(201).json({ message: "Request sent to landlord — awaiting approval", roomCode });
});

router.get("/tenant/my-rooms", requireAuth, requireVerified, async (req, res) => {
  const activeRentDate = currentBillingMonthStart();
  const memberships = await prisma.roomMember.findMany({
    where: { userId: req.user.id },
    select: {
      id: true,
      subRoomId: true,
      status: true,
      isPermanent: true,
      joinedAt: true,
      createdAt: true,
      subRoom: {
        select: {
          id: true,
          name: true,
          roomName: true,
          floor: true,
          bhkSize: true,
          furnishing: true,
          monthlyRent: true,
          roomCode: true,
          listing: { select: { title: true } },
          rentRevisions: {
            where: { effectiveDate: { lte: activeRentDate } },
            select: { newRent: true },
            orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
            take: 1
          }
        }
      }
    },
    orderBy: { createdAt: "desc" }
  });
  const membershipIds = memberships.map((membership) => membership.id);
  const subRoomIds = [...new Set(memberships.map((membership) => membership.subRoomId))];
  const [bills, meterReadings, allBillTotals] = await Promise.all([
    membershipIds.length ? prisma.paymentLedgerBill.findMany({
      where: { memberId: { in: membershipIds } },
      select: {
        id: true,
        subRoomId: true,
        memberId: true,
        billType: true,
        billingMonth: true,
        totalAmount: true,
        baseAmount: true,
        lateFeeAccrued: true,
        status: true,
        dueDate: true,
        paidAt: true,
        paymentSubmittedAt: true,
        paymentVerifiedAt: true,
        receiptRef: true,
        createdAt: true
      },
      orderBy: { createdAt: "desc" }
    }) : [],
    subRoomIds.length ? prisma.dummyMeterReading.findMany({
      where: { subRoomId: { in: subRoomIds } },
      orderBy: [{ recordedAt: "desc" }, { id: "desc" }]
    }) : [],
    subRoomIds.length ? prisma.paymentLedgerBill.groupBy({
      by: ["subRoomId", "billingMonth", "billType"],
      where: { subRoomId: { in: subRoomIds } },
      _sum: { baseAmount: true }
    }) : []
  ]);
  const readingsByMonth = new Map();
  const billTotalsByMonth = new Map();
  for (const billGroup of allBillTotals) {
    const key = `${billGroup.subRoomId}:${billGroup.billingMonth}`;
    if (!billTotalsByMonth.has(key)) billTotalsByMonth.set(key, { rentAmount: 0, electricityAmount: 0 });
    const totals = billTotalsByMonth.get(key);
    if (billGroup.billType === "RENT") totals.rentAmount = decimal(billGroup._sum.baseAmount);
    if (billGroup.billType === "ELECTRICITY") totals.electricityAmount = decimal(billGroup._sum.baseAmount);
  }
  for (const reading of meterReadings) {
    const key = `${reading.subRoomId}:${reading.billingMonth}`;
    if (!readingsByMonth.has(key)) {
      const billTotals = billTotalsByMonth.get(key) || { rentAmount: 0, electricityAmount: 0 };
      readingsByMonth.set(key, {
        previousReading: decimal(reading.previousReading),
        currentReading: decimal(reading.currentReading),
        unitsConsumed: decimal(reading.unitsConsumed),
        ratePerUnit: decimal(reading.ratePerUnit),
        electricityAmount: decimal(reading.calculatedCost) || billTotals.electricityAmount,
        rentAmount: decimal(reading.flatRentAmount) || billTotals.rentAmount,
        isVerified: reading.isVerified
      });
    }
  }
  const billsByMembership = new Map();
  for (const bill of bills) {
    if (!billsByMembership.has(bill.memberId)) billsByMembership.set(bill.memberId, []);
    billsByMembership.get(bill.memberId).push(bill);
  }
  const result = memberships.map((membership) => ({
    membershipId: membership.id,
    status: membership.status,
    isPermanent: membership.isPermanent,
    badge: membership.status === "PENDING" ? "PENDING APPROVAL" : membership.status === "APPROVED" && membership.isPermanent ? "PERMANENT MEMBER" : "REJECTED",
    joinedAt: membership.joinedAt,
    flat: {
      id: membership.subRoom.id, name: membership.subRoom.name || membership.subRoom.roomName, floor: membership.subRoom.floor,
      bhkSize: membership.subRoom.bhkSize, furnishing: membership.subRoom.furnishing,
      monthlyRent: decimal(membership.subRoom.rentRevisions[0]?.newRent ?? membership.subRoom.monthlyRent),
      roomCode: membership.subRoom.roomCode, propertyTitle: membership.subRoom.listing.title
    },
    bills: (billsByMembership.get(membership.id) || []).map((bill) => ({
      id: bill.id, month: bill.billingMonth, billType: bill.billType, amount: decimal(bill.totalAmount),
      baseAmount: decimal(bill.baseAmount), lateFeeAccrued: decimal(bill.lateFeeAccrued),
      status: bill.status, dueDate: bill.dueDate, paidAt: bill.paidAt,
      paymentSubmittedAt: bill.paymentSubmittedAt, paymentVerifiedAt: bill.paymentVerifiedAt,
      receiptRef: bill.receiptRef,
      meterReading: readingsByMonth.get(`${membership.subRoomId}:${bill.billingMonth}`) || null
    }))
  }));
  res.json({ rooms: result });
});
