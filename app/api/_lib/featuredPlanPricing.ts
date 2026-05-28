import { prisma } from "@/app/lib/prisma";

export type FeaturedPlanPriceRule = {
  id: string;
  country: string | null;
  currency: "ARS" | "USD";
  amount: number;
  checkoutUrl: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

const TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS featured_plan_prices (
    id TEXT PRIMARY KEY,
    country TEXT NULL,
    currency TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    checkout_url TEXT NULL,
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
    currency: String(row.currency).toUpperCase() as "ARS" | "USD",
    amount: Number(row.amount ?? 0),
    checkoutUrl: row.checkout_url ? String(row.checkout_url) : null,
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

export async function ensureFeaturedPlanPricesTable() {
  await prisma.$executeRawUnsafe(TABLE_SQL);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE featured_plan_prices
    ADD COLUMN IF NOT EXISTS checkout_url TEXT NULL
  `);
}

export async function listFeaturedPlanPrices() {
  await ensureFeaturedPlanPricesTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT id, country, currency, amount, checkout_url, is_default, is_active, created_at, updated_at
    FROM featured_plan_prices
    ORDER BY is_default DESC, country ASC NULLS LAST, created_at DESC
  `);
  return rows.map(mapRule);
}

export async function resolveFeaturedPlanPriceByCountry(country: string) {
  const all = await listFeaturedPlanPrices();
  const normalized = normalizeCountry(country);
  const exact = all.find((item) => item.isActive && item.country && !isGenericCountry(item.country) && normalizeCountry(item.country) === normalized);
  if (exact) return exact;
  const fallback = all.find((item) => item.isActive && (item.isDefault || isGenericCountry(item.country)));
  if (fallback) return fallback;
  return { id: "fallback", country: null, currency: "USD" as const, amount: 0, isDefault: true, isActive: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
}
