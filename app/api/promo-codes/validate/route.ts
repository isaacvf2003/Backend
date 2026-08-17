import { NextResponse } from "next/server";
import { findPromoCodeByCode, normalizePromoCode, promoCodeStatus } from "@/app/api/_lib/promoCodes";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const code = normalizePromoCode(String(body?.code ?? ""));
    const rawAmount = Number(body?.planAmount ?? 0);
    const planAmount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 0;
    const isPartner = body?.isIntermediario === true || body?.isPartner === true;

    if (!code) {
      return NextResponse.json({ ok: false, reason: "empty_code", errorCode: "promo_empty_code", error: "Ingresa un codigo promocional." }, { status: 400 });
    }

    const promo = await findPromoCodeByCode(code);
    if (!promo) {
      return NextResponse.json({ ok: false, reason: "invalid", errorCode: "promo_invalid", error: "Codigo promocional invalido." }, { status: 404 });
    }

    const status = promoCodeStatus(promo, { isPartner });
    if (!status.valid) {
      if (status.reason === "partner_only") {
        return NextResponse.json({ ok: false, reason: status.reason, errorCode: "promo_partner_only", error: "Este codigo promocional aplica solo a partners/intermediarios." }, { status: 400 });
      }
      if (status.reason === "expired") {
        return NextResponse.json({ ok: false, reason: status.reason, errorCode: "promo_expired", error: "El codigo promocional ya vencio." }, { status: 400 });
      }
      if (status.reason === "max_uses_reached") {
        return NextResponse.json({ ok: false, reason: status.reason, errorCode: "promo_max_uses_reached", error: "El codigo promocional ya alcanzo su limite de uso." }, { status: 400 });
      }
      return NextResponse.json({ ok: false, reason: status.reason ?? "inactive", errorCode: "promo_inactive", error: "El codigo promocional no esta activo." }, { status: 400 });
    }

    const discountPercent = Number(promo.discountPercent ?? 0);
    const customPrice = promo.customPrice !== null && promo.customPrice !== undefined ? Number(promo.customPrice) : null;
    const customDurationDays = promo.customDurationDays !== null && promo.customDurationDays !== undefined ? Number(promo.customDurationDays) : null;

    const discountedAmount = customPrice !== null
      ? customPrice
      : planAmount > 0
        ? Number((planAmount * (1 - discountPercent / 100)).toFixed(2))
        : null;

    return NextResponse.json({
      ok: true,
      promo: {
        id: promo.id,
        code: promo.code,
        discountPercent,
        customDurationDays,
        customPrice,
        expiresAt: promo.expiresAt,
        maxUses: promo.maxUses,
        usedCount: promo.usedCount,
        remainingUses: status.remainingUses,
        scope: promo.scope,
      },
      pricing: {
        originalAmount: planAmount > 0 ? planAmount : null,
        discountedAmount,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
