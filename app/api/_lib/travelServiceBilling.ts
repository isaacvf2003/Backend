import type { Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";

export type TravelServicePaymentStatus =
  | "pending"
  | "processing"
  | "paid"
  | "failed"
  | "cancelled";

export type TravelServicePaymentRecord = {
  id: string;
  serviceId: string;
  payerEmail: string | null;
  provider: string;
  paymentType: "one_time" | "monthly";
  planType: "featured_120d" | "featured_monthly";
  currency: string | null;
  amount: number | null;
  promoCode: string | null;
  externalReference: string | null;
  providerPaymentId: string | null;
  merchantCheckoutToken: string | null;
  checkoutUrl: string | null;
  status: TravelServicePaymentStatus;
  returnStatus: string | null;
  raw: unknown | null;
  paidAt: string | null;
  requestKind: string | null;
  previousPlan: string | null;
  requestedPlan: string | null;
  sourceServiceId: string | null;
  createdAt: string;
  updatedAt: string;
};

function mapTravelServicePayment(row: any): TravelServicePaymentRecord {
  const paymentType = String(row.payment_type ?? "").trim().toLowerCase() === "monthly" ? "monthly" : "one_time";
  const planType = String(row.plan_type ?? "").trim().toLowerCase() === "featured_monthly" ? "featured_monthly" : "featured_120d";
  const statusRaw = String(row.status ?? "").trim().toLowerCase();
  const status: TravelServicePaymentStatus = ["pending", "processing", "paid", "failed", "cancelled"].includes(statusRaw)
    ? (statusRaw as TravelServicePaymentStatus)
    : "pending";
  return {
    id: String(row.id),
    serviceId: String(row.service_id),
    payerEmail: row.payer_email ? String(row.payer_email) : null,
    provider: String(row.provider ?? "dlocalgo"),
    paymentType,
    planType,
    currency: row.currency ? String(row.currency) : null,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    promoCode: row.promo_code ? String(row.promo_code) : null,
    externalReference: row.external_reference ? String(row.external_reference) : null,
    providerPaymentId: row.provider_payment_id ? String(row.provider_payment_id) : null,
    merchantCheckoutToken: row.merchant_checkout_token ? String(row.merchant_checkout_token) : null,
    checkoutUrl: row.checkout_url ? String(row.checkout_url) : null,
    status,
    returnStatus: row.return_status ? String(row.return_status) : null,
    raw: row.raw ?? null,
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    requestKind: row.request_kind ? String(row.request_kind) : null,
    previousPlan: row.previous_plan ? String(row.previous_plan) : null,
    requestedPlan: row.requested_plan ? String(row.requested_plan) : null,
    sourceServiceId: row.source_service_id ? String(row.source_service_id) : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {}
  return {};
}

function mergeRefundSnapshot(rawValue: unknown, serviceExtraValue: unknown) {
  const raw = parseJsonObject(rawValue);
  const serviceExtra = parseJsonObject(serviceExtraValue);
  const refundKeys = [
    "refundStatus",
    "refundRequestedAt",
    "refundReviewedAt",
    "refundApprovedAt",
    "refundRejectedAt",
    "refundProcessingAt",
    "refundedAt",
    "refundFailedAt",
    "refundReason",
    "refundAdminReason",
    "refundAmount",
    "refundCurrency",
    "refundProviderReference",
    "refundProviderResponse",
    "refundProviderError",
  ] as const;
  let changed = false;
  for (const key of refundKeys) {
    if (serviceExtra[key] !== undefined && raw[key] !== serviceExtra[key]) {
      raw[key] = serviceExtra[key];
      changed = true;
    }
  }
  return changed ? raw : (rawValue ?? null);
}

export async function ensureTravelServicePaymentsTable() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS travel_service_payments (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL,
      payer_email TEXT NULL,
      provider TEXT NOT NULL DEFAULT 'dlocalgo',
      payment_type TEXT NOT NULL DEFAULT 'one_time',
      plan_type TEXT NOT NULL DEFAULT 'featured_120d',
      currency TEXT NULL,
      amount NUMERIC(12,2) NULL,
      promo_code TEXT NULL,
      external_reference TEXT UNIQUE NULL,
      provider_payment_id TEXT NULL,
      merchant_checkout_token TEXT NULL,
      checkout_url TEXT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      return_status TEXT NULL,
      raw JSONB NULL,
      paid_at TIMESTAMPTZ NULL,
      request_kind TEXT NULL,
      previous_plan TEXT NULL,
      requested_plan TEXT NULL,
      source_service_id TEXT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE travel_service_payments
    ADD COLUMN IF NOT EXISTS merchant_checkout_token TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE travel_service_payments
    ADD COLUMN IF NOT EXISTS request_kind TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE travel_service_payments
    ADD COLUMN IF NOT EXISTS previous_plan TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE travel_service_payments
    ADD COLUMN IF NOT EXISTS requested_plan TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE travel_service_payments
    ADD COLUMN IF NOT EXISTS source_service_id TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS travel_service_payments_service_idx
    ON travel_service_payments (service_id, created_at DESC)
  `);
}

export async function createPendingTravelServicePayment(input: {
  serviceId: string;
  payerEmail?: string;
  amount?: number;
  currency?: string;
  promoCode?: string;
  provider?: string;
  paymentType?: "one_time" | "monthly";
  planType?: "featured_120d" | "featured_monthly";
  requestKind?: string;
  previousPlan?: string;
  requestedPlan?: string;
  sourceServiceId?: string;
}, tx?: Prisma.TransactionClient) {
  if (!tx) await ensureTravelServicePaymentsTable();
  const db = tx ?? prisma;
  const id = randomUUID();
  const externalReference = `tg-ts-${input.serviceId}-${id.slice(0, 8)}`;
  await db.$executeRawUnsafe(
    `
      INSERT INTO travel_service_payments (
        id, service_id, payer_email, provider, payment_type, plan_type,
        currency, amount, promo_code, external_reference, status,
        request_kind, previous_plan, requested_plan, source_service_id,
        created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',$11,$12,$13,$14,NOW(),NOW()
      )
    `,
    id,
    input.serviceId,
    input.payerEmail ? String(input.payerEmail) : null,
    input.provider ?? "dlocalgo",
    input.paymentType ?? "one_time",
    input.planType ?? "featured_120d",
    input.currency ? String(input.currency).toUpperCase() : null,
    Number.isFinite(Number(input.amount)) ? Number(input.amount) : null,
    input.promoCode ? String(input.promoCode).trim().toUpperCase() : null,
    externalReference,
    input.requestKind ? String(input.requestKind).trim() : null,
    input.previousPlan ? String(input.previousPlan).trim() : null,
    input.requestedPlan ? String(input.requestedPlan).trim() : null,
    input.sourceServiceId ? String(input.sourceServiceId).trim() : null,
  );
  return { id, externalReference };
}

export async function createCompletedTravelServicePayment(input: {
  serviceId: string;
  payerEmail?: string;
  amount?: number;
  currency?: string;
  promoCode?: string;
  provider?: string;
  paymentType?: "one_time" | "monthly";
  planType?: "featured_120d" | "featured_monthly";
  requestKind?: string;
  previousPlan?: string;
  requestedPlan?: string;
  sourceServiceId?: string;
  raw?: unknown;
}, tx?: Prisma.TransactionClient) {
  if (!tx) await ensureTravelServicePaymentsTable();
  const db = tx ?? prisma;
  const id = randomUUID();
  const externalReference = `tg-ts-${input.serviceId}-${id.slice(0, 8)}`;
  await db.$executeRawUnsafe(
    `
      INSERT INTO travel_service_payments (
        id, service_id, payer_email, provider, payment_type, plan_type,
        currency, amount, promo_code, external_reference, status,
        request_kind, previous_plan, requested_plan, source_service_id,
        paid_at, raw, created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'paid',$11,$12,$13,$14,NOW(),$15::jsonb,NOW(),NOW()
      )
    `,
    id,
    input.serviceId,
    input.payerEmail ? String(input.payerEmail) : null,
    input.provider ?? "promo_code",
    input.paymentType ?? "one_time",
    input.planType ?? "featured_120d",
    input.currency ? String(input.currency).toUpperCase() : "USD",
    Number.isFinite(Number(input.amount)) ? Number(input.amount) : 0,
    input.promoCode ? String(input.promoCode).trim().toUpperCase() : null,
    externalReference,
    input.requestKind ? String(input.requestKind).trim() : null,
    input.previousPlan ? String(input.previousPlan).trim() : null,
    input.requestedPlan ? String(input.requestedPlan).trim() : null,
    input.sourceServiceId ? String(input.sourceServiceId).trim() : null,
    input.raw ? JSON.stringify(input.raw) : JSON.stringify({ freePromo: true }),
  );
  return { id, externalReference };
}

export async function updateTravelServicePaymentByReference(
  externalReference: string,
  patch: {
    status?: TravelServicePaymentStatus;
    returnStatus?: string | null;
    providerPaymentId?: string | null;
    merchantCheckoutToken?: string | null;
    checkoutUrl?: string | null;
    raw?: unknown;
    paidAt?: Date | null;
  },
  tx?: Prisma.TransactionClient,
) {
  if (!tx) await ensureTravelServicePaymentsTable();
  const db = tx ?? prisma;
  await db.$executeRawUnsafe(
    `
      UPDATE travel_service_payments
      SET status = CASE WHEN status = 'paid' OR LOWER(COALESCE(return_status,'')) IN ('cancelled','canceled','rejected','expired') THEN status ELSE COALESCE($2, status) END,
          return_status = COALESCE($3, return_status),
          provider_payment_id = COALESCE($4, provider_payment_id),
          merchant_checkout_token = COALESCE($5, merchant_checkout_token),
          checkout_url = COALESCE($6, checkout_url),
          raw = CASE WHEN status = 'paid' OR LOWER(COALESCE(return_status,'')) IN ('cancelled','canceled','rejected','expired') THEN raw ELSE COALESCE($7::jsonb, raw) END,
          paid_at = COALESCE($8, paid_at),
          updated_at = NOW()
      WHERE external_reference = $1
    `,
    externalReference,
    patch.status ?? null,
    patch.returnStatus ?? null,
    patch.providerPaymentId ?? null,
    patch.merchantCheckoutToken ?? null,
    patch.checkoutUrl ?? null,
    patch.raw ? JSON.stringify(patch.raw) : null,
    patch.paidAt ?? null,
  );
}

export async function updateTravelServicePaymentByServiceId(
  serviceId: string,
  patch: {
    status?: TravelServicePaymentStatus;
    returnStatus?: string | null;
    raw?: unknown;
  },
) {
  await ensureTravelServicePaymentsTable();
  await prisma.$executeRawUnsafe(
    `
      UPDATE travel_service_payments
      SET status = COALESCE($2, status),
          return_status = COALESCE($3, return_status),
          raw = COALESCE($4::jsonb, raw),
          updated_at = NOW()
      WHERE id = (
        SELECT id
        FROM travel_service_payments
        WHERE service_id = $1
        ORDER BY created_at DESC
        LIMIT 1
      )
    `,
    serviceId,
    patch.status ?? null,
    patch.returnStatus ?? null,
    patch.raw ? JSON.stringify(patch.raw) : null,
  );
}

export async function getTravelServicePaymentByReference(externalReference: string) {
  await ensureTravelServicePaymentsTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `
      SELECT id, service_id, payer_email, provider, payment_type, plan_type, currency, amount, promo_code,
             external_reference, provider_payment_id, merchant_checkout_token, checkout_url, status, return_status, raw, paid_at,
             request_kind, previous_plan, requested_plan, source_service_id, created_at, updated_at
      FROM travel_service_payments
      WHERE external_reference = $1
      LIMIT 1
    `,
    externalReference,
  );
  return rows[0] ? mapTravelServicePayment(rows[0]) : null;
}

export async function getLatestTravelServicePaymentByServiceId(serviceId: string) {
  await ensureTravelServicePaymentsTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `
      SELECT id, service_id, payer_email, provider, payment_type, plan_type, currency, amount, promo_code,
             external_reference, provider_payment_id, merchant_checkout_token, checkout_url, status, return_status, raw, paid_at,
             request_kind, previous_plan, requested_plan, source_service_id, created_at, updated_at
      FROM travel_service_payments
      WHERE service_id = $1
      ORDER BY created_at DESC
      LIMIT 1
    `,
    serviceId,
  );
  return rows[0] ? mapTravelServicePayment(rows[0]) : null;
}

export async function getTravelServicePaymentByProviderPaymentId(providerPaymentId: string) {
  await ensureTravelServicePaymentsTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `
      SELECT id, service_id, payer_email, provider, payment_type, plan_type, currency, amount, promo_code,
             external_reference, provider_payment_id, merchant_checkout_token, checkout_url, status, return_status, raw, paid_at,
             request_kind, previous_plan, requested_plan, source_service_id, created_at, updated_at
      FROM travel_service_payments
      WHERE provider_payment_id = $1
      ORDER BY created_at DESC
      LIMIT 1
    `,
    providerPaymentId,
  );
  return rows[0] ? mapTravelServicePayment(rows[0]) : null;
}

export async function listTravelServicePayments() {
  await ensureTravelServicePaymentsTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT p.id,
           p.service_id,
           p.payer_email,
           p.provider,
           p.payment_type,
           p.plan_type,
           p.currency,
           p.amount,
           p.promo_code,
           p.external_reference,
           p.provider_payment_id,
           p.merchant_checkout_token,
           p.checkout_url,
           p.status,
           p.return_status,
           p.raw,
           p.paid_at,
           p.created_at,
           p.updated_at,
           ts."whatSearching" AS service_extra,
           COALESCE(NULLIF(p.request_kind, ''), COALESCE(ts."whatSearching"::jsonb->>'requestKind', '')) AS request_kind,
           COALESCE(NULLIF(p.previous_plan, ''), COALESCE(ts."whatSearching"::jsonb->>'previousPlan', '')) AS previous_plan,
           COALESCE(NULLIF(p.requested_plan, ''), COALESCE(ts."whatSearching"::jsonb->>'requestedPlan', '')) AS requested_plan,
           COALESCE(NULLIF(p.source_service_id, ''), COALESCE(ts."whatSearching"::jsonb->>'sourceServiceId', '')) AS source_service_id
    FROM travel_service_payments p
    LEFT JOIN travel_services ts ON ts.id = p.service_id
    ORDER BY p.created_at DESC
  `);
  return rows.map((row) => mapTravelServicePayment({
    ...row,
    raw: mergeRefundSnapshot(row.raw, row.service_extra),
  }));
}

export async function deleteTravelServicePayments(input: {
  id?: string;
  ids?: string[];
  mode?: "all_rejected";
  email?: string;
  onlyRejected?: boolean;
}) {
  await ensureTravelServicePaymentsTable();
  const singleId = String(input.id ?? "").trim();
  const normalizedIds = Array.from(
    new Set(
      [singleId, ...(Array.isArray(input.ids) ? input.ids : [])]
        .map((v) => String(v ?? "").trim())
        .filter(Boolean),
    ),
  );
  const email = String(input.email ?? "").trim().toLowerCase();

  if (input.mode === "all_rejected") {
    if (email) {
      const deletedCount = await prisma.$executeRawUnsafe(
        `
          DELETE FROM travel_service_payments
          WHERE LOWER(COALESCE(status, '')) IN ('failed', 'cancelled', 'canceled', 'rejected')
            AND LOWER(COALESCE(payer_email, '')) = $1
        `,
        email,
      );
      return { deletedCount: Number(deletedCount) || 0 };
    }
    const deletedCount = await prisma.$executeRawUnsafe(
      `
        DELETE FROM travel_service_payments
        WHERE LOWER(COALESCE(status, '')) IN ('failed', 'cancelled', 'canceled', 'rejected')
      `,
    );
    return { deletedCount: Number(deletedCount) || 0 };
  }

  if (!normalizedIds.length) {
    return { deletedCount: 0 };
  }

  if (input.onlyRejected) {
    const deletedCount = await prisma.$executeRawUnsafe(
      `
        DELETE FROM travel_service_payments
        WHERE id = ANY($1::text[])
          AND LOWER(COALESCE(status, '')) IN ('failed', 'cancelled', 'canceled', 'rejected')
      `,
      normalizedIds,
    );
    return { deletedCount: Number(deletedCount) || 0 };
  }

  const deletedCount = await prisma.$executeRawUnsafe(
    `
      DELETE FROM travel_service_payments
      WHERE id = ANY($1::text[])
    `,
    normalizedIds,
  );
  return { deletedCount: Number(deletedCount) || 0 };
}
