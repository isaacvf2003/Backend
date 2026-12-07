import { ensurePromoRedemptionsTable, releasePromoReservation } from "@/app/api/_lib/promoCodes";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/app/lib/prisma";
import type { DlocalGoPaymentDetails } from "@/app/api/_lib/dlocalgo";
import { ensureTravelServicePaymentsTable, updateTravelServicePaymentByReference, type TravelServicePaymentRecord, type TravelServicePaymentStatus } from "@/app/api/_lib/travelServiceBilling";
import { ensureMailDelivery, queueReceipt, deliverReceipt } from "@/app/api/_lib/mailDelivery";

function parseJsonObject(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function isTerminalUnpaidPayment(raw: string) {
  return ["cancelled", "canceled", "rejected", "expired"].includes(String(raw ?? "").trim().toLowerCase());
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

async function updateTravelServiceLifecycleStatus(tx: Prisma.TransactionClient, schema: ServiceSchema, serviceId: string, nextStatus: string) {
  await tx.$executeRawUnsafe(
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

async function updateTravelServicePaymentSnapshot(tx: Prisma.TransactionClient, serviceId: string, patch: Record<string, unknown>) {
  const currentRows = await tx.$queryRawUnsafe<Array<{ whatSearching: string | null }>>(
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
  await tx.$executeRawUnsafe(
    `
      UPDATE travel_services
      SET "whatSearching" = $2,
          "updatedAt" = NOW()
      WHERE id = $1
    `,
    serviceId,
    JSON.stringify(next),
  );
  return next;
}

// A confirmed renewal changes only its exact, locked publication, never all publications of an owner.
async function syncLinkedPublicationExpiry(tx: Prisma.TransactionClient, input: {
  ownerEmail: string; sourcePublicationId: string; expirationIso: string; planType: "featured" | "monthly";
}) {
  const patch = { lastRenewedAt: new Date().toISOString(), expirationAt: input.expirationIso, publicationPlan: input.planType, planType: input.planType, requestedPlan: input.planType === "monthly" ? "featured_monthly" : "featured_120d", needsAdminReview: false, adminReviewReason: null };
  const changed = await tx.$executeRaw`
    UPDATE publications SET expiration = ${new Date(input.expirationIso)}, status = 'active', featured = true,
      fields = COALESCE(fields, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb, "updatedAt" = NOW()
    WHERE id = ${input.sourcePublicationId} AND LOWER(TRIM(COALESCE(fields->>'providerEmail',''))) = ${input.ownerEmail}
      AND status IN ('active','expired')
  `;
  if (changed !== 1) throw new Error("RENEWAL_PUBLICATION_CHANGED");
}

/** The callback is a hint only: all financial facts must match the stored order. */
export function matchesVerifiedPayment(payment: Pick<TravelServicePaymentRecord, "providerPaymentId" | "externalReference" | "amount" | "currency">, verified: DlocalGoPaymentDetails) {
  return Boolean(
    verified.id && payment.externalReference && verified.orderId === payment.externalReference &&
    (!payment.providerPaymentId || verified.id === payment.providerPaymentId) &&
    verified.amount !== null && payment.amount !== null &&
    Number.isFinite(verified.amount) && Number.isFinite(payment.amount) &&
    Math.round(verified.amount * 100) === Math.round(payment.amount * 100) &&
    verified.currency && payment.currency && verified.currency.toUpperCase() === payment.currency.toUpperCase()
  );
}

export async function applyResolvedTravelServicePayment(
  payment: TravelServicePaymentRecord,
  providerPayment: DlocalGoPaymentDetails,
  options?: {
    returnStatus?: string | null;
    source?: "checkout_return" | "webhook" | "recurring";
  },
) {
  if (payment.planType === "featured_monthly" || payment.paymentType === "monthly") {
    if (process.env.TRAVELGRIN_MONTHLY_ENABLED !== "true") throw new Error("MONTHLY_DISABLED");
  }
  if (!matchesVerifiedPayment(payment, providerPayment)) throw new Error("PAYMENT_MISMATCH");
  if (!payment.serviceId) throw new Error("PAYMENT_SERVICE_NOT_FOUND");
  const serviceId = payment.serviceId;
  const normalizedStatus = normalizeProviderPaymentStatus(providerPayment.status);
  const isMonthlyPlan = payment.planType === "featured_monthly" || payment.paymentType === "monthly";
  const targetPlan = isMonthlyPlan ? "monthly" : "featured";
  const returnStatus = String(providerPayment.status ?? "").trim() || null;
  const schema = await detectServiceSchema();
  await ensureTravelServicePaymentsTable();
  await ensurePromoRedemptionsTable();
  await ensureMailDelivery();
  const result = await prisma.$transaction(async tx => {
    // Lock the service first (same ordering as checkout), then the exact payment.
    const serviceRows = await tx.$queryRawUnsafe<Array<{ email: string; whatSearching: unknown }>>(
      'SELECT email, "whatSearching" FROM travel_services WHERE id = $1 FOR UPDATE', serviceId,
    );
    if (!serviceRows[0]) throw new Error("PAYMENT_SERVICE_NOT_FOUND");
    const rows = await tx.$queryRaw<Array<{ status: string; return_status: string | null; paid_at: Date | null; provider_payment_id: string | null; external_reference: string; currency: string | null; amount: unknown }>>`
      SELECT status, return_status, paid_at, provider_payment_id, external_reference, currency, amount
      FROM travel_service_payments WHERE id = ${payment.id} AND service_id = ${serviceId} FOR UPDATE
    `;
    const stored = rows[0];
    if (!stored) throw new Error("PAYMENT_NOT_FOUND");
    if (!matchesVerifiedPayment({ providerPaymentId: stored.provider_payment_id, externalReference: stored.external_reference, amount: stored.amount == null ? null : Number(stored.amount), currency: stored.currency }, providerPayment)) throw new Error("PAYMENT_MISMATCH");
    if (stored.status === "paid" || stored.paid_at) return { normalizedStatus: "paid" as TravelServicePaymentStatus, changed: false, mail: null };
    const current = parseJsonObject(serviceRows[0].whatSearching);
    const terminal = isTerminalUnpaidPayment(returnStatus ?? "");
    const wasTerminal = isTerminalUnpaidPayment(stored.return_status ?? "");
    // Do not let stale callbacks mutate a newer checkout or resurrect a released reservation.
    const newest = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM travel_service_payments WHERE service_id = ${serviceId}
      ORDER BY created_at DESC, id DESC LIMIT 1
    `;
    const released = await tx.$queryRaw<Array<{ payment_reference: string }>>`
      SELECT payment_reference FROM promo_redemption_releases WHERE payment_reference = ${stored.external_reference}
    `;
    if ((wasTerminal || released.length || newest[0]?.id !== payment.id) && normalizedStatus === "paid") {
      // Contradictory late payment requires reconciliation, never automatic activation.
      await tx.$executeRaw`
        UPDATE travel_service_payments SET raw = COALESCE(raw, '{}'::jsonb) || ${JSON.stringify({ needsManualReconciliation: true, verifiedLatePayment: providerPayment.id })}::jsonb, updated_at = NOW()
        WHERE id = ${payment.id}
      `;
      return { normalizedStatus: "processing" as TravelServicePaymentStatus, changed: false, mail: null };
    }
    if (newest[0]?.id !== payment.id || (wasTerminal && !terminal)) return { normalizedStatus: stored.status as TravelServicePaymentStatus, changed: false, mail: null };
    if (normalizedStatus === stored.status && !terminal) return { normalizedStatus, changed: false, mail: null };
    const reservationReleased = terminal && Boolean(payment.promoCode)
      ? await releasePromoReservation(tx, serviceId, stored.external_reference)
      : false;
    if (normalizedStatus === stored.status && wasTerminal && !reservationReleased) return { normalizedStatus, changed: false, mail: null };
    const ownerEmail = String(serviceRows[0].email ?? "").trim().toLowerCase();
    const paidAt = normalizedStatus === "paid" ? new Date() : null;
    await updateTravelServicePaymentByReference(stored.external_reference, {
      status: normalizedStatus, returnStatus, providerPaymentId: providerPayment.id,
      merchantCheckoutToken: providerPayment.merchantCheckoutToken, checkoutUrl: providerPayment.redirectUrl,
      raw: providerPayment.raw, paidAt,
    }, tx);
    if (normalizedStatus === "paid") {
      const requestKind = String(payment.requestKind ?? current.requestKind ?? "").trim().toLowerCase();
      const sourceId = String(payment.sourceServiceId ?? current.sourceServiceId ?? "").trim();
      const sourcePublicationId = String(current.sourcePublicationId ?? "").trim();
      // Renew existing publications automatically only after rechecking ownership.
      let renewalPublication: { id: string; expiration: Date | null; featured: boolean } | null = null;
      if (requestKind === "renew_featured_120d" && sourcePublicationId && ownerEmail) {
        const linked = await tx.$queryRaw<Array<{ id: string; expiration: Date | null; featured: boolean }>>`
          SELECT id, expiration, featured FROM publications WHERE id = ${sourcePublicationId}
            AND LOWER(COALESCE(fields->>'providerEmail', '')) = ${ownerEmail}
            AND status IN ('active','expired')
            AND (NOT ${Boolean(sourceId)} OR fields->>'sourceServiceId' = ${sourceId} OR fields->>'relatedSubmissionId' = ${sourceId} OR fields->>'serviceId' = ${sourceId} OR id = ${sourceId} OR EXISTS (SELECT 1 FROM travel_services s WHERE s.id = ${sourceId} AND s."whatSearching"::jsonb->>'sourcePublicationId' = publications.id))
          FOR UPDATE
        `;
        renewalPublication = linked[0] ?? null;
        if (sourceId) {
          const source = await tx.travelService.findUnique({ where: { id: sourceId }, select: { email: true } });
          if (!source || source.email.trim().toLowerCase() !== ownerEmail) renewalPublication = null;
        }
      }
      const directRenewal = Boolean(renewalPublication);
      const durationDays = Math.max(1, Math.round(Number(current.planDurationDays ?? 120)));
      if (!Number.isFinite(durationDays) || durationDays > 36500) throw new Error("INVALID_DURATION");
      const expiry = resolveNextExpiry({
        currentExpiryIso: renewalPublication?.expiration?.toISOString() ?? "",
        paidAt: paidAt!, targetPlan, durationDays,
        previousPlan: renewalPublication?.featured ? "featured" : "basic_free",
        requestKind: directRenewal ? requestKind : "", source: options?.source ?? "webhook",
      });
      // Legacy checkouts that predate the reservation ledger require manual reconciliation.
      // Do not increment their coupon counter repeatedly or silently grant an unreserved benefit.
      const reviewLegacyCoupon = Boolean(payment.promoCode && current.promoCodeCounted !== true);
      await updateTravelServiceLifecycleStatus(tx, schema, serviceId, directRenewal && !reviewLegacyCoupon ? "aprobado" : "pendiente");
      await updateTravelServicePaymentSnapshot(tx, serviceId, {
        paymentStatus: "paid", paymentReturnStatus: returnStatus, paymentType: isMonthlyPlan ? "monthly" : "one_time",
        planType: payment.planType, planDurationDays: durationDays, publicationPlan: targetPlan,
        featuredPaidAt: paidAt!.toISOString(), featuredExpiresAt: expiry.toISOString(), expirationAt: expiry.toISOString(),
        providerPaymentId: providerPayment.id, merchantCheckoutToken: providerPayment.merchantCheckoutToken,
        paymentReviewedByProviderAt: paidAt!.toISOString(),
        paymentReadyForAdminReview: !directRenewal || reviewLegacyCoupon,
        promoNeedsReconciliation: reviewLegacyCoupon,
      });
      if (directRenewal && !reviewLegacyCoupon) {
        await syncLinkedPublicationExpiry(tx, {
          ownerEmail, sourcePublicationId: renewalPublication!.id, expirationIso: expiry.toISOString(), planType: targetPlan,
        });
      }
      const mail = { email: ownerEmail, locale: String(current.locale ?? "es"), recipientName: String(current.name ?? "").trim(), isFeaturedPayment: true };
      await queueReceipt(tx, serviceId, mail);
      return { normalizedStatus, changed: true, mail };
    }
    if (normalizedStatus === "failed" || normalizedStatus === "cancelled" || normalizedStatus === "processing") {
      await updateTravelServiceLifecycleStatus(tx, schema, serviceId, normalizedStatus === "failed" ? "pago_fallido" : normalizedStatus === "cancelled" ? "pago_cancelado" : "pendiente_pago");
      await updateTravelServicePaymentSnapshot(tx, serviceId, { paymentStatus: normalizedStatus, paymentReturnStatus: returnStatus, providerPaymentId: providerPayment.id, paymentReadyForAdminReview: false, ...(reservationReleased ? { promoCodeCounted: false, promoReservationReleasedAt: new Date().toISOString() } : {}) });
    }
    return { normalizedStatus, changed: true, mail: null };
  });
  if (result.mail?.email) await deliverReceipt(serviceId).catch(() => null);
  return { normalizedStatus: result.normalizedStatus, changed: result.changed };
}

export function normalizeProviderPaymentStatusForService(raw: string) {
  return normalizeProviderPaymentStatus(raw);
}
