import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { sendTravelServiceExpiryReminderEmail } from "@/app/api/_lib/adminMail";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function parseJsonObject(value: unknown): Record<string, any> {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    if (parsed && typeof parsed === "object") return parsed as Record<string, any>;
  } catch {}
  return {};
}

function addBusinessDays(date: Date, days: number) {
  const d = new Date(date);
  let remaining = days;
  while (remaining > 0) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) remaining -= 1;
  }
  return d;
}

function businessDaysBetween(from: Date, to: Date) {
  let count = 0;
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  if (end < start) return -1;
  const cursor = new Date(start);
  while (cursor < end) {
    cursor.setDate(cursor.getDate() + 1);
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) count += 1;
  }
  return count;
}

function getBaseUrl(req: Request) {
  const envBase = String(
    process.env.FRONTEND_URL ??
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "",
  ).trim();
  if (envBase) return envBase.replace(/\/$/, "");
  const origin = req.headers.get("origin");
  return String(origin ?? "").replace(/\/$/, "");
}

export async function GET(req: Request) {
  try {
    const cronSecret = String(process.env.CRON_SECRET ?? "").trim();
    if (cronSecret) {
      const auth = String(req.headers.get("authorization") ?? "");
      const vercelToken = String(req.headers.get("x-vercel-cron-auth-token") ?? "");
      const ok = auth === `Bearer ${cronSecret}` || vercelToken === cronSecret;
      if (!ok) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const baseUrl = getBaseUrl(req);
    if (!baseUrl) return NextResponse.json({ ok: false, error: "Missing frontend base URL" }, { status: 500 });

    const rows = await prisma.$queryRawUnsafe<Array<{ id: string; email: string | null; "whatSearching": string | null; "whatStop": string | null; "createdAt": Date }>>(
      `SELECT id, email, "whatSearching", "whatStop", "createdAt" FROM travel_services ORDER BY "createdAt" DESC LIMIT 2000`,
    );

    let sent = 0;
    let scanned = 0;
    const now = new Date();

    for (const row of rows) {
      scanned += 1;
      const email = String(row.email ?? "").trim();
      if (!email) continue;

      const extra = parseJsonObject(row.whatSearching);
      const status = String(row.whatStop ?? extra.whatStop ?? extra.status ?? "").trim().toLowerCase();
      if (!["aprobado", "approved", "active", "activo"].includes(status)) continue;

      const planType = String(extra.publicationPlan ?? "basic_free").toLowerCase();
      const durationCalendarDays = planType === "featured" ? 120 : 60;
      const explicitExpiry = String(extra.expirationAt ?? extra.featuredExpiresAt ?? "").trim();
      const baseDate = new Date(String(extra.approvedAt ?? row.createdAt));
      const fallbackExpiry = new Date(baseDate);
      fallbackExpiry.setDate(fallbackExpiry.getDate() + durationCalendarDays);
      const expiresAt = explicitExpiry ? new Date(explicitExpiry) : fallbackExpiry;
      if (Number.isNaN(expiresAt.getTime())) continue;

      const calendarDaysLeft = Math.ceil((expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      if (calendarDaysLeft < 0 || calendarDaysLeft > 3) continue;

      const reminderKey = `${expiresAt.toISOString().slice(0, 10)}:${planType}:3bd`;
      if (String(extra.lastReminderKey ?? "") === reminderKey) continue;

      const serviceId = String(row.id);
      const locale = String(extra.locale ?? "es");
      const publicationName = String(extra.name ?? extra.profileName ?? "").trim() || null;
      const keepFreeUrl = `${baseUrl}/?featuredPayment=keep_free&serviceId=${encodeURIComponent(serviceId)}`;
      const featuredOneTimeUrl = `${baseUrl}/featured-payment-launch?serviceId=${encodeURIComponent(serviceId)}&planType=featured_120d&state=renew`;

      await sendTravelServiceExpiryReminderEmail({
        email,
        locale,
        publicationName,
        expirationIso: expiresAt.toISOString(),
        recipientName: String(extra.name ?? "").trim(),
        keepFreeUrl,
        featuredOneTimeUrl,
      }).catch(() => null);

      extra.lastReminderKey = reminderKey;
      extra.lastReminderAt = new Date().toISOString();
      await prisma.$executeRawUnsafe(
        `
          UPDATE travel_services
          SET "whatSearching" = $2,
              "updatedAt" = NOW()
          WHERE id = $1
        `,
        serviceId,
        JSON.stringify(extra),
      );
      sent += 1;
    }

    return NextResponse.json({ ok: true, scanned, sent });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
