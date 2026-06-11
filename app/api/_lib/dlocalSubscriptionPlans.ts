import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";

export type DlocalSubscriptionPlanProviderMode = "api" | "manual";

export type DlocalSubscriptionPlanRecord = {
  id: string;
  featuredPlanPriceId: string | null;
  country: string | null;
  currency: "ARS" | "USD";
  name: string;
  description: string | null;
  amount: number;
  frequencyType: "MONTHLY";
  frequencyValue: number;
  dayOfMonth: number | null;
  maxPeriods: number | null;
  successUrl: string | null;
  backUrl: string | null;
  errorUrl: string | null;
  notificationUrl: string | null;
  manualSubscribeUrl: string | null;
  providerMode: DlocalSubscriptionPlanProviderMode;
  dlocalPlanId: string | null;
  planToken: string | null;
  subscribeUrl: string | null;
  providerRaw: unknown | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

const TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS dlocal_subscription_plans (
    id TEXT PRIMARY KEY,
    featured_plan_price_id TEXT NULL,
    country TEXT NULL,
    currency TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NULL,
    amount NUMERIC(12,2) NOT NULL,
    frequency_type TEXT NOT NULL DEFAULT 'MONTHLY',
    frequency_value INTEGER NOT NULL DEFAULT 1,
    day_of_month INTEGER NULL,
    max_periods INTEGER NULL,
    success_url TEXT NULL,
    back_url TEXT NULL,
    error_url TEXT NULL,
    notification_url TEXT NULL,
    manual_subscribe_url TEXT NULL,
    provider_mode TEXT NOT NULL DEFAULT 'api',
    dlocal_plan_id TEXT NULL,
    plan_token TEXT NULL,
    subscribe_url TEXT NULL,
    provider_raw JSONB NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

function normalizeProviderMode(value: unknown): DlocalSubscriptionPlanProviderMode {
  return String(value ?? "").trim().toLowerCase() === "manual" ? "manual" : "api";
}

function mapPlan(row: any): DlocalSubscriptionPlanRecord {
  return {
    id: String(row.id),
    featuredPlanPriceId: row.featured_plan_price_id ? String(row.featured_plan_price_id) : null,
    country: row.country ? String(row.country) : null,
    currency: String(row.currency ?? "USD").toUpperCase() === "ARS" ? "ARS" : "USD",
    name: String(row.name ?? ""),
    description: row.description ? String(row.description) : null,
    amount: Number(row.amount ?? 0),
    frequencyType: "MONTHLY",
    frequencyValue: Number(row.frequency_value ?? 1) || 1,
    dayOfMonth: row.day_of_month === null || row.day_of_month === undefined ? null : Number(row.day_of_month),
    maxPeriods: row.max_periods === null || row.max_periods === undefined ? null : Number(row.max_periods),
    successUrl: row.success_url ? String(row.success_url) : null,
    backUrl: row.back_url ? String(row.back_url) : null,
    errorUrl: row.error_url ? String(row.error_url) : null,
    notificationUrl: row.notification_url ? String(row.notification_url) : null,
    manualSubscribeUrl: row.manual_subscribe_url ? String(row.manual_subscribe_url) : null,
    providerMode: normalizeProviderMode(row.provider_mode),
    dlocalPlanId: row.dlocal_plan_id ? String(row.dlocal_plan_id) : null,
    planToken: row.plan_token ? String(row.plan_token) : null,
    subscribeUrl: row.subscribe_url ? String(row.subscribe_url) : null,
    providerRaw: row.provider_raw ?? null,
    active: Boolean(row.active),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function ensureDlocalSubscriptionPlansTable() {
  await prisma.$executeRawUnsafe(TABLE_SQL);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS featured_plan_price_id TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS country TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS manual_subscribe_url TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS provider_mode TEXT NOT NULL DEFAULT 'api'
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS dlocal_plan_id TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS plan_token TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS subscribe_url TEXT NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS provider_raw JSONB NULL
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE dlocal_subscription_plans
    ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS dlocal_subscription_plans_price_rule_idx
    ON dlocal_subscription_plans (featured_plan_price_id, active, created_at DESC)
  `);
}

export async function listDlocalSubscriptionPlans() {
  await ensureDlocalSubscriptionPlansTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT id,
           featured_plan_price_id,
           country,
           currency,
           name,
           description,
           amount,
           frequency_type,
           frequency_value,
           day_of_month,
           max_periods,
           success_url,
           back_url,
           error_url,
           notification_url,
           manual_subscribe_url,
           provider_mode,
           dlocal_plan_id,
           plan_token,
           subscribe_url,
           provider_raw,
           active,
           created_at,
           updated_at
    FROM dlocal_subscription_plans
    ORDER BY active DESC, created_at DESC
  `);
  return rows.map(mapPlan);
}

export async function getDlocalSubscriptionPlanById(id: string) {
  await ensureDlocalSubscriptionPlansTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `
      SELECT id,
             featured_plan_price_id,
             country,
             currency,
             name,
             description,
             amount,
             frequency_type,
             frequency_value,
             day_of_month,
             max_periods,
             success_url,
             back_url,
             error_url,
             notification_url,
             manual_subscribe_url,
             provider_mode,
             dlocal_plan_id,
             plan_token,
             subscribe_url,
             provider_raw,
             active,
             created_at,
             updated_at
      FROM dlocal_subscription_plans
      WHERE id = $1
      LIMIT 1
    `,
    id,
  );
  return rows[0] ? mapPlan(rows[0]) : null;
}

export async function getActiveDlocalSubscriptionPlanByPriceRuleId(featuredPlanPriceId: string) {
  await ensureDlocalSubscriptionPlansTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `
      SELECT id,
             featured_plan_price_id,
             country,
             currency,
             name,
             description,
             amount,
             frequency_type,
             frequency_value,
             day_of_month,
             max_periods,
             success_url,
             back_url,
             error_url,
             notification_url,
             manual_subscribe_url,
             provider_mode,
             dlocal_plan_id,
             plan_token,
             subscribe_url,
             provider_raw,
             active,
             created_at,
             updated_at
      FROM dlocal_subscription_plans
      WHERE featured_plan_price_id = $1
        AND active = TRUE
      ORDER BY created_at DESC
      LIMIT 1
    `,
    featuredPlanPriceId,
  );
  return rows[0] ? mapPlan(rows[0]) : null;
}

export async function deactivateSubscriptionPlansForPriceRule(featuredPlanPriceId: string, exceptId?: string | null) {
  await ensureDlocalSubscriptionPlansTable();
  if (exceptId) {
    await prisma.$executeRawUnsafe(
      `
        UPDATE dlocal_subscription_plans
        SET active = FALSE,
            updated_at = NOW()
        WHERE featured_plan_price_id = $1
          AND id <> $2
      `,
      featuredPlanPriceId,
      exceptId,
    );
    return;
  }
  await prisma.$executeRawUnsafe(
    `
      UPDATE dlocal_subscription_plans
      SET active = FALSE,
          updated_at = NOW()
      WHERE featured_plan_price_id = $1
    `,
    featuredPlanPriceId,
  );
}

export async function createDlocalSubscriptionPlanRecord(input: {
  featuredPlanPriceId?: string | null;
  country?: string | null;
  currency: string;
  name: string;
  description?: string | null;
  amount: number;
  frequencyValue?: number;
  dayOfMonth?: number | null;
  maxPeriods?: number | null;
  successUrl?: string | null;
  backUrl?: string | null;
  errorUrl?: string | null;
  notificationUrl?: string | null;
  manualSubscribeUrl?: string | null;
  providerMode?: DlocalSubscriptionPlanProviderMode;
  dlocalPlanId?: string | null;
  planToken?: string | null;
  subscribeUrl?: string | null;
  providerRaw?: unknown;
  active?: boolean;
}) {
  await ensureDlocalSubscriptionPlansTable();
  const id = randomUUID();
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO dlocal_subscription_plans (
        id,
        featured_plan_price_id,
        country,
        currency,
        name,
        description,
        amount,
        frequency_type,
        frequency_value,
        day_of_month,
        max_periods,
        success_url,
        back_url,
        error_url,
        notification_url,
        manual_subscribe_url,
        provider_mode,
        dlocal_plan_id,
        plan_token,
        subscribe_url,
        provider_raw,
        active,
        created_at,
        updated_at
      )
      VALUES (
        $1,$2,$3,$4,$5,$6,$7,'MONTHLY',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21,NOW(),NOW()
      )
    `,
    id,
    input.featuredPlanPriceId ?? null,
    input.country ?? null,
    String(input.currency ?? "USD").toUpperCase(),
    String(input.name ?? "").trim(),
    input.description ? String(input.description) : null,
    Number(input.amount ?? 0),
    Number(input.frequencyValue ?? 1) || 1,
    input.dayOfMonth ?? null,
    input.maxPeriods ?? null,
    input.successUrl ?? null,
    input.backUrl ?? null,
    input.errorUrl ?? null,
    input.notificationUrl ?? null,
    input.manualSubscribeUrl ?? null,
    normalizeProviderMode(input.providerMode),
    input.dlocalPlanId ?? null,
    input.planToken ?? null,
    input.subscribeUrl ?? null,
    input.providerRaw ? JSON.stringify(input.providerRaw) : null,
    input.active !== false,
  );
  return getDlocalSubscriptionPlanById(id);
}

export async function updateDlocalSubscriptionPlanRecord(input: {
  id: string;
  featuredPlanPriceId?: string | null;
  country?: string | null;
  currency?: string;
  name?: string;
  description?: string | null;
  amount?: number;
  frequencyValue?: number;
  dayOfMonth?: number | null;
  maxPeriods?: number | null;
  successUrl?: string | null;
  backUrl?: string | null;
  errorUrl?: string | null;
  notificationUrl?: string | null;
  manualSubscribeUrl?: string | null;
  providerMode?: DlocalSubscriptionPlanProviderMode;
  dlocalPlanId?: string | null;
  planToken?: string | null;
  subscribeUrl?: string | null;
  providerRaw?: unknown;
  active?: boolean;
}) {
  await ensureDlocalSubscriptionPlansTable();
  await prisma.$executeRawUnsafe(
    `
      UPDATE dlocal_subscription_plans
      SET featured_plan_price_id = COALESCE($2, featured_plan_price_id),
          country = COALESCE($3, country),
          currency = COALESCE($4, currency),
          name = COALESCE($5, name),
          description = $6,
          amount = COALESCE($7, amount),
          frequency_value = COALESCE($8, frequency_value),
          day_of_month = $9,
          max_periods = $10,
          success_url = $11,
          back_url = $12,
          error_url = $13,
          notification_url = $14,
          manual_subscribe_url = $15,
          provider_mode = COALESCE($16, provider_mode),
          dlocal_plan_id = $17,
          plan_token = $18,
          subscribe_url = $19,
          provider_raw = COALESCE($20::jsonb, provider_raw),
          active = COALESCE($21, active),
          updated_at = NOW()
      WHERE id = $1
    `,
    input.id,
    input.featuredPlanPriceId ?? null,
    input.country ?? null,
    input.currency ? String(input.currency).toUpperCase() : null,
    input.name ? String(input.name).trim() : null,
    input.description === undefined ? null : (input.description ? String(input.description) : null),
    input.amount === undefined ? null : Number(input.amount),
    input.frequencyValue === undefined ? null : Number(input.frequencyValue),
    input.dayOfMonth === undefined ? null : input.dayOfMonth,
    input.maxPeriods === undefined ? null : input.maxPeriods,
    input.successUrl === undefined ? null : input.successUrl,
    input.backUrl === undefined ? null : input.backUrl,
    input.errorUrl === undefined ? null : input.errorUrl,
    input.notificationUrl === undefined ? null : input.notificationUrl,
    input.manualSubscribeUrl === undefined ? null : input.manualSubscribeUrl,
    input.providerMode ? normalizeProviderMode(input.providerMode) : null,
    input.dlocalPlanId === undefined ? null : input.dlocalPlanId,
    input.planToken === undefined ? null : input.planToken,
    input.subscribeUrl === undefined ? null : input.subscribeUrl,
    input.providerRaw ? JSON.stringify(input.providerRaw) : null,
    input.active === undefined ? null : input.active,
  );
  return getDlocalSubscriptionPlanById(input.id);
}
