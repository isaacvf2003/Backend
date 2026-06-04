import { prisma } from "@/app/lib/prisma";
import type { DlocalGoPaymentDetails } from "@/app/api/_lib/dlocalgo";
import { updateTravelServicePaymentByReference, type TravelServicePaymentRecord, type TravelServicePaymentStatus } from "@/app/api/_lib/travelServiceBilling";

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

function nextExpiryDate(currentExpiryIso: string, days: number) {
  const currentExpiry = currentExpiryIso ? new Date(currentExpiryIso) : null;
  const base =
    currentExpiry && !Number.isNaN(currentExpiry.getTime()) && currentExpiry.getTime() > Date.now()
      ? currentExpiry
      : new Date();
  const next = new Date(base);
  next.setDate(next.getDate() + days);
  return next;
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
  const days = isMonthlyPlan ? 30 : 120;
  const returnStatus = String(options?.returnStatus ?? providerPayment.status ?? "").trim() || null;
  const cancelledByReturn =
    options?.source === "checkout_return" &&
    Boolean(returnStatus) &&
    ["cancel", "cancelled", "canceled", "back"].includes(String(returnStatus).toLowerCase());
  const storedStatus: TravelServicePaymentStatus = cancelledByReturn
    ? "cancelled"
    : normalizedStatus;

  await updateTravelServicePaymentByReference(payment.externalReference ?? "", {
    status: storedStatus,
    returnStatus,
    providerPaymentId: providerPayment.id,
    merchantCheckoutToken: providerPayment.merchantCheckoutToken,
    checkoutUrl: providerPayment.redirectUrl,
    raw: providerPayment.raw,
    paidAt: storedStatus === "paid" ? new Date() : null,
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

  if (normalizedStatus === "paid") {
    const expiry = nextExpiryDate(String(current.expirationAt ?? current.featuredExpiresAt ?? ""), days);
    if (options?.source !== "recurring") {
      await updateTravelServiceLifecycleStatus(payment.serviceId, "pendiente");
    }
    await updateTravelServicePaymentSnapshot(payment.serviceId, {
      paymentStatus: "paid",
      paymentReturnStatus: returnStatus,
      paymentType: isMonthlyPlan ? "monthly" : "one_time",
      planType: payment.planType,
      publicationPlan: isMonthlyPlan ? "monthly" : "featured",
      featuredPaidAt: new Date().toISOString(),
      featuredExpiresAt: expiry.toISOString(),
      expirationAt: expiry.toISOString(),
      providerPaymentId: providerPayment.id,
      merchantCheckoutToken: providerPayment.merchantCheckoutToken,
      paymentReviewedByProviderAt: new Date().toISOString(),
      paymentReadyForAdminReview: options?.source === "recurring" ? false : true,
      recurringLastStatus: isMonthlyPlan ? "paid" : String(current.recurringLastStatus ?? ""),
      recurringLastChargedAt: isMonthlyPlan ? new Date().toISOString() : String(current.recurringLastChargedAt ?? ""),
    });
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
  } else if (normalizedStatus === "processing") {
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
