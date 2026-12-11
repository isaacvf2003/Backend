import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";
import { ensureFeaturedPlanPricesTable, listFeaturedPlanPrices, normalizePricePlanType } from "@/app/api/_lib/featuredPlanPricing";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function normalizeCurrency(value: string) {
  const normalized = String(value ?? "").trim().toUpperCase();
  return normalized === "ARS" ? "ARS" : "USD";
}

function normalizePlanTypeInput(value: string) {
  return normalizePricePlanType(String(value ?? ""));
}

function normalizeCountryInput(value: string) {
  const raw = String(value ?? "").trim();
  const normalized = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  if (!raw) return null;
  if (["-", "seleccionar pais", "seleccionar país", "todos", "todos los paises", "todos los países", "all", "default"].includes(normalized)) {
    return null;
  }
  return raw;
}

function normalizeDurationDays(value: unknown) {
  const parsed = Number(value ?? 120);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 36500 ? parsed : null;
}

export async function GET() {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const items = await listFeaturedPlanPrices();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensureFeaturedPlanPricesTable();
    const body = await req.json();
    const country = normalizeCountryInput(body?.country ?? "");
    const planType = normalizePlanTypeInput(body?.planType ?? "featured_120d");
    const currency = normalizeCurrency(String(body?.currency ?? "USD"));
    const amount = Number(body?.amount ?? 0);
    const durationDays = normalizeDurationDays(body?.durationDays);
    const isDefault = body?.isDefault === true || !country;
    const isActive = body?.isActive !== false;

    if (durationDays === null) return NextResponse.json({ ok: false, error: "La duración debe ser un número entero entre 1 y 36500 días." }, { status: 400 });
    if (!Number.isFinite(amount) || Math.round(amount * 100) <= 0) {
      return NextResponse.json({ ok: false, error: "El precio debe ser mayor a 0." }, { status: 400 });
    }

    if (isDefault) {
      await prisma.$executeRawUnsafe(`UPDATE featured_plan_prices SET is_default = FALSE WHERE is_default = TRUE AND plan_type = $1`, planType);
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
      randomUUID(),
      country,
      planType,
      currency,
      amount,
      null,
      "api",
      null,
      null,
      null,
      durationDays,
      isDefault,
      isActive,
    );

    const items = await listFeaturedPlanPrices();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensureFeaturedPlanPricesTable();
    const body = await req.json();
    const id = String(body?.id ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "Falta id." }, { status: 400 });

    const country = normalizeCountryInput(body?.country ?? "");
    const planType = normalizePlanTypeInput(body?.planType ?? "featured_120d");
    const currency = normalizeCurrency(String(body?.currency ?? "USD"));
    const amount = Number(body?.amount ?? 0);
    const durationDays = normalizeDurationDays(body?.durationDays);
    const isDefault = body?.isDefault === true || !country;
    const isActive = body?.isActive !== false;

    if (durationDays === null) return NextResponse.json({ ok: false, error: "La duración debe ser un número entero entre 1 y 36500 días." }, { status: 400 });
    if (!Number.isFinite(amount) || Math.round(amount * 100) <= 0) {
      return NextResponse.json({ ok: false, error: "El precio debe ser mayor a 0." }, { status: 400 });
    }

    if (isDefault) {
      await prisma.$executeRawUnsafe(`UPDATE featured_plan_prices SET is_default = FALSE WHERE is_default = TRUE AND plan_type = $1`, planType);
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
      country,
      planType,
      currency,
      amount,
      null,
      "api",
      null,
      null,
      null,
      durationDays,
      isDefault,
      isActive,
      id,
    );

    const items = await listFeaturedPlanPrices();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensureFeaturedPlanPricesTable();
    const url = new URL(req.url);
    const id = String(url.searchParams.get("id") ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "Falta id." }, { status: 400 });
    await prisma.$executeRawUnsafe(`DELETE FROM featured_plan_prices WHERE id = $1`, id);
    const items = await listFeaturedPlanPrices();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
