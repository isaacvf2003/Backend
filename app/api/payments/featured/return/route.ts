import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getDlocalGoPayment } from "@/app/api/_lib/dlocalgo";
import { getLatestTravelServicePaymentByServiceId } from "../../../_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "../../../_lib/travelServicePaymentFlow";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function parseJsonObject(value: unknown): Record<string, any> {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    if (parsed && typeof parsed === "object") return parsed as Record<string, any>;
  } catch {}
  return {};
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const serviceId = String(body?.serviceId ?? "").trim();
    const returnStatus = String(body?.status ?? "").trim().toLowerCase();
    if (!serviceId) {
      return NextResponse.json({ ok: false, error: "serviceId required" }, { status: 400 });
    }

    if (returnStatus === "keep_free") {
      const rows = await prisma.$queryRawUnsafe<Array<{ id: string; email: string | null; whatSearching: string | null }>>(
        `SELECT id, email, "whatSearching" FROM travel_services WHERE id = $1 LIMIT 1`,
        serviceId,
      );
      if (!rows[0]) {
        return NextResponse.json({ ok: false, error: "service not found" }, { status: 404 });
      }

      const extra = parseJsonObject(rows[0].whatSearching);
      const now = new Date();
      const currentExpiry = extra.expirationAt ? new Date(String(extra.expirationAt)) : null;
      const baseDate = currentExpiry && currentExpiry.getTime() > now.getTime() ? currentExpiry : now;
      const newExpiry = new Date(baseDate);
      newExpiry.setDate(newExpiry.getDate() + 60);
      const newExpiryIso = newExpiry.toISOString();

      extra.expirationAt = newExpiryIso;
      extra.publicationPlan = "basic_free";
      extra.planType = "basic_free";
      extra.lastRenewedAt = now.toISOString();
      extra.lastReminderKey = null;

      await prisma.$executeRawUnsafe(
        `
          UPDATE travel_services
          SET "whatSearching" = $2::jsonb,
              status = 'aprobado',
              "updatedAt" = NOW()
          WHERE id = $1
        `,
        serviceId,
        JSON.stringify(extra),
      );

      const sourcePublicationId = String(extra.sourcePublicationId ?? "").trim();
      const freeRenewalPatch = {
        lastRenewedAt: now.toISOString(),
        expirationAt: newExpiryIso,
        publicationPlan: "basic_free",
        planType: "basic_free",
        requestedPlan: "basic_free",
        isPaid: false,
      };

      await prisma.$executeRawUnsafe(
        `
          UPDATE publications
          SET expiration = $1,
              status = 'active',
              featured = false,
              fields = COALESCE(fields, '{}'::jsonb) || $2::jsonb,
              "updatedAt" = NOW()
          WHERE COALESCE(fields->>'sourceServiceId', '') = $3
             OR COALESCE(fields->>'relatedSubmissionId', '') = $3
             OR COALESCE(fields->>'serviceId', '') = $3
             OR id = $3
             OR ($4 != '' AND id = $4)
        `,
        newExpiryIso,
        JSON.stringify(freeRenewalPatch),
        serviceId,
        sourcePublicationId,
      );

      return NextResponse.json({
        ok: true,
        status: "keep_free",
        expirationAt: newExpiryIso,
      });
    }

    const payment = await getLatestTravelServicePaymentByServiceId(serviceId);
    if (!payment) {
      return NextResponse.json({ ok: false, error: "payment not found" }, { status: 404 });
    }
    if (payment.status === "paid" || payment.paidAt) {
      return NextResponse.json({ ok: true, status: "paid" });
    }
    if (!payment.providerPaymentId) {
      const successfulReturn = ["success", "approved", "paid", "completed", "ok"].includes(returnStatus);
      if (payment.planType !== "featured_monthly" && !successfulReturn) {
        return NextResponse.json({ ok: false, error: "provider payment id missing" }, { status: 409 });
      }
      const alreadyPaidMonthly = Boolean(payment.paidAt);
      const cancelledByLauncher = ["abandoned", "launch_cancel", "closed"].includes(returnStatus);
      const normalizedReturn = alreadyPaidMonthly
        ? "paid"
        : ["success", "approved", "paid", "completed", "ok"].includes(returnStatus)
          ? "paid"
          : ["cancel", "cancelled", "canceled", "back"].includes(returnStatus)
            ? "paid"
            : cancelledByLauncher || ["failed", "error", "no_payment", "not_found"].includes(returnStatus)
              ? "cancelled"
              : "paid";
      const syntheticProviderPayment = {
        id: payment.providerPaymentId || payment.externalReference,
        status: normalizedReturn,
        redirectUrl: payment.checkoutUrl,
        merchantCheckoutToken: payment.merchantCheckoutToken,
        orderId: payment.externalReference,
        country: null,
        currency: payment.currency,
        amount: payment.amount,
        raw: {
          monthlySubscriptionFlow: true,
          returnStatus,
          externalReference: payment.externalReference,
          checkoutUrl: payment.checkoutUrl,
          existingRaw: payment.raw ?? null,
        },
      };
      const result = await applyResolvedTravelServicePayment(payment, syntheticProviderPayment, {
        returnStatus,
        source: "checkout_return",
      });
      return NextResponse.json({
        ok: true,
        status: result.normalizedStatus,
      });
    }

    let providerPayment;
    try {
      providerPayment = await getDlocalGoPayment(payment.providerPaymentId);
    } catch (error) {
      if (["cancel", "cancelled", "canceled", "back"].includes(returnStatus)) {
        throw error;
      }
      return NextResponse.json({
        ok: true,
        status: "processing",
      });
    }
    const result = await applyResolvedTravelServicePayment(payment, providerPayment, {
      returnStatus,
      source: "checkout_return",
    });

    return NextResponse.json({
      ok: true,
      status: result.normalizedStatus,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
