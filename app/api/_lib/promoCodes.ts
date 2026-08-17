import { prisma } from "@/app/lib/prisma";

export type PromoCodeRecord = {
  id: string;
  code: string;
  discountPercent: number;
  customDurationDays: number | null;
  customPrice: number | null;
  expiresAt: string | null;
  maxUses: number | null;
  usedCount: number;
  scope: "all" | "partners";
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

const PROMO_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS promo_codes (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    discount_percent INTEGER NOT NULL,
    custom_duration_days INTEGER NULL,
    custom_price NUMERIC NULL,
    expires_at TIMESTAMPTZ NULL,
    max_uses INTEGER NULL,
    used_count INTEGER NOT NULL DEFAULT 0,
    promo_scope TEXT NOT NULL DEFAULT 'all',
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
  const rawDuration = row.custom_duration_days !== null && row.custom_duration_days !== undefined ? Number(row.custom_duration_days) : null;
  const rawPrice = row.custom_price !== null && row.custom_price !== undefined ? Number(row.custom_price) : null;
  return {
    id: String(row.id),
    code: String(row.code),
    discountPercent: Number(row.discount_percent ?? 0),
    customDurationDays: rawDuration && rawDuration > 0 ? Math.round(rawDuration) : null,
    customPrice: rawPrice !== null && Number.isFinite(rawPrice) && rawPrice >= 0 ? Number(rawPrice.toFixed(2)) : null,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    maxUses: row.max_uses === null || row.max_uses === undefined ? null : Number(row.max_uses),
    usedCount: Number(row.used_count ?? 0),
    scope: rawScope === "partners" ? "partners" : "all",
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
    ADD COLUMN IF NOT EXISTS custom_duration_days INTEGER NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE promo_codes
    ADD COLUMN IF NOT EXISTS custom_price NUMERIC NULL
  `);
}

export async function listPromoCodes() {
  await ensurePromoCodesTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT id, code, discount_percent, custom_duration_days, custom_price, expires_at, max_uses, used_count, promo_scope, is_active, created_at, updated_at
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
      SELECT id, code, discount_percent, custom_duration_days, custom_price, expires_at, max_uses, used_count, promo_scope, is_active, created_at, updated_at
      FROM promo_codes
      WHERE code = $1
      LIMIT 1
    `,
    code,
  );
  return rows.length ? mapPromoRecord(rows[0]) : null;
}
