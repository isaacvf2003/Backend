import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { updateTravelServicePaymentByReference } from "../../_lib/travelServiceBilling";
import { sendTravelServicePaymentAdminEmail } from "@/app/api/_lib/adminMail";

function normalizePaymentStatus(raw: string) {
  const status = String(raw ?? "").trim().toLowerCase();
  if (["paid", "approved", "success", "completed"].includes(status)) return "paid" as const;
  if (["processing", "pending", "in_process", "authorized"].includes(status)) return "processing" as const;
  if (["cancelled", "canceled", "rejected", "failed", "error"].includes(status)) return "failed" as const;
  return "pending" as const;
}

export async function POST(req: Request) {
  const raw = await req.json().catch(() => ({} as Record<string, unknown>));
  try {
    const externalReference = String(
      (raw as any)?.external_reference ??
      (raw as any)?.data?.external_reference ??
      "",
    ).trim();
    const providerPaymentId = String((raw as any)?.id ?? (raw as any)?.payment_id ?? "").trim() || null;
    const rawStatus = String((raw as any)?.status ?? (raw as any)?.data?.status ?? "").trim();
    const normalized = normalizePaymentStatus(rawStatus);

    if (!externalReference) {
      return NextResponse.json({ ok: true, ignored: true, reason: "missing external_reference" });
    }

    await updateTravelServicePaymentByReference(externalReference, {
      status: normalized,
      providerPaymentId,
      raw,
      paidAt: normalized === "paid" ? new Date() : null,
    });

    const paymentRows = await prisma.$queryRawUnsafe<Array<{ service_id: string; payment_type: string | null; plan_type: string | null }>>(
      `SELECT service_id, payment_type, plan_type FROM travel_service_payments WHERE external_reference = $1 LIMIT 1`,
      externalReference,
    );
    const serviceId = String(paymentRows[0]?.service_id ?? "").trim();
    const paymentType = String(paymentRows[0]?.payment_type ?? "").trim().toLowerCase();
    const planType = String(paymentRows[0]?.plan_type ?? "").trim().toLowerCase();

    if (serviceId) {
      if (normalized === "paid") {
        const until = new Date();
        const isMonthlyPlan = planType === "featured_monthly" || paymentType === "monthly";
        until.setDate(until.getDate() + (isMonthlyPlan ? 30 : 120));
        await prisma.$executeRawUnsafe(
          `
            UPDATE travel_services
            SET "whatSearching" = COALESCE("whatSearching",'{}')::jsonb || $2::jsonb,
                "updatedAt" = NOW()
            WHERE id = $1
          `,
          serviceId,
          JSON.stringify({
            paymentStatus: "paid",
            paymentType: isMonthlyPlan ? "monthly" : "one_time",
            planType: isMonthlyPlan ? "featured_monthly" : "featured_120d",
            featuredPaidAt: new Date().toISOString(),
            featuredExpiresAt: until.toISOString(),
            publicationPlan: isMonthlyPlan ? "monthly" : "featured",
          }),
        );
      } else if (normalized === "failed") {
        await prisma.$executeRawUnsafe(
          `
            UPDATE travel_services
            SET "whatSearching" = COALESCE("whatSearching",'{}')::jsonb || $2::jsonb,
                "updatedAt" = NOW()
            WHERE id = $1
          `,
          serviceId,
          JSON.stringify({
            paymentStatus: "failed",
            paymentType: paymentType || "one_time",
            planType: planType || "featured_120d",
          }),
        );
      }

      const serviceRows = await prisma.$queryRawUnsafe<Array<{ email: string | null }>>(
        `SELECT email FROM travel_services WHERE id = $1 LIMIT 1`,
        serviceId,
      );
      const email = String(serviceRows[0]?.email ?? "").trim();
      await sendTravelServicePaymentAdminEmail({
        serviceId,
        provider: "dlocalgo",
        status: normalized,
        payerEmail: email || null,
        externalReference,
        providerPaymentId,
      }).catch(() => null);
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
