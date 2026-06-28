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
import { findPromoCodeByCode, normalizePromoCode, promoCodeStatus } from "@/app/api/_lib/promoCodes";
import { isValidEmail, rateLimit, rejectLargeRequest } from "@/app/api/_lib/security";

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
    const tooLarge = rejectLargeRequest(req, 32 * 1024);
    if (tooLarge) return tooLarge;
    const limited = rateLimit(req, "featured-checkout", 12, 10 * 60 * 1000);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const country = String(body?.country ?? "").trim();
    const serviceId = String(body?.serviceId ?? "").trim();
    const locale = String(body?.locale ?? "es").trim().toLowerCase();
    if (!serviceId) {
      return NextResponse.json({ ok: false, error: "serviceId required" }, { status: 400 });
    }
    const frontendBase = String(
      process.env.FRONTEND_URL ??
      process.env.NEXT_PUBLIC_SITE_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      req.headers.get("origin") ??
      "",
    ).trim().replace(/\/$/, "");

    const serviceRows = await prisma.$queryRawUnsafe<Array<{
      email: string | null;
      whatSearching: string | null;
      whatStop: string | null;
      isIntermediario: boolean | null;
    }>>(
      `SELECT email, "whatSearching", "whatStop", "isIntermediario" FROM travel_services WHERE id = $1 LIMIT 1`,
      serviceId,
    );
    const service = serviceRows[0];
    if (!service) {
      return NextResponse.json({ ok: false, error: "Solicitud no encontrada." }, { status: 404 });
    }
    const serviceExtra = parseJsonObject(service.whatSearching);
    const currentStatus = String(service.whatStop ?? "").trim().toLowerCase();
    if (!["pendiente_pago", "pending_payment", "payment_pending"].includes(currentStatus)) {
      return NextResponse.json({ ok: false, error: "La solicitud no esta pendiente de pago." }, { status: 409 });
    }

    const requestedPlan = String(serviceExtra.publicationPlan ?? serviceExtra.requestedPlan ?? "").trim().toLowerCase();
    if (!["featured", "monthly", "featured_monthly", "featured_120d"].includes(requestedPlan)) {
      return NextResponse.json({ ok: false, error: "La solicitud no requiere checkout de pago." }, { status: 409 });
    }
    const planType = requestedPlan === "monthly" || requestedPlan === "featured_monthly"
      ? "featured_monthly"
      : "featured_120d";
    const paymentType = planType === "featured_monthly" ? "monthly" : "one_time";
    const payerEmailCandidates = [
      serviceExtra.portalOwnerEmail,
      serviceExtra.submittedEmail,
      service.email,
      body?.email,
    ].map((value) => String(value ?? "").trim());
    const email = payerEmailCandidates.find(isValidEmail) ?? "";
    if (!email) {
      return NextResponse.json({ ok: false, error: "Email de pago invalido." }, { status: 400 });
    }

    const priceRule = await resolveFeaturedPlanPriceByCountry(country, planType);
    const finalCurrency = String(priceRule.currency ?? "USD").trim().toUpperCase() || "USD";
    let finalAmount = Number(priceRule.amount ?? 0);
    const promoCode = normalizePromoCode(String(serviceExtra.promoCode ?? body?.promoCode ?? ""));
    if (promoCode) {
      const promo = await findPromoCodeByCode(promoCode);
      const promoStatus = promo ? promoCodeStatus(promo, { isPartner: Boolean(service.isIntermediario) }) : { valid: false };
      if (!promo || !promoStatus.valid) {
        return NextResponse.json({ ok: false, errorCode: "promo_invalid", error: "Codigo promocional invalido o vencido." }, { status: 400 });
      }
      finalAmount = Number((finalAmount * (1 - Number(promo.discountPercent ?? 0) / 100)).toFixed(2));
    }
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return NextResponse.json({ ok: false, error: "No hay precio activo configurado para este plan y pais." }, { status: 400 });
    }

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
      : locale === "en" ? "One-time featured publication payment for 120 days" : locale === "pt" ? "Pagamento unico de publicacao destacada por 120 dias" : locale === "it" ? "Pagamento unico per pubblicazione in evidenza per 120 giorni" : "Pago unico de publicacion destacada por 120 dias";
    if (planType === "featured_monthly") {
      const subscriptionPlan = priceRule.id && priceRule.id !== "fallback"
        ? await getActiveDlocalSubscriptionPlanByPriceRuleId(priceRule.id)
        : null;
      if (!subscriptionPlan) {
        return NextResponse.json(
          { ok: false, errorCode: "subscription_plan_missing", error: "No hay un plan mensual activo configurado para este país." },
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
          error: "El pais de pasaporte seleccionado no es compatible con dLocal Go para pagos con tarjeta.",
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
