import jwt from "jsonwebtoken";
import { prisma } from "./db.js";

export const ACCESS_TOKEN_LIFETIME_SECONDS = 10 * 60;
export const ACCESS_TOKEN_COOKIE_MAX_AGE_MS = ACCESS_TOKEN_LIFETIME_SECONDS * 1000;

export function signAccessToken(user) {
  return jwt.sign({ sub: user.id, role: user.role || "TENANT" }, process.env.JWT_ACCESS_SECRET, {
    expiresIn: ACCESS_TOKEN_LIFETIME_SECONDS
  });
}

export function signRefreshToken(user) {
  return jwt.sign({ sub: user.id }, process.env.JWT_REFRESH_SECRET, { expiresIn: "7d" });
}

export async function requireAuth(req, res, next) {
  try {
    const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const token = req.cookies?.accessToken || bearer;
    if (!token) return res.status(401).json({ error: "Authentication required" });
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) return res.status(401).json({ error: "User no longer exists" });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session" });
  }
}

export function requireRole(...roles) {
  return async (req, res, next) => {
    const memberships = await prisma.membership.findMany({
      where: { userId: req.user.id, status: "APPROVED" }
    });
    const roomMembers = await prisma.roomMember.findMany({
      where: { userId: req.user.id, status: "APPROVED", isPermanent: true },
      select: { role: true }
    });
    const landlordOwned = await prisma.listing.findFirst({ where: { ownerId: req.user.id } });
    const effectiveRoles = new Set(["TENANT"]);
    if (req.user.accountType === "ADMIN") effectiveRoles.add("ADMIN");
    if (req.user.accountType === "LANDLORD") effectiveRoles.add("LANDLORD");
    if (landlordOwned) effectiveRoles.add("LANDLORD");
    if (memberships.some((membership) => membership.role === "FLAT_ADMIN") ||
      roomMembers.some((member) => member.role === "FLAT_ADMIN")) effectiveRoles.add("FLAT_ADMIN");
    if (req.params.id) {
      const owned = await prisma.listing.findUnique({ where: { id: req.params.id }, select: { ownerId: true } });
      if (owned?.ownerId === req.user.id) effectiveRoles.add("LANDLORD");
    }
    if (!roles.some((role) => effectiveRoles.has(role))) {
      return res.status(403).json({ error: "You are not allowed to perform this action" });
    }
    next();
  };
}

export function requireVerified(req, res, next) {
  if (req.user.kycStatus !== "VERIFIED") {
    return res.status(403).json({ error: "KYC verification is required" });
  }
  next();
}
