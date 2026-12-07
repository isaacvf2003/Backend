import type { Prisma } from "@prisma/client";
import { prisma } from "@/app/lib/prisma";

export type PromoCodeRecord = {
  id: string;
  code: string;
  discountPercent: number;
  expiresAt: string | null;
  maxUses: number | null;
  usedCount: number;
  scope: "all" | "partners";
  durationDays: number | null;
  customPrice: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

const PROMO_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS promo_codes (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    discount_percent INTEGER NOT NULL,
    expires_at TIMESTAMPTZ NULL,
    max_uses INTEGER NULL,
    used_count INTEGER NOT NULL DEFAULT 0,
    promo_scope TEXT NOT NULL DEFAULT 'all',
    duration_days INTEGER NULL,
    custom_price NUMERIC(12,2) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

export function normalizePromoCode(value: string) {
  return String(value ?? "").trim().toUpperCase();
}

function mapPromoRecord(row: any): PromoCodeRecord {
  const rawScope = String(row.promo_scope ?? row.scope ?? "all").toLowerCase();
  const hasDuration = row.duration_days !== null && row.duration_days !== undefined && String(row.duration_days).trim() !== "";
  const rawDuration = hasDuration ? Number(row.duration_days) : null;
  const hasCustomPrice = row.custom_price !== null && row.custom_price !== undefined && String(row.custom_price).trim() !== "";
  const rawPrice = hasCustomPrice ? Number(row.custom_price) : null;
  const hasMaxUses = row.max_uses !== null && row.max_uses !== undefined && String(row.max_uses).trim() !== "";
  const rawMaxUses = hasMaxUses ? Number(row.max_uses) : null;
  return {
    id: String(row.id),
    code: String(row.code),
    discountPercent: Number(row.discount_percent ?? 0),
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    maxUses: rawMaxUses !== null && Number.isFinite(rawMaxUses) && rawMaxUses >= 0 ? Math.round(rawMaxUses) : null,
    usedCount: Number(row.used_count ?? 0),
    scope: rawScope === "partners" ? "partners" : "all",
    durationDays: rawDuration !== null && Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null,
    customPrice: rawPrice !== null && Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null,
    isActive: Boolean(row.is_active),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function ensurePromoCodesTable() {
  await prisma.$executeRawUnsafe(PROMO_TABLE_SQL);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE promo_codes
    ADD COLUMN IF NOT EXISTS promo_scope TEXT NOT NULL DEFAULT 'all'
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE promo_codes
    ADD COLUMN IF NOT EXISTS duration_days INTEGER NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE promo_codes
    ADD COLUMN IF NOT EXISTS custom_price NUMERIC(12,2) NULL
  `);
}

/** Create once outside a redemption transaction. The unique indexes make concurrent
 * redemptions by the same service/email impossible, across all instances. */
export async function ensurePromoRedemptionsTable() {
  await ensurePromoCodesTable();
  await prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS promo_redemptions (
      promo_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      email TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (promo_id, service_id),
      UNIQUE (promo_id, email)
    )
  `;
  await prisma.$executeRaw`ALTER TABLE promo_redemptions ADD COLUMN IF NOT EXISTS payment_reference TEXT`;
  await prisma.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS promo_redemptions_payment_reference_idx ON promo_redemptions (payment_reference) WHERE payment_reference IS NOT NULL`;
  await prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS promo_redemption_releases (
      payment_reference TEXT PRIMARY KEY,
      promo_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      released_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

export async function bindPromoReservation(tx: Prisma.TransactionClient, promoId: string, serviceId: string, paymentReference: string) {
  const count = await tx.$executeRaw`
    UPDATE promo_redemptions SET payment_reference = ${paymentReference}
    WHERE promo_id = ${promoId} AND service_id = ${serviceId} AND payment_reference IS NULL
  `;
  if (count !== 1) throw new Error("PROMO_RESERVATION_CONFLICT");
}

// Only called inside the locked settlement transaction after a verified terminal provider status.
export async function releasePromoReservation(tx: Prisma.TransactionClient, serviceId: string, paymentReference: string) {
  const rows = await tx.$queryRaw<Array<{ promo_id: string }>>`
    DELETE FROM promo_redemptions WHERE service_id = ${serviceId} AND payment_reference = ${paymentReference}
    RETURNING promo_id
  `;
  if (!rows.length) return false;
  const promoId = rows[0].promo_id;
  await tx.$executeRaw`
    INSERT INTO promo_redemption_releases (payment_reference, promo_id, service_id)
    VALUES (${paymentReference}, ${promoId}, ${serviceId})
  `;
  await tx.$executeRaw`
    UPDATE promo_codes SET used_count = GREATEST(used_count - 1, 0), updated_at = NOW() WHERE id = ${promoId}
  `;
  return true;
}

export async function reservePromoRedemption(tx: Prisma.TransactionClient, promo: PromoCodeRecord, serviceId: string, email: string, isPartner: boolean) {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !serviceId) throw new Error("PROMO_NOT_AVAILABLE");
  const inserted = await tx.$executeRaw`
    INSERT INTO promo_redemptions (promo_id, service_id, email)
    VALUES (${promo.id}, ${serviceId}, ${normalizedEmail})
    ON CONFLICT DO NOTHING
  `;
  if (inserted !== 1) throw new Error("PROMO_NOT_AVAILABLE");
  // Match the reviewed quote version; a simultaneous admin change requires a new quote.
  const updated = await tx.$executeRaw`
    UPDATE promo_codes SET used_count = used_count + 1, updated_at = NOW()
    WHERE id = ${promo.id} AND code = ${promo.code}
      AND is_active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
      AND (max_uses IS NULL OR used_count < max_uses)
      AND (promo_scope <> 'partners' OR ${isPartner})
      AND discount_percent = ${promo.discountPercent}
      AND custom_price IS NOT DISTINCT FROM ${promo.customPrice}::numeric
      AND duration_days IS NOT DISTINCT FROM ${promo.durationDays}::integer
  `;
  if (updated !== 1) throw new Error("PROMO_NOT_AVAILABLE");
}


export async function listPromoCodes() {
  await ensurePromoCodesTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT id, code, discount_percent, expires_at, max_uses, used_count, promo_scope, duration_days, custom_price, is_active, created_at, updated_at
    FROM promo_codes
    ORDER BY created_at DESC
  `);
  return rows.map(mapPromoRecord);
}

export function promoCodeStatus(
  promo: PromoCodeRecord,
  options: { isPartner?: boolean } = {},
  now = new Date(),
): { valid: boolean; reason?: string; remainingUses: number | null } {
  if (!promo.isActive) return { valid: false, reason: "inactive", remainingUses: null };
  if (promo.scope === "partners" && options.isPartner !== true) {
    return { valid: false, reason: "partner_only", remainingUses: null };
  }
  if (promo.expiresAt && new Date(promo.expiresAt).getTime() < now.getTime()) {
    return { valid: false, reason: "expired", remainingUses: 0 };
  }
  if (promo.maxUses !== null) {
    const remaining = Math.max(promo.maxUses - promo.usedCount, 0);
    if (remaining <= 0) return { valid: false, reason: "max_uses_reached", remainingUses: 0 };
    return { valid: true, remainingUses: remaining };
  }
  return { valid: true, remainingUses: null };
}

export async function findPromoCodeByCode(rawCode: string) {
  await ensurePromoCodesTable();
  const code = normalizePromoCode(rawCode);
  if (!code) return null;
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `
      SELECT id, code, discount_percent, expires_at, max_uses, used_count, promo_scope, duration_days, custom_price, is_active, created_at, updated_at
      FROM promo_codes
      WHERE code = $1
      LIMIT 1
    `,
    code,
  );
  return rows.length ? mapPromoRecord(rows[0]) : null;
}

export async function isPromoCodeAlreadyUsedByEmail(
  rawCode: string,
  rawEmail: string,
  excludeServiceId?: string,
): Promise<boolean> {
  const code = normalizePromoCode(rawCode);
  const email = String(rawEmail ?? "").trim().toLowerCase();
  if (!code || !email) return false;

  await ensurePromoCodesTable();

  try {
    const redemptions = await prisma.$queryRawUnsafe<Array<{ promo_id: string }>>(
      `
        SELECT r.promo_id
        FROM promo_redemptions r
        JOIN promo_codes c ON c.id = r.promo_id
        WHERE LOWER(r.email) = $1
          AND UPPER(c.code) = $2
          AND ($3::text IS NULL OR r.service_id != $3)
        LIMIT 1
      `,
      email,
      code,
      excludeServiceId || null,
    );
    if (redemptions.length > 0) return true;
  } catch {
    // fallback if promo_redemptions table is not initialized yet
  }

  try {
    const services = await prisma.$queryRawUnsafe<Array<{ id: string; whatSearching: string | null }>>(
      `
        SELECT id, "whatSearching"
        FROM travel_services
        WHERE LOWER(email) = $1
          AND ($2::text IS NULL OR id != $2)
          AND LOWER(COALESCE(NULLIF("whatStop", ''), status, '')) NOT IN ('pendiente_pago', 'pago_cancelado', 'pago_fallido', 'rechazado', 'rejected', 'cancelled', 'canceled', 'eliminado', 'draft')
          AND UPPER(COALESCE("whatStop", '')) NOT IN ('PENDIENTE_PAGO', 'PAGO_CANCELADO', 'PAGO_FALLIDO', 'RECHAZADO', 'REJECTED', 'CANCELLED', 'CANCELED', 'ELIMINADO', 'DRAFT')
      `,
      email,
      excludeServiceId || null,
    );
    for (const service of services) {
      try {
        const extra = typeof service.whatSearching === "string" ? JSON.parse(service.whatSearching || "{}") : (service.whatSearching || {});
        const promoInExtra = String(extra?.promoCode ?? extra?.promo_code ?? "").trim().toUpperCase();
        if (promoInExtra === code) {
          return true;
        }
      } catch {}
    }
  } catch {
    // fallback
  }

  try {
    const payments = await prisma.$queryRawUnsafe<any[]>(
      `
        SELECT id
        FROM travel_service_payments
        WHERE LOWER(payer_email) = $1
          AND ($3::text IS NULL OR service_id != $3)
          AND UPPER(COALESCE(promo_code, '')) = $2
          AND LOWER(status) IN ('confirmed', 'paid', 'success', 'approved')
        LIMIT 1
      `,
      email,
      code,
      excludeServiceId || null,
    );
    if (payments.length > 0) return true;
  } catch {
    // fallback
  }

  return false;
}

export async function checkPromoCodeValidity(
  rawCode: string,
  options: { isPartner?: boolean; email?: string; excludeServiceId?: string } = {},
  now = new Date(),
) {
  const promo = await findPromoCodeByCode(rawCode);
  if (!promo) {
    return {
      valid: false,
      reason: "invalid",
      errorCode: "promo_invalid",
      error: "Código promocional inválido.",
      promo: null,
      remainingUses: null,
    };
  }

  const status = promoCodeStatus(promo, options, now);
  if (!status.valid) {
    return {
      valid: false,
      reason: status.reason,
      errorCode: status.reason === "partner_only" ? "promo_partner_only" : status.reason === "expired" ? "promo_expired" : status.reason === "max_uses_reached" ? "promo_max_uses_reached" : "promo_inactive",
      error: status.reason === "partner_only" ? "El código es exclusivo para socios autorizados." : status.reason === "expired" ? "El código promocional ya venció." : status.reason === "max_uses_reached" ? "El código promocional ya alcanzó su límite de uso." : "El código promocional no está activo.",
      promo,
      remainingUses: status.remainingUses,
    };
  }

  if (options.email) {
    const alreadyUsed = await isPromoCodeAlreadyUsedByEmail(rawCode, options.email, options.excludeServiceId);
    if (alreadyUsed) {
      return {
        valid: false,
        reason: "already_used_by_user",
        errorCode: "promo_already_used_by_user",
        error: "Este código de descuento ya fue utilizado anteriormente.",
        promo,
        remainingUses: status.remainingUses,
      };
    }
  }

  return { valid: true, promo, remainingUses: status.remainingUses };
}
