import { prisma } from "@/app/lib/prisma";
import type { DlocalGoPaymentDetails } from "@/app/api/_lib/dlocalgo";
import { updateTravelServicePaymentByReference, type TravelServicePaymentRecord, type TravelServicePaymentStatus } from "@/app/api/_lib/travelServiceBilling";
import { sendTravelServiceReceivedEmail } from "@/app/api/_lib/adminMail";

function parseJsonObject(value: unknown) {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function normalizeProviderPaymentStatus(raw: string): TravelServicePaymentStatus {
  const status = String(raw ?? "").trim().toLowerCase();
  if (["paid", "approved", "success", "completed"].includes(status)) return "paid";
  if (["processing", "pending", "in_process", "authorized"].includes(status)) return "processing";
  if (["cancelled", "canceled", "rejected", "failed", "error", "expired"].includes(status)) return "failed";
  return "pending";
}

function normalizePortalPlan(value: unknown): "basic_free" | "featured" | "monthly" {
  const raw = String(value ?? "").trim().toLowerCase();
  if (["featured", "featured_120d"].includes(raw)) return "featured";
  if (["monthly", "featured_monthly"].includes(raw)) return "monthly";
  return "basic_free";
}

function addUtcDays(base: Date, days: number) {
  const next = new Date(base);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addUtcCalendarMonth(base: Date) {
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();
  const hour = base.getUTCHours();
  const minute = base.getUTCMinutes();
  const second = base.getUTCSeconds();
  const millisecond = base.getUTCMilliseconds();
  const lastDayOfTargetMonth = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  const targetDay = Math.min(day, lastDayOfTargetMonth);
  return new Date(Date.UTC(year, month + 1, targetDay, hour, minute, second, millisecond));
}

function resolveNextExpiry(input: {
  currentExpiryIso: string;
  paidAt: Date;
  targetPlan: "featured" | "monthly";
  durationDays?: number;
  previousPlan: "basic_free" | "featured" | "monthly";
  requestKind: string;
  source: "checkout_return" | "webhook" | "recurring";
}) {
  const currentExpiry = input.currentExpiryIso ? new Date(input.currentExpiryIso) : null;
  const hasFutureExpiry =
    currentExpiry &&
    !Number.isNaN(currentExpiry.getTime()) &&
    currentExpiry.getTime() > input.paidAt.getTime();
  const normalizedRequestKind = String(input.requestKind ?? "").trim().toLowerCase();
  const isRecurringCharge = input.source === "recurring";
  const isExplicitRenewal = normalizedRequestKind.includes("renew");
  const isSamePlanRenewal =
    (isRecurringCharge || isExplicitRenewal) &&
    input.previousPlan === input.targetPlan &&
    hasFutureExpiry;
  const base = isSamePlanRenewal ? (currentExpiry as Date) : input.paidAt;
  const durationDays = Math.max(1, Math.round(Number(input.durationDays ?? 120)));
  return input.targetPlan === "monthly" ? addUtcCalendarMonth(base) : addUtcDays(base, durationDays);
}

type ServiceSchema = {
  statusCol: "whatStop" | "status";
};

async function detectServiceSchema(): Promise<ServiceSchema> {
  try {
    const cols = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'travel_services'
    `;
    const names = new Set(cols.map((c) => String(c.column_name)));
    return { statusCol: names.has("whatStop") ? "whatStop" : "status" };
  } catch {
    return { statusCol: "whatStop" };
  }
}

async function updateTravelServiceLifecycleStatus(serviceId: string, nextStatus: string) {
  const schema = await detectServiceSchema();
  await prisma.$executeRawUnsafe(
    `
      UPDATE travel_services
      SET "${schema.statusCol}" = $2,
          "updatedAt" = NOW()
      WHERE id = $1
    `,
    serviceId,
    nextStatus,
  );
}

async function updateTravelServicePaymentSnapshot(serviceId: string, patch: Record<string, unknown>) {
  const currentRows = await prisma.$queryRawUnsafe<Array<{ whatSearching: string | null }>>(
    `
      SELECT "whatSearching"
      FROM travel_services
      WHERE id = $1
      LIMIT 1
    `,
    serviceId,
  );
  const current = parseJsonObject(currentRows[0]?.whatSearching);
  const next = { ...current, ...patch };
  await prisma.$executeRawUnsafe(
    `
      UPDATE travel_services
      SET "whatSearching" = $2::jsonb,
          "updatedAt" = NOW()
      WHERE id = $1
    `,
    serviceId,
    JSON.stringify(next),
  );
  return next;
}

async function syncLinkedPublicationExpiry(input: {
  serviceId: string;
  sourceServiceId?: string | null;
  sourcePublicationId?: string | null;
  expirationIso: string;
  activate?: boolean;
  featured?: boolean;
  planType?: "featured" | "monthly";
}) {
  const publicationSourceIds = Array.from(
    new Set(
      [input.serviceId, String(input.sourceServiceId ?? "").trim()]
        .map((value) => String(value ?? "").trim())
        .filter(Boolean),
    ),
  );
  const sourcePublicationId = String(input.sourcePublicationId ?? "").trim();
  if (!publicationSourceIds.length && !sourcePublicationId) return;

  const renewalPatch = {
    lastRenewedAt: new Date().toISOString(),
    expirationAt: input.expirationIso,
    publicationPlan: input.planType ?? "featured",
    planType: input.planType ?? "featured",
    requestedPlan: input.planType === "monthly" ? "featured_monthly" : "featured_120d",
    needsAdminReview: false,
    adminReviewReason: null,
  };

  if (sourcePublicationId) {
    await prisma.$executeRawUnsafe(
      `
        UPDATE publications
        SET expiration = $2,
            status = CASE WHEN $3::boolean THEN 'active' ELSE status END,
            featured = CASE WHEN $3::boolean THEN $4::boolean ELSE featured END,
            fields = CASE WHEN $3::boolean THEN COALESCE(fields, '{}'::jsonb) || $5::jsonb ELSE fields END,
            "updatedAt" = NOW()
        WHERE id = $1
      `,
      sourcePublicationId,
      input.expirationIso,
      Boolean(input.activate),
      input.featured !== false,
      JSON.stringify(renewalPatch),
    );
  }

  for (const sourceId of publicationSourceIds) {
    await prisma.$executeRawUnsafe(
      `
        UPDATE publications
        SET expiration = $2,
            status = CASE WHEN $3::boolean THEN 'active' ELSE status END,
            featured = CASE WHEN $3::boolean THEN $4::boolean ELSE featured END,
            fields = CASE WHEN $3::boolean THEN COALESCE(fields, '{}'::jsonb) || $5::jsonb ELSE fields END,
            "updatedAt" = NOW()
        WHERE COALESCE(fields->>'sourceServiceId', '') = $1
           OR COALESCE(fields->>'relatedSubmissionId', '') = $1
           OR COALESCE(fields->>'serviceId', '') = $1
           OR id = $1
      `,
      sourceId,
      input.expirationIso,
      Boolean(input.activate),
      input.featured !== false,
      JSON.stringify(renewalPatch),
    );
  }
}

export async function applyResolvedTravelServicePayment(
  payment: TravelServicePaymentRecord,
  providerPayment: DlocalGoPaymentDetails,
  options?: {
    returnStatus?: string | null;
    source?: "checkout_return" | "webhook" | "recurring";
  },
) {
  const normalizedStatus = normalizeProviderPaymentStatus(providerPayment.status);
  const isMonthlyPlan = payment.planType === "featured_monthly" || payment.paymentType === "monthly";
  const targetPlan = isMonthlyPlan ? "monthly" : "featured";
  const returnStatus = String(options?.returnStatus ?? providerPayment.status ?? "").trim() || null;
  const cancelledByReturn =
    options?.source === "checkout_return" &&
    Boolean(returnStatus) &&
    ["cancel", "cancelled", "canceled", "back"].includes(String(returnStatus).toLowerCase()) &&
    !["paid", "processing"].includes(normalizedStatus);
  const storedStatus: TravelServicePaymentStatus = cancelledByReturn
    ? "cancelled"
    : normalizedStatus;
  const paidAt = storedStatus === "paid" ? new Date() : null;
  let normalizedRequestKind = String(payment.requestKind ?? "").trim().toLowerCase();

  await updateTravelServicePaymentByReference(payment.externalReference ?? "", {
    status: storedStatus,
    returnStatus,
    providerPaymentId: providerPayment.id,
    merchantCheckoutToken: providerPayment.merchantCheckoutToken,
    checkoutUrl: providerPayment.redirectUrl,
    raw: providerPayment.raw,
    paidAt,
  });

  if (!payment.serviceId) return { normalizedStatus: storedStatus };

  const currentRows = await prisma.$queryRawUnsafe<Array<{ whatSearching: string | null }>>(
    `
      SELECT "whatSearching"
      FROM travel_services
      WHERE id = $1
      LIMIT 1
    `,
    payment.serviceId,
  );
  const current = parseJsonObject(currentRows[0]?.whatSearching);
  if (!normalizedRequestKind) {
    normalizedRequestKind = String(current.requestKind ?? "").trim().toLowerCase();
  }
  const isDirectRenewalRequest =
    normalizedRequestKind === "renew_featured_120d" ||
    normalizedRequestKind === "renew_featured_monthly";

  if (storedStatus === "paid") {
    const expiry = resolveNextExpiry({
      currentExpiryIso: String(current.expirationAt ?? current.featuredExpiresAt ?? ""),
      paidAt: paidAt ?? new Date(),
      targetPlan,
      durationDays: Number(current.planDurationDays ?? 120),
      previousPlan: normalizePortalPlan(payment.previousPlan ?? current.publicationPlan),
      requestKind: String(payment.requestKind ?? current.requestKind ?? ""),
      source: options?.source ?? "webhook",
    });
    if (options?.source !== "recurring") {
      await updateTravelServiceLifecycleStatus(payment.serviceId, isDirectRenewalRequest ? "aprobado" : "pendiente");
    }
    await updateTravelServicePaymentSnapshot(payment.serviceId, {
      paymentStatus: "paid",
      paymentReturnStatus: returnStatus,
      paymentType: isMonthlyPlan ? "monthly" : "one_time",
      planType: payment.planType,
      planDurationDays: Number(current.planDurationDays ?? 120),
      publicationPlan: targetPlan,
      featuredPaidAt: (paidAt ?? new Date()).toISOString(),
      featuredExpiresAt: expiry.toISOString(),
      expirationAt: expiry.toISOString(),
      providerPaymentId: providerPayment.id,
      merchantCheckoutToken: providerPayment.merchantCheckoutToken,
      paymentReviewedByProviderAt: (paidAt ?? new Date()).toISOString(),
      paymentReadyForAdminReview: options?.source === "recurring" || isDirectRenewalRequest ? false : true,
      recurringLastStatus: isMonthlyPlan ? "paid" : String(current.recurringLastStatus ?? ""),
      recurringLastChargedAt: isMonthlyPlan ? (paidAt ?? new Date()).toISOString() : String(current.recurringLastChargedAt ?? ""),
      monthlyAutoRenew: isMonthlyPlan ? true : current.monthlyAutoRenew,
      monthlySubscriptionStatus: isMonthlyPlan ? "active" : current.monthlySubscriptionStatus,
      monthlySubscriptionCancelledAt: isMonthlyPlan ? null : current.monthlySubscriptionCancelledAt,
      monthlyCancelAtPeriodEnd: isMonthlyPlan ? false : current.monthlyCancelAtPeriodEnd,
    });
    await syncLinkedPublicationExpiry({
      serviceId: payment.serviceId,
      sourceServiceId: payment.sourceServiceId,
      sourcePublicationId: String(current.sourcePublicationId ?? ""),
      expirationIso: expiry.toISOString(),
      activate: isDirectRenewalRequest,
      featured: true,
      planType: targetPlan,
    });

    const recipientEmail = String(payment.payerEmail || current.email || "").trim();
    if (recipientEmail) {
      await sendTravelServiceReceivedEmail({
        email: recipientEmail,
        locale: String(current.locale ?? "es"),
        recipientName: String(current.name ?? "").trim(),
        isFeaturedPayment: true,
      }).catch(() => null);
    }
  } else if (storedStatus === "failed" || storedStatus === "cancelled") {
    if (options?.source !== "recurring") {
      await updateTravelServiceLifecycleStatus(payment.serviceId, storedStatus === "cancelled" ? "pago_cancelado" : "pago_fallido");
    }
    await updateTravelServicePaymentSnapshot(payment.serviceId, {
      paymentStatus: storedStatus,
      paymentReturnStatus: returnStatus,
      providerPaymentId: providerPayment.id,
      merchantCheckoutToken: providerPayment.merchantCheckoutToken,
      paymentReadyForAdminReview: false,
      recurringLastStatus: isMonthlyPlan ? "failed" : String(current.recurringLastStatus ?? ""),
      recurringLastChargedAt: isMonthlyPlan ? new Date().toISOString() : String(current.recurringLastChargedAt ?? ""),
    });
  } else if (storedStatus === "processing") {
    if (options?.source !== "recurring") {
      await updateTravelServiceLifecycleStatus(payment.serviceId, "pendiente_pago");
    }
    await updateTravelServicePaymentSnapshot(payment.serviceId, {
      paymentStatus: "processing",
      paymentReturnStatus: returnStatus,
      providerPaymentId: providerPayment.id,
      merchantCheckoutToken: providerPayment.merchantCheckoutToken,
      paymentReadyForAdminReview: false,
    });
  }

  return { normalizedStatus: storedStatus };
}

export function normalizeProviderPaymentStatusForService(raw: string) {
  return normalizeProviderPaymentStatus(raw);
}
