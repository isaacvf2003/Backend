import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";

export type TravelServicePaymentStatus =
  | "pending"
  | "processing"
  | "paid"
  | "failed"
  | "cancelled";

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
      checkout_url TEXT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      return_status TEXT NULL,
      raw JSONB NULL,
      paid_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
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
}) {
  await ensureTravelServicePaymentsTable();
  const id = randomUUID();
  const externalReference = `tg-ts-${input.serviceId}-${id.slice(0, 8)}`;
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO travel_service_payments (
        id, service_id, payer_email, provider, payment_type, plan_type,
        currency, amount, promo_code, external_reference, status, created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',NOW(),NOW()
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
  );
  return { id, externalReference };
}

export async function updateTravelServicePaymentByReference(
  externalReference: string,
  patch: {
    status?: TravelServicePaymentStatus;
    returnStatus?: string | null;
    providerPaymentId?: string | null;
    checkoutUrl?: string | null;
    raw?: unknown;
    paidAt?: Date | null;
  },
) {
  await ensureTravelServicePaymentsTable();
  await prisma.$executeRawUnsafe(
    `
      UPDATE travel_service_payments
      SET status = COALESCE($2, status),
          return_status = COALESCE($3, return_status),
          provider_payment_id = COALESCE($4, provider_payment_id),
          checkout_url = COALESCE($5, checkout_url),
          raw = COALESCE($6::jsonb, raw),
          paid_at = COALESCE($7, paid_at),
          updated_at = NOW()
      WHERE external_reference = $1
    `,
    externalReference,
    patch.status ?? null,
    patch.returnStatus ?? null,
    patch.providerPaymentId ?? null,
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

