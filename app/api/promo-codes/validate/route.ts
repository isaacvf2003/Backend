import { NextResponse } from "next/server";
import { checkPromoCodeValidity, normalizePromoCode } from "@/app/api/_lib/promoCodes";
import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";
import { resolveFeaturedPlanPriceByCountry, normalizeFeaturedPricingOption } from "@/app/api/_lib/featuredPlanPricing";
import { isVerifiedPartner, verifiedPortalEmail } from "@/app/api/_lib/checkoutAccess";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  try {
    const limited = await rateLimitShared(req, "promo_validate", 8, 60_000);
    if (limited) return limited;
    const global = await rateLimitSharedGlobal("promo_validate_global", 100, 60_000);
    if (global) return global;
    const large = rejectLargeRequest(req, 4000);
    if (large) return large;
    const body = await req.json().catch(() => ({}));
    const code = normalizePromoCode(String(body?.code ?? ""));
    const email = await verifiedPortalEmail();
    const isPartner = email ? await isVerifiedPartner(email) : false;
    const rule = await resolveFeaturedPlanPriceByCountry(String(body?.country ?? "").trim(), normalizeFeaturedPricingOption(body?.pricingOption));
    if (rule.id === "fallback" || !Number.isFinite(rule.amount) || rule.amount <= 0) return NextResponse.json({ ok: false, error: "No hay precio activo para el destacado." }, { status: 409 });
    const planAmount = rule.amount;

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
    let originalAmount: number | null = null;
    let discountedAmount: number | null = null;

    const effectiveBaseAmount = planAmount;

    if (customPrice !== null) {
      originalAmount = customPrice;
      if (discountPercent === 100 || customPrice === 0) {
        discountedAmount = 0;
      } else if (discountPercent > 0) {
        discountedAmount = Number((customPrice * (1 - discountPercent / 100)).toFixed(2));
      } else {
        discountedAmount = customPrice;
      }
    } else {
      originalAmount = effectiveBaseAmount;
      if (discountPercent === 100) {
        discountedAmount = 0;
      } else if (discountPercent > 0) {
        discountedAmount = Number((effectiveBaseAmount * (1 - discountPercent / 100)).toFixed(2));
      } else {
        discountedAmount = effectiveBaseAmount;
      }
    }

    return NextResponse.json({
      ok: true,
      promo: {
        code: promo.code,
        discountPercent,
        customPrice,
        durationDays,
        expiresAt: promo.expiresAt,
        scope: promo.scope,
      },
      pricing: {
        originalAmount,
        discountedAmount,
        currency: rule.currency,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: "No se pudo validar el cupón." },
      { status: 500 },
    );
  }
}
