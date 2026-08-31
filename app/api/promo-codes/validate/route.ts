import { NextResponse } from "next/server";
import { checkPromoCodeValidity, normalizePromoCode } from "@/app/api/_lib/promoCodes";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const code = normalizePromoCode(String(body?.code ?? ""));
    const rawAmount = Number(body?.planAmount ?? 0);
    const planAmount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 0;
    const isPartner = body?.isIntermediario === true || body?.isPartner === true;
    const email = String(body?.email ?? body?.userEmail ?? body?.emailAddress ?? "").trim();

    if (!code) {
      return NextResponse.json({ ok: false, reason: "empty_code", errorCode: "promo_empty_code", error: "Ingresa un codigo promocional." }, { status: 400 });
    }

    const result = await checkPromoCodeValidity(code, { isPartner, email });
    if (!result.valid || !result.promo) {
      return NextResponse.json(
        {
          ok: false,
          reason: result.reason,
          errorCode: result.errorCode || "promo_invalid",
          error: result.error || "Codigo promocional invalido.",
        },
        { status: 400 },
      );
    }

    const promo = result.promo;

    const discountPercent = Number(promo.discountPercent ?? 0);
    const customPrice = promo.customPrice !== null && promo.customPrice >= 0 ? promo.customPrice : null;
    const durationDays = promo.durationDays !== null && promo.durationDays > 0 ? promo.durationDays : null;
    let discountedAmount: number | null = null;
    if (customPrice !== null) {
      discountedAmount = customPrice;
    } else if (planAmount > 0) {
      discountedAmount = Number((planAmount * (1 - discountPercent / 100)).toFixed(2));
    }

    return NextResponse.json({
      ok: true,
      promo: {
        id: promo.id,
        code: promo.code,
        discountPercent,
        customPrice,
        durationDays,
        expiresAt: promo.expiresAt,
        maxUses: promo.maxUses,
        usedCount: promo.usedCount,
        remainingUses: result.remainingUses,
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
