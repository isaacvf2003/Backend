import { ensureMailDelivery, queueReceipt, deliverReceipt } from "@/app/api/_lib/mailDelivery";
import { NextResponse } from "next/server";
import { resolveFeaturedPlanPriceByCountry, normalizeFeaturedPricingOption, matchesFeaturedQuote } from "@/app/api/_lib/featuredPlanPricing";
import { createDlocalGoFeaturedCheckout, DlocalGoApiError } from "@/app/api/_lib/dlocalgo";
import { createPendingTravelServicePayment, createCompletedTravelServicePayment, updateTravelServicePaymentByReference, ensureTravelServicePaymentsTable } from "../../../_lib/travelServiceBilling";
import { checkPromoCodeValidity, bindPromoReservation, ensurePromoRedemptionsTable, normalizePromoCode, releasePromoReservation, reservePromoRedemption, type PromoCodeRecord } from "@/app/api/_lib/promoCodes";
import { isVerifiedPartner, mayAccessCheckout, verifiedPortalEmail } from "@/app/api/_lib/checkoutAccess";
import { prisma } from "@/app/lib/prisma";
import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;
function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
function normalizeOriginUrl(raw: unknown): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/[\r\n\t]/g, "")
    .trim()
    .replace(/\/$/, "");
  if (!cleaned) return "";
  const withProto = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : /^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(cleaned)
      ? `https://${cleaned}`
      : "";
  if (!withProto) return "";
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))) {
      return "";
    }
    return parsed.origin.replace(/\/$/, "");
  } catch {
    return "";
  }
}

function resolveTrustedFrontendBase(req: Request) {
  const configured = [
    process.env.FRONTEND_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    ...String(process.env.API_CORS_ORIGINS ?? "").split(","),
  ]
    .map((value) => normalizeOriginUrl(value))
    .filter(Boolean);
  const requestOrigin = normalizeOriginUrl(req.headers.get("origin"));
  if (requestOrigin && configured.includes(requestOrigin)) return requestOrigin;
  return configured[0] || "https://www.travelgrin.com";
}

