import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { createDlocalGoRecurringCharge } from "@/app/api/_lib/dlocalgo";
import {
  createPendingTravelServicePayment,
  getTravelServicePaymentByReference,
  getLatestTravelServicePaymentByServiceId,
  updateTravelServicePaymentByReference,
} from "../../../_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "../../../_lib/travelServicePaymentFlow";
import { rateLimit, rejectLargeRequest, requireInternalRequest } from "@/app/api/_lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type RecurringCandidate = {
  serviceId: string;
  payerEmail: string | null;
  country: string | null;
  currency: string | null;
  amount: number | null;
  merchantCheckoutToken: string | null;
  expirationAt: string | null;
  recurringLastChargedAt: string | null;
  monthlyAutoRenew: boolean;
};

function parseJsonObject(value: unknown) {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function shouldChargeCandidate(candidate: RecurringCandidate) {
  if (!candidate.monthlyAutoRenew) return false;
  if (!candidate.merchantCheckoutToken || !candidate.amount || !candidate.currency) return false;
  const now = Date.now();
  const expiry = candidate.expirationAt ? new Date(candidate.expirationAt).getTime() : 0;
  const lastCharge = candidate.recurringLastChargedAt ? new Date(candidate.recurringLastChargedAt).getTime() : 0;
  const oneDay = 24 * 60 * 60 * 1000;
  if (lastCharge && now - lastCharge < oneDay / 2) return false;
  return !expiry || Number.isNaN(expiry) || expiry <= now + oneDay;
}

async function getAutoRecurringCandidates() {
  const rows = await prisma.$queryRawUnsafe<Array<{
    service_id: string;
    payer_email: string | null;
    currency: string | null;
    amount: number | null;
    merchant_checkout_token: string | null;
    service_country: string | null;
    whatSearching: string | null;
  }>>(`
    SELECT DISTINCT ON (p.service_id)
           p.service_id,
           p.payer_email,
           p.currency,
           p.amount,
           p.merchant_checkout_token,
           ts.country AS service_country,
           ts."whatSearching" AS "whatSearching"
    FROM travel_service_payments p
    JOIN travel_services ts ON ts.id = p.service_id
    WHERE p.plan_type = 'featured_monthly'
      AND p.status = 'paid'
      AND p.merchant_checkout_token IS NOT NULL
    ORDER BY p.service_id, p.created_at DESC
  `);

  return rows
    .map((row) => {
      const extra = parseJsonObject(row.whatSearching);
      return {
        serviceId: String(row.service_id),
        payerEmail: row.payer_email ? String(row.payer_email) : null,
        country: row.service_country ? String(row.service_country) : null,
        currency: row.currency ? String(row.currency) : null,
        amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
        merchantCheckoutToken: row.merchant_checkout_token ? String(row.merchant_checkout_token) : null,
        expirationAt: String(extra.expirationAt ?? extra.featuredExpiresAt ?? "").trim() || null,
        recurringLastChargedAt: String(extra.recurringLastChargedAt ?? "").trim() || null,
        monthlyAutoRenew:
          extra.monthlyAutoRenew !== false &&
          String(extra.monthlySubscriptionStatus ?? "").trim().toLowerCase() !== "cancelled",
      } satisfies RecurringCandidate;
    })
    .filter(shouldChargeCandidate);
}

async function getRecurringCandidateByServiceId(serviceId: string) {
  const rows = await prisma.$queryRawUnsafe<Array<{
    service_id: string;
    payer_email: string | null;
    currency: string | null;
    amount: number | null;
    merchant_checkout_token: string | null;
    service_country: string | null;
    whatSearching: string | null;
  }>>(
    `
      SELECT p.service_id,
             p.payer_email,
             p.currency,
             p.amount,
             p.merchant_checkout_token,
             ts.country AS service_country,
             ts."whatSearching" AS "whatSearching"
      FROM travel_service_payments p
      JOIN travel_services ts ON ts.id = p.service_id
      WHERE p.service_id = $1
        AND p.plan_type = 'featured_monthly'
        AND p.status = 'paid'
        AND p.merchant_checkout_token IS NOT NULL
      ORDER BY p.created_at DESC
      LIMIT 1
    `,
    serviceId,
  );
  const row = rows[0];
  if (!row) return null;
  const extra = parseJsonObject(row.whatSearching);
  return {
    serviceId: String(row.service_id),
    payerEmail: row.payer_email ? String(row.payer_email) : null,
    country: row.service_country ? String(row.service_country) : null,
    currency: row.currency ? String(row.currency) : null,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    merchantCheckoutToken: row.merchant_checkout_token ? String(row.merchant_checkout_token) : null,
    expirationAt: String(extra.expirationAt ?? extra.featuredExpiresAt ?? "").trim() || null,
    recurringLastChargedAt: String(extra.recurringLastChargedAt ?? "").trim() || null,
    monthlyAutoRenew:
      extra.monthlyAutoRenew !== false &&
      String(extra.monthlySubscriptionStatus ?? "").trim().toLowerCase() !== "cancelled",
  } satisfies RecurringCandidate;
}

async function processRecurringCharge(candidate: RecurringCandidate) {
  const latestPayment = await getLatestTravelServicePaymentByServiceId(candidate.serviceId);
  if (!latestPayment || !candidate.merchantCheckoutToken || !candidate.currency || !candidate.amount) {
    throw new Error(`No se pudo preparar el cobro recurrente para ${candidate.serviceId}.`);
  }

  const pending = await createPendingTravelServicePayment({
    serviceId: candidate.serviceId,
    payerEmail: candidate.payerEmail ?? undefined,
    amount: candidate.amount,
    currency: candidate.currency,
    provider: "dlocalgo",
    paymentType: "monthly",
    planType: "featured_monthly",
    requestKind: "renew_featured_monthly",
    previousPlan: "monthly",
    requestedPlan: "featured_monthly",
    sourceServiceId: latestPayment.sourceServiceId ?? latestPayment.serviceId,
  });

  try {
    const providerPayment = await createDlocalGoRecurringCharge(candidate.merchantCheckoutToken, {
      serviceId: candidate.serviceId,
      externalReference: pending.externalReference,
      country: candidate.country ?? undefined,
      currency: candidate.currency,
      amount: candidate.amount,
      email: candidate.payerEmail ?? undefined,
      title: "TravelGrin Plan mensual",
      description: "Renovacion automatica del plan mensual de TravelGrin",
    });

    await updateTravelServicePaymentByReference(pending.externalReference, {
      providerPaymentId: providerPayment.id,
      merchantCheckoutToken: providerPayment.merchantCheckoutToken,
      checkoutUrl: providerPayment.redirectUrl,
      raw: providerPayment.raw,
      returnStatus: providerPayment.status,
    });

    const createdPayment = await getTravelServicePaymentByReference(pending.externalReference);
    if (!createdPayment) {
      throw new Error(`No se pudo recargar el pago recurrente ${pending.externalReference}.`);
    }

    const result = await applyResolvedTravelServicePayment(createdPayment, providerPayment, {
      returnStatus: providerPayment.status,
      source: "recurring",
    });

    return {
      serviceId: candidate.serviceId,
      externalReference: pending.externalReference,
      providerPaymentId: providerPayment.id,
      status: result.normalizedStatus,
    };
  } catch (error) {
    await updateTravelServicePaymentByReference(pending.externalReference, {
      status: "failed",
      returnStatus: "recurring_error",
      raw: {
        message: error instanceof Error ? error.message : "unknown",
      },
    });
    throw error;
  }
}

export async function POST(req: Request) {
  try {
    const unauthorized = requireInternalRequest(req);
    if (unauthorized) return unauthorized;
    const tooLarge = rejectLargeRequest(req, 16 * 1024);
    if (tooLarge) return tooLarge;
    const limited = rateLimit(req, "featured-recurring", 6, 10 * 60 * 1000);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const requestedServiceId = String(body?.serviceId ?? "").trim();

    const requestedCandidate = requestedServiceId ? await getRecurringCandidateByServiceId(requestedServiceId) : null;
    const candidates = requestedServiceId
      ? (requestedCandidate ? [requestedCandidate] : [])
      : await getAutoRecurringCandidates();

    const results: Array<{ serviceId: string; externalReference: string | null; providerPaymentId: string | null; status: string }> = [];
    const errors: Array<{ serviceId: string; error: string }> = [];

    for (const candidate of candidates) {
      try {
        results.push(await processRecurringCharge(candidate));
      } catch (error) {
        errors.push({
          serviceId: candidate.serviceId,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    }

    return NextResponse.json({
      ok: errors.length === 0,
      processed: results.length,
      results,
      errors,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
