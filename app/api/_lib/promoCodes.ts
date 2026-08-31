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
  const rawDuration = Number(row.duration_days);
  const rawPrice = Number(row.custom_price);
  return {
    id: String(row.id),
    code: String(row.code),
    discountPercent: Number(row.discount_percent ?? 0),
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    maxUses: row.max_uses === null || row.max_uses === undefined ? null : Number(row.max_uses),
    usedCount: Number(row.used_count ?? 0),
    scope: rawScope === "partners" ? "partners" : "all",
    durationDays: Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null,
    customPrice: Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null,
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
  // if (promo.scope === "partners" && options.isPartner !== true) {
  //   return { valid: false, reason: "partner_only", remainingUses: null };
  // }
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

export async function isPromoCodeAlreadyUsedByEmail(rawCode: string, rawEmail: string): Promise<boolean> {
  const code = normalizePromoCode(rawCode);
  const email = String(rawEmail ?? "").trim().toLowerCase();
  if (!code || !email) return false;

  await ensurePromoCodesTable();

  try {
    const services = await prisma.$queryRawUnsafe<any[]>(
      `
        SELECT id
        FROM travel_services
        WHERE LOWER(email) = $1
          AND UPPER(COALESCE("whatStop", '')) NOT IN ('RECHAZADO', 'REJECTED', 'CANCELLED', 'ELIMINADO')
          AND (
            UPPER(COALESCE("whatSearching"->>'promoCode', '')) = $2
            OR UPPER(COALESCE("whatSearching"->>'promo_code', '')) = $2
          )
        LIMIT 1
      `,
      email,
      code,
    );
    if (services.length > 0) return true;
  } catch {
    // fallback
  }

  try {
    const payments = await prisma.$queryRawUnsafe<any[]>(
      `
        SELECT id
        FROM travel_service_payments
        WHERE LOWER(payer_email) = $1
          AND UPPER(COALESCE(promo_code, '')) = $2
          AND status IN ('CONFIRMED', 'PAID', 'SUCCESS', 'approved')
        LIMIT 1
      `,
      email,
      code,
    );
    if (payments.length > 0) return true;
  } catch {
    // fallback
  }

  return false;
}

export async function checkPromoCodeValidity(
  rawCode: string,
  options: { isPartner?: boolean; email?: string } = {},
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
      errorCode: status.reason === "expired" ? "promo_expired" : status.reason === "max_uses_reached" ? "promo_max_uses_reached" : "promo_inactive",
      error: status.reason === "expired" ? "El código promocional ya venció." : status.reason === "max_uses_reached" ? "El código promocional ya alcanzó su límite de uso." : "El código promocional no está activo.",
      promo,
      remainingUses: status.remainingUses,
    };
  }

  if (options.email) {
    const alreadyUsed = await isPromoCodeAlreadyUsedByEmail(rawCode, options.email);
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
