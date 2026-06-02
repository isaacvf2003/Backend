import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";
import { ensureFeaturedPlanPricesTable, listFeaturedPlanPrices, normalizePricePlanType } from "@/app/api/_lib/featuredPlanPricing";
import { createDlocalGoPlanResource } from "@/app/api/_lib/dlocalgo";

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

export async function GET() {
  try {
    const items = await listFeaturedPlanPrices();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    await ensureFeaturedPlanPricesTable();
    const body = await req.json();
    const country = normalizeCountryInput(body?.country ?? "");
    const planType = normalizePlanTypeInput(body?.planType ?? "featured_120d");
    const currency = normalizeCurrency(String(body?.currency ?? "USD"));
    const amount = Number(body?.amount ?? 0);
    const checkoutUrlRaw = String(body?.checkoutUrl ?? "").trim();
    const checkoutUrl = checkoutUrlRaw || null;
    const isDefault = body?.isDefault === true || !country;
    const isActive = body?.isActive !== false;

    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ ok: false, error: "El precio debe ser mayor a 0." }, { status: 400 });
    }

    const providerResource = await createDlocalGoPlanResource({
      planType,
      checkoutUrl,
      country,
      currency,
      amount,
    });

    if (isDefault) {
      await prisma.$executeRawUnsafe(`UPDATE featured_plan_prices SET is_default = FALSE WHERE is_default = TRUE AND plan_type = $1`, planType);
    }

    await prisma.$executeRawUnsafe(
      `
        INSERT INTO featured_plan_prices (
          id, country, plan_type, currency, amount, checkout_url,
          provider_mode, provider_resource_id, provider_checkout_url, provider_raw,
          is_default, is_active, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, NOW(), NOW())
      `,
      randomUUID(),
      country,
      planType,
      currency,
      amount,
      checkoutUrl,
      providerResource.providerMode,
      providerResource.providerResourceId,
      providerResource.providerCheckoutUrl,
      providerResource.raw ? JSON.stringify(providerResource.raw) : null,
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
    await ensureFeaturedPlanPricesTable();
    const body = await req.json();
    const id = String(body?.id ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "Falta id." }, { status: 400 });

    const country = normalizeCountryInput(body?.country ?? "");
    const planType = normalizePlanTypeInput(body?.planType ?? "featured_120d");
    const currency = normalizeCurrency(String(body?.currency ?? "USD"));
    const amount = Number(body?.amount ?? 0);
    const checkoutUrlRaw = String(body?.checkoutUrl ?? "").trim();
    const checkoutUrl = checkoutUrlRaw || null;
    const isDefault = body?.isDefault === true || !country;
    const isActive = body?.isActive !== false;

    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ ok: false, error: "El precio debe ser mayor a 0." }, { status: 400 });
    }

    const providerResource = await createDlocalGoPlanResource({
      planType,
      checkoutUrl,
      country,
      currency,
      amount,
    });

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
            is_default = $10,
            is_active = $11,
            updated_at = NOW()
        WHERE id = $12
      `,
      country,
      planType,
      currency,
      amount,
      checkoutUrl,
      providerResource.providerMode,
      providerResource.providerResourceId,
      providerResource.providerCheckoutUrl,
      providerResource.raw ? JSON.stringify(providerResource.raw) : null,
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
