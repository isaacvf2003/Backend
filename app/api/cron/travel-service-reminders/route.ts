import { deliverMailEvent, retryReceipts } from "@/app/api/_lib/mailDelivery";
import { prunePublicationMetricDedup } from "@/app/api/_lib/publicationMetrics";
import { createRenewalLinks } from "@/app/api/_lib/providerRenewalLinks";
import { reconcilePromoReservations } from "@/app/api/_lib/reconcilePromoReservations";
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
  return "https://www.travelgrin.com";
}

export async function GET(req: Request) {
  try {
    const cronSecret = String(process.env.CRON_SECRET ?? "").trim();
    if (!cronSecret) return NextResponse.json({ ok: false, error: "Tarea programada no configurada." }, { status: 503 });
    {
      const auth = String(req.headers.get("authorization") ?? "");
      const vercelToken = String(req.headers.get("x-vercel-cron-auth-token") ?? "");
      const ok = auth === `Bearer ${cronSecret}` || vercelToken === cronSecret;
      if (!ok) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const receiptDelivery = await retryReceipts().catch(() => ({sent:0,failed:1}));
    await prunePublicationMetricDedup().catch(() => null);
    const couponReconciliation = await reconcilePromoReservations().catch(() => ({ checked: 0, errors: 1 }));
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
      const configuredDays = Number(extra.planDurationDays ?? 120);
      const durationCalendarDays = planType === "featured" && Number.isSafeInteger(configuredDays) && configuredDays > 0 ? configuredDays : 60;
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
      const linkedId = String(extra.sourcePublicationId ?? "").trim();
      const fallbackUrl = new URL("/panel-oferente", baseUrl).toString();
      let keepFreeUrl = fallbackUrl;
      let featuredOneTimeUrl = fallbackUrl;
      try {
        const matching = await prisma.$queryRaw<Array<{ id: string; expiration: Date | null }>>`
          SELECT id, expiration FROM publications WHERE LOWER(TRIM(COALESCE(fields->>'providerEmail',''))) = ${email.trim().toLowerCase()}
            AND status IN ('active','expired')
            AND (fields->>'sourceServiceId' = ${serviceId} OR fields->>'relatedSubmissionId' = ${serviceId}
              OR fields->>'serviceId' = ${serviceId} OR id = ${serviceId}
              OR (id = ${linkedId} AND ${linkedId} <> ''))
        `;
        // Ambiguous legacy associations still get a reminder, with authenticated portal access instead.
        if (matching.length === 1 && matching[0].expiration && Math.abs(new Date(matching[0].expiration).getTime() - expiresAt.getTime()) <= 60000) {
          const links = await createRenewalLinks(email, serviceId, matching[0].id);
          const localized = (link: string) => {
            const url = new URL(link);
            url.searchParams.set("locale", ["es","en","pt","it"].includes(locale) ? locale : "es");
            return url.toString();
          };
          keepFreeUrl = localized(links.renew_free);
          featuredOneTimeUrl = localized(links.renew_featured);
        }
      } catch {
        // Do not suppress a valid expiry notification if token generation fails.
      }

      try {
      const delivery = await deliverMailEvent(`expiry:${serviceId}:${reminderKey}:${email.toLowerCase()}`, "expiry", () => sendTravelServiceExpiryReminderEmail({
        email,
        locale,
        publicationName,
        expirationIso: expiresAt.toISOString(),
        recipientName: String(extra.name ?? "").trim(),
        keepFreeUrl,
        featuredOneTimeUrl,
      }));
      if (delivery !== "sent") continue;
      } catch {
        // Retry during the next existing cron run; never mark a failed send as delivered.
        continue;
      }

      const reminderPatch = { lastReminderKey: reminderKey, lastReminderAt: new Date().toISOString() };
      await prisma.$executeRawUnsafe(
        `
          UPDATE travel_services
          SET "whatSearching" = (COALESCE(NULLIF("whatSearching", ''), '{}')::jsonb || $2::jsonb)::text,
              "updatedAt" = NOW()
          WHERE id = $1 AND LOWER(email) = LOWER($3) AND "whatSearching" IS NOT DISTINCT FROM $4
        `,
        serviceId,
        JSON.stringify(reminderPatch), email, row.whatSearching,
      );
      sent += 1;
    }

    return NextResponse.json({ ok: true, scanned, sent, couponReconciliation, receiptDelivery });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
