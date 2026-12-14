import cron from "node-cron";
import { prisma } from "./db.js";

const kolkataDateParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

function kolkataDateKey(date) {
  const parts = Object.fromEntries(kolkataDateParts.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function kolkataDayStart(dateKey) {
  return new Date(`${dateKey}T00:00:00.000+05:30`);
}

function roundAmount(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function applyLateFees({ flatId } = {}) {
  const now = new Date();
  const todayKey = kolkataDateKey(now);
  const dayStart = kolkataDayStart(todayKey);
  const [flatBills, legacyBills] = await Promise.all([
    prisma.paymentLedgerBill.findMany({
      where: { status: { in: ["PENDING", "OVERDUE"] }, ...(flatId ? { subRoomId: flatId } : {}) },
      include: { subRoom: { select: { dailyLateFee: true, gracePeriodDays: true } } }
    }),
    flatId ? Promise.resolve([]) : prisma.monthlyMasterBill.findMany({
      where: { dueDate: { lt: now }, status: { not: "PAID" } },
      include: { listing: true, splitBills: true }
    })
  ]);
  let ledgerUpdated = 0;
  let legacyUpdated = 0;

  await prisma.$transaction(async (tx) => {
    for (const bill of flatBills) {
      const dailyFee = Number(bill.subRoom.dailyLateFee);
      if (dailyFee <= 0) continue;
      const dueDateKey = bill.dueDate.toISOString().slice(0, 10);
      const firstChargeableDay = addDays(dueDateKey, bill.subRoom.gracePeriodDays + 1);
      if (todayKey < firstChargeableDay) continue;

      const claim = await tx.paymentLedgerBill.updateMany({
        where: {
          id: bill.id,
          status: { in: ["PENDING", "OVERDUE"] },
          OR: [{ lastLateFeeAppliedAt: null }, { lastLateFeeAppliedAt: { lt: dayStart } }]
        },
        data: { lastLateFeeAppliedAt: now, status: "OVERDUE" }
      });
      if (claim.count !== 1) continue;

      const lateFeeAccrued = roundAmount(Number(bill.lateFeeAccrued) + dailyFee);
      const totalAmount = roundAmount(Number(bill.baseAmount) + lateFeeAccrued);
      await tx.paymentLedgerBill.update({
        where: { id: bill.id },
        data: { lateFeeAccrued, totalAmount, amount: totalAmount, status: "OVERDUE" }
      });
      ledgerUpdated += 1;
    }

    for (const bill of legacyBills) {
      for (const splitBill of bill.splitBills) {
        if (splitBill.status === "PAID_LOCKED") continue;
        const claim = await tx.splitBill.updateMany({
          where: {
            id: splitBill.id,
            status: { not: "PAID_LOCKED" },
            OR: [{ lastLateFeeAppliedAt: null }, { lastLateFeeAppliedAt: { lt: dayStart } }]
          },
          data: { lastLateFeeAppliedAt: now, status: "OVERDUE" }
        });
        if (claim.count !== 1) continue;
        const lateFeeAccrued = roundAmount(Number(splitBill.lateFeeAccrued) + Number(bill.listing.dailyLateFeeAmount));
        await tx.splitBill.update({
          where: { id: splitBill.id },
          data: {
            lateFeeAccrued,
            totalPayable: roundAmount(Number(splitBill.rentShareAmount) + Number(splitBill.utilityShareAmount) + lateFeeAccrued),
            status: "OVERDUE"
          }
        });
        legacyUpdated += 1;
      }
      await tx.monthlyMasterBill.update({
        where: { id: bill.id },
        data: { status: "OVERDUE" }
      });
    }
  });

  return {
    checked: flatBills.length + legacyBills.length,
    updated: ledgerUpdated + legacyUpdated,
    flatLedgerUpdated: ledgerUpdated,
    legacySplitUpdated: legacyUpdated,
    billingDate: todayKey
  };
}

export function startLateFeeCron() {
  cron.schedule("5 0 * * *", () => {
    applyLateFees().catch((error) => console.error("Late fee engine failed:", error));
  }, { timezone: "Asia/Kolkata" });
}
