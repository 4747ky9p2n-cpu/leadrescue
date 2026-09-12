import { prisma } from "../prisma/client.js";
import { sendPilotInquiryNotification } from "./emailService.js";

const MAX_ATTEMPTS = 8;
let running = false;

export async function notifyPendingPilotInquiries() {
  if (running) return;
  running = true;
  try {
    const inquiries = await prisma.pilotInquiry.findMany({
      where: { notificationStatus: "pending", notificationAttempts: { lt: MAX_ATTEMPTS } },
      orderBy: { createdAt: "asc" },
      take: 10,
    });
    for (const inquiry of inquiries) {
      try {
        await sendPilotInquiryNotification(inquiry);
        await prisma.pilotInquiry.update({ where: { id: inquiry.id }, data: { notificationStatus: "sent", notificationAttempts: { increment: 1 }, notificationLastError: null, operatorNotifiedAt: new Date() } });
      } catch (error) {
        await prisma.pilotInquiry.update({ where: { id: inquiry.id }, data: { notificationAttempts: { increment: 1 }, notificationLastError: String(error.message || error).slice(0, 500) } });
        console.error(`[pilot-inquiry] Notification attempt failed for ${inquiry.id}:`, error.message);
      }
    }
  } finally {
    running = false;
  }
}

export function startPilotInquiryNotificationScheduler() {
  const timer = setInterval(() => notifyPendingPilotInquiries().catch((error) => console.error("[pilot-inquiry] Retry scan failed:", error.message)), 60_000);
  timer.unref();
  setTimeout(() => notifyPendingPilotInquiries().catch((error) => console.error("[pilot-inquiry] Initial notification scan failed:", error.message)), 1_000).unref();
}
