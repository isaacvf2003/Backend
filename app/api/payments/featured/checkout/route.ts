import { NextResponse } from "next/server";
import { resolveFeaturedPlanPriceByCountry } from "@/app/api/_lib/featuredPlanPricing";
import { createDlocalGoFeaturedCheckout } from "@/app/api/_lib/dlocalgo";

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
    const frontendBase = String(
      process.env.FRONTEND_URL ??
      process.env.NEXT_PUBLIC_SITE_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      req.headers.get("origin") ??
      "",
    ).trim().replace(/\/$/, "");

    const priceRule = await resolveFeaturedPlanPriceByCountry(country);
    const finalCurrency = requestedCurrency || String(priceRule.currency ?? "USD");
    const finalAmount = Number.isFinite(amount) && amount > 0 ? amount : Number(priceRule.amount ?? 0);
    const safeServiceId = encodeURIComponent(serviceId || "");
    const successUrl = frontendBase
      ? `${frontendBase}/featured-payment-return?status=success&serviceId=${safeServiceId}`
      : undefined;
    const cancelUrl = frontendBase
      ? `${frontendBase}/featured-payment-return?status=cancel&serviceId=${safeServiceId}`
      : undefined;

    const checkout = await createDlocalGoFeaturedCheckout({
      checkoutUrl: priceRule.checkoutUrl,
      serviceId,
      country,
      currency: finalCurrency,
      amount: finalAmount,
      promoCode,
      email,
      title: "Travelgrin Plan Destacado",
      description: "Suscripcion mensual destacada",
      successUrl,
      cancelUrl,
    });

    return NextResponse.json({
      ok: true,
      redirectUrl: checkout.redirectUrl,
      providerMode: checkout.providerMode,
      externalId: checkout.externalId ?? null,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