const denied = () => NextResponse.json({ ok: false, error: "Solicitud no autorizada." }, { status: 403 });
export async function POST(req: Request) {
  let pendingCheckout: { serviceId: string; externalReference: string; hasPromo: boolean } | null = null;
  try {
    const limited = await rateLimitShared(req, "featured_checkout", 8, 60_000);
    if (limited) return limited;
    const globalLimited = await rateLimitSharedGlobal("featured_checkout_global", 80, 60_000);
    if (globalLimited) return globalLimited;
    const large = rejectLargeRequest(req, 8000);
    if (large) return large;
    const body = await req.json().catch(() => ({}));
    if (body.paymentType === "monthly" || body.planType === "featured_monthly") return NextResponse.json({ ok: false, error: "El plan mensual no está disponible." }, { status: 400 });
    const serviceId = String(body.serviceId ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(serviceId)) return denied();
    const service = await prisma.travelService.findUnique({ where: { id: serviceId }, select: { email: true, country: true, destinationCountry: true, whatSearching: true, status: true, whatStop: true, updatedAt: true } });
    if (!service || !await mayAccessCheckout(req, serviceId, service.email)) return denied();
    const extra = parseJsonObject(service.whatSearching);
    if (String(extra.publicationPlan ?? "") !== "featured") return NextResponse.json({ ok: false, error: "Esta solicitud no corresponde a un destacado." }, { status: 409 });
    const sourceServiceId = String(extra.sourceServiceId ?? "").trim();
    const sourcePublicationId = String(extra.sourcePublicationId ?? "").trim();
    if (sourceServiceId || sourcePublicationId) {
      const owner = await verifiedPortalEmail();
      if (!owner || owner !== service.email.trim().toLowerCase()) return denied();
      if (sourceServiceId) {
        const source = await prisma.travelService.findUnique({ where: { id: sourceServiceId }, select: { email: true } });
        if (!source || source.email.trim().toLowerCase() !== owner) return denied();
      }
      if (sourcePublicationId) {
        const source = await prisma.publication.findUnique({ where: { id: sourcePublicationId }, select: { fields: true } });
        if (String(parseJsonObject(source?.fields).providerEmail ?? "").trim().toLowerCase() !== owner) return denied();
      }
    }
    const email = service.email.trim().toLowerCase();
    const country = String(service.country || service.destinationCountry || "").trim();
    const locale = ["es", "en", "pt", "it"].includes(body.locale) ? body.locale : "es";
    const frontendBase = resolveTrustedFrontendBase(req);
    const successUrl = `${frontendBase}/featured-payment-return?status=success&serviceId=${encodeURIComponent(serviceId)}&locale=${locale}`;
    const cancelUrl = `${frontendBase}/featured-payment-return?status=cancel&serviceId=${encodeURIComponent(serviceId)}&locale=${locale}`;
    await ensureTravelServicePaymentsTable();
    // Reuse an already-created checkout; never create another charge for the same request.
    const existing = await prisma.$queryRaw<Array<{ status: string; checkout_url: string | null; external_reference: string | null }>>`
      SELECT status, checkout_url, external_reference FROM travel_service_payments
      WHERE service_id = ${serviceId} AND (status IN ('paid','pending','processing') OR (status IN ('failed','cancelled') AND LOWER(COALESCE(return_status,'')) NOT IN ('cancelled','canceled','rejected','expired')))
      ORDER BY CASE WHEN status = 'paid' THEN 0 ELSE 1 END, created_at DESC LIMIT 1
    `;
    if (existing[0]?.status === "paid") return NextResponse.json({ ok: true, redirectUrl: successUrl, providerMode: "already_paid", externalReference: existing[0].external_reference });
    if (existing[0]?.checkout_url) return NextResponse.json({ ok: true, redirectUrl: existing[0].checkout_url, providerMode: "existing", externalReference: existing[0].external_reference });
    if (existing.length) return NextResponse.json({ ok: false, error: "El pago ya está en preparación o necesita revisión. No se ha generado un nuevo cobro." }, { status: 409 });
    if (!["pendiente_pago", "pago_cancelado", "pago_fallido"].includes(String(service.whatStop || service.status || "").trim().toLowerCase())) return NextResponse.json({ ok: false, error: "La solicitud no está pendiente de pago." }, { status: 409 });

    const rule = await resolveFeaturedPlanPriceByCountry(country, normalizeFeaturedPricingOption(extra.pricingOption));
    if (rule.id === "fallback" || !Number.isFinite(rule.amount) || rule.amount <= 0) return NextResponse.json({ ok: false, error: "El destacado no tiene un precio activo." }, { status: 409 });
    const promoCode = normalizePromoCode(String(body.promoCode ?? extra.promoCode ?? ""));
    let promo: PromoCodeRecord | null = null;
    let partner = false;
    if (promoCode) {
      partner = await isVerifiedPartner(email);
      const result = await checkPromoCodeValidity(promoCode, { email, isPartner: partner, excludeServiceId: serviceId });
      if (!result.valid || !result.promo) return NextResponse.json({ ok: false, error: result.error || "Cupón inválido.", errorCode: result.errorCode }, { status: 400 });
      promo = result.promo;
      await ensurePromoRedemptionsTable();
    }
    const baseAmount = promo?.customPrice ?? rule.amount;
    const discount = promo?.discountPercent ?? 0;
    const finalAmount = Number((baseAmount * (1 - discount / 100)).toFixed(2));
    const durationDays = promo?.durationDays ?? rule.durationDays;
    const currency = rule.currency;
    if (!Number.isFinite(finalAmount) || finalAmount < 0 || !Number.isSafeInteger(durationDays) || durationDays <= 0 || durationDays > 36500 || (!promo && finalAmount === 0)) return NextResponse.json({ ok: false, error: "Configuración del destacado inválida." }, { status: 409 });
    if (extra.featuredQuote && !matchesFeaturedQuote(extra.featuredQuote, finalAmount, currency, durationDays)) {
      return NextResponse.json({ ok: false, errorCode: "featured_quote_changed", error: "El precio o la duración cambiaron. Volvé a elegir una opción y revisá el importe actualizado." }, { status: 409 });
    }
    const paymentInput = { serviceId, payerEmail: email, amount: finalAmount, currency, promoCode, paymentType: "one_time" as const, planType: "featured_120d" as const, requestKind: String(extra.requestKind ?? ""), previousPlan: String(extra.previousPlan ?? ""), requestedPlan: "featured_120d", sourceServiceId };
    await ensureMailDelivery();
    const pending = await prisma.$transaction(async tx => {
      // Serialize concurrent checkout attempts for this service.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM travel_services WHERE id = ${serviceId} AND "updatedAt" = ${service.updatedAt} FOR UPDATE`;
      if (!locked.length) throw new Error("CHECKOUT_CONFLICT");
      const active = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM travel_service_payments WHERE service_id = ${serviceId} AND (status IN ('paid','pending','processing') OR (status IN ('failed','cancelled') AND LOWER(COALESCE(return_status,'')) NOT IN ('cancelled','canceled','rejected','expired'))) LIMIT 1`;
      if (active.length) throw new Error("CHECKOUT_CONFLICT");
      if (promo) await reservePromoRedemption(tx, promo, serviceId, email, partner);
      const created = finalAmount === 0
        ? await createCompletedTravelServicePayment({ ...paymentInput, provider: "promo_code", raw: { freePromo: true, durationDays } }, tx)
        : await createPendingTravelServicePayment(paymentInput, tx);
      if (promo) await bindPromoReservation(tx, promo.id, serviceId, created.externalReference);
      const next = { ...extra, promoCode, promoMeta: promo ? { code: promo.code, promoId: promo.id, discountPercent: discount, customPrice: promo.customPrice, durationDays, finalAmount } : null, promoCodeCounted: Boolean(promo), paymentStatus: finalAmount === 0 ? "paid" : "pending", paymentType: "one_time", planType: "featured_120d", planAmount: finalAmount, discountedPlanAmount: finalAmount, planCurrency: currency, planDurationDays: durationDays, ...(finalAmount === 0 ? { expirationAt: new Date(Date.now() + durationDays * 86400000).toISOString(), paymentReadyForAdminReview: true } : {}), featuredExternalReference: created.externalReference, isFreePromo: finalAmount === 0 };
      await tx.travelService.update({ where: { id: serviceId }, data: { whatSearching: JSON.stringify(next), ...(finalAmount === 0 ? { status: "pendiente", whatStop: "pendiente" } : {}) } });
      if (finalAmount === 0) await queueReceipt(tx, serviceId, {email,locale,recipientName:String(extra.name ?? ""),isFeaturedPayment:true,isFreePromo:true});
      return created;
    });
    if (finalAmount === 0) {
      await deliverReceipt(serviceId).catch(() => null);
      return NextResponse.json({ ok: true, redirectUrl: successUrl, providerMode: "free_promo", externalReference: pending.externalReference });
    }
    // Outside the transaction: external requests can take time and cannot be rolled back.
    // A timeout leaves an auditable pending operation; do not blindly create a second charge.
    // A deterministic 4xx rejection from dLocal Go guarantees no payment was created, so we mark it rejected and release any coupon reservation.
    pendingCheckout = { serviceId, externalReference: pending.externalReference, hasPromo: Boolean(promo) };
    const checkout = await createDlocalGoFeaturedCheckout({
      serviceId, externalReference: pending.externalReference, country, currency, amount: finalAmount, promoCode, email,
      title: "Travelgrin Featured Publication",
      description: `Travelgrin Featured Publication - ${durationDays} days`,
      locale, successUrl, cancelUrl, planType: "featured_120d",
    });
    pendingCheckout = null;
    await updateTravelServicePaymentByReference(pending.externalReference, {
      providerPaymentId: checkout.id, merchantCheckoutToken: checkout.merchant_checkout_token, checkoutUrl: checkout.redirectUrl,
      raw: { providerMode: checkout.providerMode, durationDays, providerRaw: checkout.raw ?? null },
    });
    return NextResponse.json({ ok: true, redirectUrl: checkout.redirectUrl, providerMode: checkout.providerMode, externalReference: pending.externalReference });
  } catch (error) {
    if (pendingCheckout && error instanceof DlocalGoApiError && error.isClientError) {
      const failed = pendingCheckout;
      const safeDetail = [
        `HTTP ${error.status}`,
        error.code ? `code ${error.code}` : "",
        error.param ? `param ${error.param}` : "",
        error.message ? error.message.slice(0, 180) : "",
      ].filter(Boolean).join(" · ");
      await prisma.$transaction(async tx => {
        await updateTravelServicePaymentByReference(failed.externalReference, {
          status: "failed",
          returnStatus: "rejected",
          raw: {
            providerHttpStatus: error.status,
            providerErrorCode: error.code,
            providerErrorParam: error.param,
            providerErrorMessage: error.message.slice(0, 220),
            providerRejectedBeforeCreate: true,
          },
        }, tx);
        if (failed.hasPromo) {
          await releasePromoReservation(tx, failed.serviceId, failed.externalReference);
        }
        const currentRows = await tx.$queryRaw<Array<{ whatSearching: string | null }>>`
          SELECT "whatSearching" FROM travel_services WHERE id = ${failed.serviceId} FOR UPDATE
        `;
        if (currentRows[0]) {
          const currentExtra = parseJsonObject(currentRows[0].whatSearching);
          const nextExtra = {
            ...currentExtra,
            paymentStatus: "failed",
            paymentReturnStatus: "rejected",
            ...(failed.hasPromo ? { promoCodeCounted: false, promoReservationReleasedAt: new Date().toISOString() } : {}),
          };
          await tx.travelService.update({
            where: { id: failed.serviceId },
            data: { whatSearching: JSON.stringify(nextExtra), whatStop: "pago_fallido" },
          });
        }
      }).catch(() => null);
      console.error("[featured checkout] provider rejected payment creation", {
        status: error.status,
        code: error.code,
        param: error.param,
        message: error.message.slice(0, 180),
      });
      return NextResponse.json(
        {
          ok: false,
          providerStatus: error.status,
          providerCode: error.code,
          error: `dLocal Go rechazó la operación (${safeDetail}).`,
        },
        { status: 502 },
      );
    }
    if (error instanceof Error && ["PROMO_NOT_AVAILABLE","CHECKOUT_CONFLICT"].includes(error.message)) return NextResponse.json({ ok: false, error: "El cupón o la solicitud cambió. Recarga antes de continuar." }, { status: 409 });
    console.error("[featured checkout] request failed", error instanceof DlocalGoApiError ? { status: error.status } : undefined);
    return NextResponse.json({ ok: false, error: "No se pudo iniciar el pago. Consulta el estado antes de reintentar." }, { status: 503 });
  }
}
