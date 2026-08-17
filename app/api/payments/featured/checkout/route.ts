import { NextResponse } from "next/server";
import { resolveFeaturedPlanPriceByCountry } from "@/app/api/_lib/featuredPlanPricing";
import {
  buildDlocalGoSubscriptionCheckoutUrl,
  createDlocalGoFeaturedCheckout,
  resolveDlocalGoCountry,
} from "@/app/api/_lib/dlocalgo";
import { getActiveDlocalSubscriptionPlanByPriceRuleId } from "@/app/api/_lib/dlocalSubscriptionPlans";
import { createPendingTravelServicePayment, updateTravelServicePaymentByReference } from "../../../_lib/travelServiceBilling";
import { prisma } from "@/app/lib/prisma";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function parseJsonObject(value: unknown) {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    route: "backend-payments-featured-checkout",
    version: "2026-06-03-api-pure",
    mode: "dlocalgo-api-only",
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const country = String(body?.country ?? "").trim();
    const serviceId = String(body?.serviceId ?? "").trim();
    const promoCode = String(body?.promoCode ?? "").trim();
    const amount = Number(body?.amount ?? 0);
    const requestedCurrency = String(body?.currency ?? "").trim().toUpperCase();
    const email = String(body?.email ?? "").trim();
    const locale = String(body?.locale ?? "es").trim().toLowerCase();
    const requestedPaymentType = String(body?.paymentType ?? "one_time").trim().toLowerCase();
    const paymentType = requestedPaymentType === "monthly" ? "monthly" : "one_time";
    const requestedPlanType = String(body?.planType ?? "").trim().toLowerCase();
    const planType = requestedPlanType === "featured_monthly" || paymentType === "monthly"
      ? "featured_monthly"
      : "featured_120d";
    const frontendBase = String(
      process.env.FRONTEND_URL ??
      process.env.NEXT_PUBLIC_SITE_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      req.headers.get("origin") ??
      "",
    ).trim().replace(/\/$/, "");

    const priceRule = await resolveFeaturedPlanPriceByCountry(country, planType);
    let promoCustomDurationDays: number | null = null;
    let promoCustomPrice: number | null = null;
    let discountPercent = 0;
    if (promoCode) {
      const { findPromoCodeByCode, promoCodeStatus } = await import("@/app/api/_lib/promoCodes");
      const promo = await findPromoCodeByCode(promoCode);
      if (promo) {
        const status = promoCodeStatus(promo);
        if (status.valid) {
          discountPercent = promo.discountPercent;
          promoCustomDurationDays = promo.customDurationDays;
          promoCustomPrice = promo.customPrice;
        }
      }
    }

    const durationDays = planType === "featured_monthly"
      ? 30
      : promoCustomDurationDays !== null && promoCustomDurationDays > 0
        ? promoCustomDurationDays
        : Math.max(1, Math.round(Number(priceRule.durationDays ?? 120)));

    const finalCurrency = requestedCurrency || String(priceRule.currency ?? "USD");
    const baseAmount = Number(priceRule.amount ?? 0);
    const finalAmount = promoCustomPrice !== null
      ? promoCustomPrice
      : Math.max(0, Number((baseAmount * (1 - discountPercent / 100)).toFixed(2)));

    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return NextResponse.json({ ok: false, error: "No hay precio activo configurado para este plan y país de destino." }, { status: 400 });
    }
    const serviceRows = await prisma.$queryRawUnsafe<Array<{ whatSearching: string | null }>>(
      `SELECT "whatSearching" FROM travel_services WHERE id = $1 LIMIT 1`,
      serviceId,
    );
    const serviceExtra = parseJsonObject(serviceRows[0]?.whatSearching);

    const pending = await createPendingTravelServicePayment({
      serviceId,
      payerEmail: email,
      amount: finalAmount,
      currency: finalCurrency,
      promoCode,
      paymentType,
      planType,
      requestKind: String(serviceExtra.requestKind ?? "").trim() || undefined,
      previousPlan: String(serviceExtra.previousPlan ?? "").trim() || undefined,
      requestedPlan: String(serviceExtra.requestedPlan ?? "").trim() || undefined,
      sourceServiceId: String(serviceExtra.sourceServiceId ?? "").trim() || undefined,
    });

    const safeServiceId = encodeURIComponent(serviceId || "");
    const safeLocale = encodeURIComponent(locale || "es");
    const successUrl = frontendBase
      ? `${frontendBase}/featured-payment-return?status=success&serviceId=${safeServiceId}&locale=${safeLocale}`
      : undefined;
    const cancelUrl = frontendBase
      ? `${frontendBase}/featured-payment-return?status=cancel&serviceId=${safeServiceId}&locale=${safeLocale}`
      : undefined;
    const checkoutTitle = paymentType === "monthly"
      ? locale === "en" ? "Travelgrin Monthly Plan" : locale === "pt" ? "Travelgrin Plano mensal" : locale === "it" ? "Travelgrin Piano mensile" : "Travelgrin Plan mensual"
      : locale === "en" ? "Travelgrin Featured Publication" : locale === "pt" ? "Travelgrin Publicacao destacada" : locale === "it" ? "Travelgrin Pubblicazione in evidenza" : "Travelgrin Publicacion destacada";
    const checkoutDescription = paymentType === "monthly"
      ? locale === "en" ? "Recurring monthly featured publication payment" : locale === "pt" ? "Pagamento mensal recorrente de publicacao destacada" : locale === "it" ? "Pagamento mensile ricorrente per pubblicazione in evidenza" : "Pago mensual recurrente de publicacion destacada"
      : locale === "en" ? `One-time featured publication payment for ${durationDays} days` : locale === "pt" ? `Pagamento unico de publicacao destacada por ${durationDays} dias` : locale === "it" ? `Pagamento unico per pubblicazione in evidenza per ${durationDays} giorni` : `Pago unico de publicacion destacada por ${durationDays} dias`;
    if (planType === "featured_monthly") {
      const subscriptionPlan = priceRule.id && priceRule.id !== "fallback"
        ? await getActiveDlocalSubscriptionPlanByPriceRuleId(priceRule.id)
        : null;
      if (!subscriptionPlan) {
        return NextResponse.json(
          { ok: false, errorCode: "subscription_plan_missing", error: "No hay un plan mensual activo configurado para este país de destino." },
          { status: 400 },
        );
      }

      const subscribeUrl = subscriptionPlan.providerMode === "api"
        ? buildDlocalGoSubscriptionCheckoutUrl({
            subscribeUrl: subscriptionPlan.subscribeUrl,
            planToken: subscriptionPlan.planToken,
            email,
            externalId: pending.externalReference,
          })
        : String(subscriptionPlan.manualSubscribeUrl ?? subscriptionPlan.subscribeUrl ?? "").trim();
      if (!subscriptionPlan.active || !subscribeUrl) {
        return NextResponse.json(
          { ok: false, errorCode: "subscription_plan_inactive", error: "El plan mensual existe pero no tiene subscribe_url activo." },
          { status: 400 },
        );
      }

      await updateTravelServicePaymentByReference(pending.externalReference, {
        checkoutUrl: subscribeUrl,
        status: "pending",
        raw: {
          providerMode: subscriptionPlan.providerMode,
          subscriptionPlanId: subscriptionPlan.id,
          dlocalPlanId: subscriptionPlan.dlocalPlanId,
          planToken: subscriptionPlan.planToken,
          subscribeUrl,
          providerRaw: subscriptionPlan.providerRaw ?? null,
        },
      });

      await prisma.$executeRawUnsafe(
        `
          UPDATE travel_services
          SET "whatSearching" = COALESCE("whatSearching",'{}')::jsonb || $2::jsonb,
              "updatedAt" = NOW()
          WHERE id = $1
        `,
        serviceId,
        JSON.stringify({
          paymentStatus: "pending",
          paymentType,
          planType,
          featuredExternalReference: pending.externalReference,
          featuredCheckoutUrl: subscribeUrl,
          featuredMonthlyPlanId: subscriptionPlan.id,
          featuredMonthlyDlocalPlanId: subscriptionPlan.dlocalPlanId,
          planCurrency: finalCurrency,
          planAmount: finalAmount,
          planDurationDays: durationDays,
        }),
      );

      return NextResponse.json({
        ok: true,
        redirectUrl: subscribeUrl,
        providerMode: subscriptionPlan.providerMode,
        externalId: subscriptionPlan.dlocalPlanId ?? subscriptionPlan.id,
        externalReference: pending.externalReference,
      });
    }

    const resolvedCheckoutCountry = resolveDlocalGoCountry(country);
    if (!resolvedCheckoutCountry?.countryCode) {
      return NextResponse.json(
        {
          ok: false,
          errorCode: "dlocalgo_country_unsupported",
          error: "El pais de destino seleccionado no es compatible con dLocal Go para pagos con tarjeta.",
        },
        { status: 400 },
      );
    }

    const checkout = await createDlocalGoFeaturedCheckout({
      serviceId,
      externalReference: pending.externalReference,
      country,
      currency: finalCurrency,
      amount: finalAmount,
      promoCode,
      email,
      title: checkoutTitle,
      description: checkoutDescription,
      locale,
      successUrl,
      cancelUrl,
      planType,
    });

    await updateTravelServicePaymentByReference(pending.externalReference, {
      providerPaymentId: checkout.id,
      merchantCheckoutToken: checkout.merchant_checkout_token,
      checkoutUrl: checkout.redirectUrl,
      status: "pending",
      raw: {
        providerMode: checkout.providerMode,
        providerPaymentId: checkout.id,
        merchantCheckoutToken: checkout.merchant_checkout_token,
        providerRaw: checkout.raw ?? null,
      },
    });

    await prisma.$executeRawUnsafe(
      `
        UPDATE travel_services
        SET "whatSearching" = COALESCE("whatSearching",'{}')::jsonb || $2::jsonb,
            "updatedAt" = NOW()
        WHERE id = $1
      `,
      serviceId,
      JSON.stringify({
        paymentStatus: "pending",
        paymentType,
        planType,
        featuredExternalReference: pending.externalReference,
        featuredCheckoutUrl: checkout.redirectUrl,
        providerPaymentId: checkout.id,
        merchantCheckoutToken: checkout.merchant_checkout_token,
        planCurrency: finalCurrency,
        planAmount: finalAmount,
        planDurationDays: durationDays,
      }),
    );

    return NextResponse.json({
      ok: true,
      redirectUrl: checkout.redirectUrl,
      providerMode: checkout.providerMode,
      externalId: checkout.id ?? null,
      externalReference: pending.externalReference,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
