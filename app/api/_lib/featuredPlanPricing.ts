import { prisma } from "@/app/lib/prisma";
import { randomUUID } from "crypto";

export type FeaturedPricingOption = "featured_120d" | "featured_alternate";
export type FeaturedPricePlanType = FeaturedPricingOption | "featured_monthly";

export type FeaturedPlanPriceRule = {
  id: string;
  country: string | null;
  planType: FeaturedPricePlanType;
  currency: "ARS" | "USD";
  amount: number;
  checkoutUrl: string | null;
  providerMode: "link" | "api" | null;
  providerResourceId: string | null;
  providerCheckoutUrl: string | null;
  providerRaw: unknown | null;
  durationDays: number;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

const TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS featured_plan_prices (
    id TEXT PRIMARY KEY,
    country TEXT NULL,
    plan_type TEXT NOT NULL DEFAULT 'featured_120d',
    currency TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    checkout_url TEXT NULL,
    provider_mode TEXT NULL,
    provider_resource_id TEXT NULL,
    provider_checkout_url TEXT NULL,
    provider_raw JSONB NULL,
    duration_days INTEGER NOT NULL DEFAULT 120,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

function mapRule(row: any): FeaturedPlanPriceRule {
  return {
    id: String(row.id),
    country: row.country ? String(row.country) : null,
    planType: normalizePricePlanType(row.plan_type),
    currency: String(row.currency).toUpperCase() as "ARS" | "USD",
    amount: Number(row.amount ?? 0),
    checkoutUrl: row.checkout_url ? String(row.checkout_url) : null,
    providerMode: row.provider_mode ? (String(row.provider_mode).trim().toLowerCase() === "api" ? "api" : "link") : null,
    providerResourceId: row.provider_resource_id ? String(row.provider_resource_id) : null,
    providerCheckoutUrl: row.provider_checkout_url ? String(row.provider_checkout_url) : null,
    providerRaw: row.provider_raw ?? null,
    durationDays: Number.isFinite(Number(row.duration_days)) && Number(row.duration_days) > 0 ? Number(row.duration_days) : 120,
    isDefault: Boolean(row.is_default),
    isActive: Boolean(row.is_active),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function normalizeCountry(value: string) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

function isGenericCountry(value: string | null | undefined) {
  const normalized = normalizeCountry(String(value ?? ""));
  return ["", "-", "seleccionar pais", "seleccionar paises", "todos", "todos los paises", "all", "default"].includes(normalized);
}

function normalizeDurationDays(value: unknown) {
  const parsed = Number(value ?? 120);
  if (!Number.isFinite(parsed) || parsed < 1) return 120;
  return Math.round(parsed);
}

export async function ensureFeaturedPlanPricesTable() {
  await prisma.$executeRawUnsafe(TABLE_SQL);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS checkout_url TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS plan_type TEXT NOT NULL DEFAULT 'featured_120d'
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS provider_mode TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS provider_resource_id TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS provider_checkout_url TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS provider_raw JSONB NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS duration_days INTEGER NOT NULL DEFAULT 120
  `);
}

export async function listFeaturedPlanPrices() {
  await ensureFeaturedPlanPricesTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT id, country, plan_type, currency, amount, checkout_url, provider_mode, provider_resource_id, provider_checkout_url, provider_raw, duration_days, is_default, is_active, created_at, updated_at
    FROM featured_plan_prices
    ORDER BY plan_type ASC, is_default DESC, country ASC NULLS LAST, created_at DESC
  `);
  return rows.map(mapRule);
}

export async function getFeaturedPlanPriceById(id: string) {
  await ensureFeaturedPlanPricesTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `
      SELECT id, country, plan_type, currency, amount, checkout_url, provider_mode, provider_resource_id, provider_checkout_url, provider_raw, duration_days, is_default, is_active, created_at, updated_at
      FROM featured_plan_prices
      WHERE id = $1
      LIMIT 1
    `,
    id,
  );
  return rows[0] ? mapRule(rows[0]) : null;
}

export function normalizePricePlanType(value: string) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return normalized === "featured_monthly" ? "featured_monthly" : normalizeFeaturedPricingOption(normalized);
}

export function normalizeFeaturedPricingOption(value: unknown): FeaturedPricingOption {
  return value === "featured_alternate" ? "featured_alternate" : "featured_120d";
}

export function matchesFeaturedQuote(expected: unknown, amount: number, currency: string, durationDays: number) {
  if (!expected || typeof expected !== "object") return false;
  const quote = expected as Record<string, unknown>;
  return typeof quote.amount === "number" && Math.round(quote.amount * 100) === Math.round(amount * 100)
    && quote.currency === currency && quote.durationDays === durationDays;
}

export async function createFeaturedPlanPriceRule(input: {
  country?: string | null;
  planType?: FeaturedPricePlanType;
  currency?: "ARS" | "USD";
  amount: number;
  checkoutUrl?: string | null;
  providerMode?: "link" | "api" | null;
  providerResourceId?: string | null;
  providerCheckoutUrl?: string | null;
  providerRaw?: unknown;
  durationDays?: number;
  isDefault?: boolean;
  isActive?: boolean;
}) {
  await ensureFeaturedPlanPricesTable();
  const id = randomUUID();
  const normalizedPlanType = normalizePricePlanType(input.planType ?? "featured_120d");
  if (input.isDefault) {
    await prisma.$executeRawUnsafe(`UPDATE featured_plan_prices SET is_default = FALSE WHERE is_default = TRUE AND plan_type = $1`, normalizedPlanType);
  }
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO featured_plan_prices (
        id, country, plan_type, currency, amount, checkout_url,
        provider_mode, provider_resource_id, provider_checkout_url, provider_raw, duration_days,
        is_default, is_active, created_at, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, NOW(), NOW())
    `,
    id,
    input.country ?? null,
    normalizedPlanType,
    input.currency ?? "USD",
    Number(input.amount ?? 0),
    input.checkoutUrl ?? null,
    input.providerMode ?? null,
    input.providerResourceId ?? null,
    input.providerCheckoutUrl ?? null,
    input.providerRaw ? JSON.stringify(input.providerRaw) : null,
    normalizeDurationDays(input.durationDays),
    input.isDefault === true,
    input.isActive !== false,
  );
  return getFeaturedPlanPriceById(id);
}

export async function updateFeaturedPlanPriceRule(input: {
  id: string;
  country?: string | null;
  planType?: FeaturedPricePlanType;
  currency?: "ARS" | "USD";
  amount?: number;
  checkoutUrl?: string | null;
  providerMode?: "link" | "api" | null;
  providerResourceId?: string | null;
  providerCheckoutUrl?: string | null;
  providerRaw?: unknown;
  durationDays?: number;
  isDefault?: boolean;
  isActive?: boolean;
}) {
  await ensureFeaturedPlanPricesTable();
  const current = await getFeaturedPlanPriceById(input.id);
  const normalizedPlanType = normalizePricePlanType(input.planType ?? current?.planType ?? "featured_120d");
  if (input.isDefault) {
    await prisma.$executeRawUnsafe(`UPDATE featured_plan_prices SET is_default = FALSE WHERE is_default = TRUE AND plan_type = $1`, normalizedPlanType);
  }
  await prisma.$executeRawUnsafe(
    `
      UPDATE featured_plan_prices
      SET country = $1,
          plan_type = $2,
          currency = $3,
          amount = $4,
          checkout_url = $5,
          provider_mode = $6,
          provider_resource_id = $7,
          provider_checkout_url = $8,
          provider_raw = $9::jsonb,
          duration_days = $10,
          is_default = $11,
          is_active = $12,
          updated_at = NOW()
      WHERE id = $13
    `,
    input.country ?? current?.country ?? null,
    normalizedPlanType,
    input.currency ?? current?.currency ?? "USD",
    input.amount === undefined ? Number(current?.amount ?? 0) : Number(input.amount),
    input.checkoutUrl ?? current?.checkoutUrl ?? null,
    input.providerMode ?? current?.providerMode ?? null,
    input.providerResourceId ?? current?.providerResourceId ?? null,
    input.providerCheckoutUrl ?? current?.providerCheckoutUrl ?? null,
    input.providerRaw ? JSON.stringify(input.providerRaw) : JSON.stringify(current?.providerRaw ?? null),
    normalizeDurationDays(input.durationDays ?? current?.durationDays),
    input.isDefault === undefined ? Boolean(current?.isDefault) : input.isDefault,
    input.isActive === undefined ? Boolean(current?.isActive ?? true) : input.isActive,
    input.id,
  );
  return getFeaturedPlanPriceById(input.id);
}

export async function deleteFeaturedPlanPriceRule(id: string) {
  await ensureFeaturedPlanPricesTable();
  await prisma.$executeRawUnsafe(`DELETE FROM featured_plan_prices WHERE id = $1`, id);
}

export async function resolveFeaturedPlanPriceByCountry(country: string, planType: string = "featured_120d") {
  const all = await listFeaturedPlanPrices();
  const normalizedPlanType = normalizePricePlanType(planType);
  const scoped = all.filter((item) => item.planType === normalizedPlanType);
  const normalized = normalizeCountry(country);
  const exact = scoped.find((item) => item.isActive && item.country && !isGenericCountry(item.country) && normalizeCountry(item.country) === normalized);
  if (exact) return exact;
  const fallback = scoped.find((item) => item.isActive && (item.isDefault || isGenericCountry(item.country)));
  if (fallback) return fallback;
  return {
    id: "fallback",
    country: null,
    planType: normalizedPlanType,
    currency: "USD" as const,
    amount: 0,
    checkoutUrl: null,
    providerMode: null,
    providerResourceId: null,
    providerCheckoutUrl: null,
    providerRaw: null,
    durationDays: 120,
    isDefault: true,
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
