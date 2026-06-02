import { NextResponse } from "next/server";
import { resolveFeaturedPlanPriceByCountry } from "@/app/api/_lib/featuredPlanPricing";
import { createDlocalGoFeaturedCheckout } from "@/app/api/_lib/dlocalgo";
import { createPendingTravelServicePayment, updateTravelServicePaymentByReference } from "../../../_lib/travelServiceBilling";
import { prisma } from "@/app/lib/prisma";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const country = String(body?.country ?? "").trim();
    const serviceId = String(body?.serviceId ?? "").trim();
    const promoCode = String(body?.promoCode ?? "").trim();
    const amount = Number(body?.amount ?? 0);
    const requestedCurrency = String(body?.currency ?? "").trim().toUpperCase();
    const email = String(body?.email ?? "").trim();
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
    const finalCurrency = requestedCurrency || String(priceRule.currency ?? "USD");
    const finalAmount = Number.isFinite(amount) && amount > 0 ? amount : Number(priceRule.amount ?? 0);

    const pending = await createPendingTravelServicePayment({
      serviceId,
      payerEmail: email,
      amount: finalAmount,
      currency: finalCurrency,
      promoCode,
      paymentType,
      planType,
    });

    const safeServiceId = encodeURIComponent(serviceId || "");
    const successUrl = frontendBase
      ? `${frontendBase}/featured-payment-return?status=success&serviceId=${safeServiceId}`
      : undefined;
    const cancelUrl = frontendBase
      ? `${frontendBase}/featured-payment-return?status=cancel&serviceId=${safeServiceId}`
      : undefined;

    const checkout = await createDlocalGoFeaturedCheckout({
      serviceId,
      externalReference: pending.externalReference,
      country,
      currency: finalCurrency,
      amount: finalAmount,
      promoCode,
      email,
      title: paymentType === "monthly" ? "Travelgrin Plan mensual" : "Travelgrin Publicacion Destacada",
      description: paymentType === "monthly" ? "Pago mensual de publicacion destacada" : "Pago unico de publicacion destacada por 120 dias",
      successUrl,
      cancelUrl,
      planType,
      providerCheckoutUrl: priceRule.providerCheckoutUrl ?? null,
      providerResourceId: priceRule.providerResourceId ?? null,
      providerRaw: priceRule.providerRaw ?? null,
    });

    await updateTravelServicePaymentByReference(pending.externalReference, {
      checkoutUrl: checkout.redirectUrl,
      status: "pending",
      raw: { providerMode: checkout.providerMode, externalId: checkout.externalId ?? null, providerRaw: checkout.raw ?? null },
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
      }),
    );

    return NextResponse.json({
      ok: true,
      redirectUrl: checkout.redirectUrl,
      providerMode: checkout.providerMode,
      externalId: checkout.externalId ?? null,
      externalReference: pending.externalReference,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
