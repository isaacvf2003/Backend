import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";
import { ensurePromoCodesTable, listPromoCodes, normalizePromoCode } from "@/app/api/_lib/promoCodes";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function parsePromoExpiresAt(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00` : raw);
}

export async function GET() {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const items = await listPromoCodes();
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

    await ensurePromoCodesTable();
    const body = await req.json();
    const code = normalizePromoCode(String(body?.code ?? ""));
    const discountPercent = Number(body?.discountPercent ?? 0);
    const customDurationDaysRaw = String(body?.customDurationDays ?? "").trim();
    const customDurationDays = customDurationDaysRaw ? Number(customDurationDaysRaw) : null;
    const customPriceRaw = String(body?.customPrice ?? "").trim();
    const customPrice = customPriceRaw !== "" ? Number(customPriceRaw) : null;
    const expiresAt = parsePromoExpiresAt(body?.expiresAt);
    const maxUsesRaw = String(body?.maxUses ?? "").trim();
    const maxUses = maxUsesRaw ? Number(maxUsesRaw) : null;
    const scope = String(body?.scope ?? "all").trim().toLowerCase() === "partners" ? "partners" : "all";
    const isActive = body?.isActive !== false;

    if (!code) return NextResponse.json({ ok: false, error: "El código es obligatorio." }, { status: 400 });
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      return NextResponse.json({ ok: false, error: "El porcentaje debe ser entre 0 y 100." }, { status: 400 });
    }
    if (customDurationDays !== null && (!Number.isFinite(customDurationDays) || customDurationDays < 1)) {
      return NextResponse.json({ ok: false, error: "Los días de publicación deben ser mayor a 0." }, { status: 400 });
    }
    if (customPrice !== null && (!Number.isFinite(customPrice) || customPrice < 0)) {
      return NextResponse.json({ ok: false, error: "El precio personalizado no puede ser negativo." }, { status: 400 });
    }
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      return NextResponse.json({ ok: false, error: "La fecha de caducación es inválida." }, { status: 400 });
    }
    if (maxUses !== null && (!Number.isFinite(maxUses) || maxUses < 1)) {
      return NextResponse.json({ ok: false, error: "El límite de usos debe ser mayor a 0." }, { status: 400 });
    }

    await prisma.$executeRawUnsafe(
      `
        INSERT INTO promo_codes (id, code, discount_percent, custom_duration_days, custom_price, expires_at, max_uses, used_count, promo_scope, is_active, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9, NOW(), NOW())
      `,
      randomUUID(),
      code,
      Math.round(discountPercent),
      customDurationDays === null ? null : Math.round(customDurationDays),
      customPrice === null ? null : Number(customPrice.toFixed(2)),
      expiresAt ?? null,
      maxUses === null ? null : Math.round(maxUses),
      scope,
      Boolean(isActive),
    );

    const items = await listPromoCodes();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    if (message.toLowerCase().includes("duplicate")) {
      return NextResponse.json({ ok: false, error: "Ese código ya existe." }, { status: 409 });
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensurePromoCodesTable();
    const body = await req.json();
    const id = String(body?.id ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "Falta id." }, { status: 400 });

    const code = normalizePromoCode(String(body?.code ?? ""));
    const discountPercent = Number(body?.discountPercent ?? 0);
    const customDurationDaysRaw = String(body?.customDurationDays ?? "").trim();
    const customDurationDays = customDurationDaysRaw ? Number(customDurationDaysRaw) : null;
    const customPriceRaw = String(body?.customPrice ?? "").trim();
    const customPrice = customPriceRaw !== "" ? Number(customPriceRaw) : null;
    const expiresAt = parsePromoExpiresAt(body?.expiresAt);
    const maxUsesRaw = String(body?.maxUses ?? "").trim();
    const maxUses = maxUsesRaw ? Number(maxUsesRaw) : null;
    const scope = String(body?.scope ?? "all").trim().toLowerCase() === "partners" ? "partners" : "all";
    const isActive = body?.isActive !== false;

    if (!code) return NextResponse.json({ ok: false, error: "El código es obligatorio." }, { status: 400 });
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      return NextResponse.json({ ok: false, error: "El porcentaje debe ser entre 0 y 100." }, { status: 400 });
    }
    if (customDurationDays !== null && (!Number.isFinite(customDurationDays) || customDurationDays < 1)) {
      return NextResponse.json({ ok: false, error: "Los días de publicación deben ser mayor a 0." }, { status: 400 });
    }
    if (customPrice !== null && (!Number.isFinite(customPrice) || customPrice < 0)) {
      return NextResponse.json({ ok: false, error: "El precio personalizado no puede ser negativo." }, { status: 400 });
    }
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      return NextResponse.json({ ok: false, error: "La fecha de caducación es inválida." }, { status: 400 });
    }
    if (maxUses !== null && (!Number.isFinite(maxUses) || maxUses < 1)) {
      return NextResponse.json({ ok: false, error: "El límite de usos debe ser mayor a 0." }, { status: 400 });
    }

    await prisma.$executeRawUnsafe(
      `
        UPDATE promo_codes
        SET code = $1,
            discount_percent = $2,
            custom_duration_days = $3,
            custom_price = $4,
            expires_at = $5,
            max_uses = $6,
            promo_scope = $7,
            is_active = $8,
            updated_at = NOW()
        WHERE id = $9
      `,
      code,
      Math.round(discountPercent),
      customDurationDays === null ? null : Math.round(customDurationDays),
      customPrice === null ? null : Number(customPrice.toFixed(2)),
      expiresAt ?? null,
      maxUses === null ? null : Math.round(maxUses),
      scope,
      Boolean(isActive),
      id,
    );

    const items = await listPromoCodes();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    if (message.toLowerCase().includes("duplicate")) {
      return NextResponse.json({ ok: false, error: "Ese código ya existe." }, { status: 409 });
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    await ensurePromoCodesTable();
    const url = new URL(req.url);
    const id = String(url.searchParams.get("id") ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "Falta id." }, { status: 400 });
    await prisma.$executeRawUnsafe(`DELETE FROM promo_codes WHERE id = $1`, id);
    const items = await listPromoCodes();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
