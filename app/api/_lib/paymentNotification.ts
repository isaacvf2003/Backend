import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getDlocalGoPayment } from "@/app/api/_lib/dlocalgo";
import { getTravelServicePaymentByProviderPaymentId, getTravelServicePaymentByReference } from "@/app/api/_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "@/app/api/_lib/travelServicePaymentFlow";
import { rateLimitShared, rateLimitSharedGlobal } from "@/app/api/_lib/security";

function authenticatedNotification(req: Request) {
  const expected = process.env.DLOCALGO_WEBHOOK_TOKEN?.trim();
  if (!expected) return true; // Compatibility during rollout; a notification is never payment evidence.
  const supplied = new URL(req.url).searchParams.get("token") ?? "";
  const a = Buffer.from(expected), b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function handlePaymentNotification(req: Request) {
  try {
    if (!authenticatedNotification(req)) return NextResponse.json({ ok: false }, { status: 401 });
    const limited = await rateLimitShared(req, "dlocal_notification", 40, 60_000);
    if (limited) return limited;
    const global = await rateLimitSharedGlobal("dlocal_notification_global", 180, 60_000);
    if (global) return global;
    const reader = req.body?.getReader();
    if (!reader) return NextResponse.json({ ok: false }, { status: 400 });
    let bytes = 0;
    const decoder = new TextDecoder();
    let raw = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 32768) { await reader.cancel(); return NextResponse.json({ ok: false }, { status: 413 }); }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const payload = JSON.parse(raw);
    const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
    const reference = String(payload?.external_reference ?? payload?.order_id ?? payload?.reference_id ?? data.external_reference ?? data.order_id ?? "").trim();
    const providerId = String(payload?.payment_id ?? data.payment_id ?? data.id ?? payload?.id ?? "").trim();
    const valid = (value: string) => /^[A-Za-z0-9_-]{1,200}$/.test(value);
    if ((!reference && !providerId) || (reference && !valid(reference)) || (providerId && !valid(providerId))) return NextResponse.json({ ok: true, ignored: true });
    const byReference = reference ? await getTravelServicePaymentByReference(reference) : null;
    const byProvider = providerId ? await getTravelServicePaymentByProviderPaymentId(providerId) : null;
    if (byReference && byProvider && byReference.id !== byProvider.id) return NextResponse.json({ ok: true, ignored: true });
    const payment = byReference ?? byProvider;
    if (!payment || (reference && reference !== payment.externalReference) || (payment.providerPaymentId && providerId && payment.providerPaymentId !== providerId)) return NextResponse.json({ ok: true, ignored: true });
    if (payment.status === "paid" || payment.paidAt) return NextResponse.json({ ok: true });
    if (payment.planType === "featured_monthly" && process.env.TRAVELGRIN_MONTHLY_ENABLED !== "true") return NextResponse.json({ ok: true, ignored: true });
    const id = payment.providerPaymentId || providerId;
    if (!id) return NextResponse.json({ ok: true, ignored: true });
    const verified = await getDlocalGoPayment(id);
    const result = await applyResolvedTravelServicePayment(payment, verified, { source: "webhook" });
    return NextResponse.json({ ok: true, status: result.normalizedStatus });
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ ok: false }, { status: 400 });
    if (error instanceof Error && error.message === "PAYMENT_MISMATCH") return NextResponse.json({ ok: true, ignored: true });
    console.error("[payment notification] verification failed");
    return NextResponse.json({ ok: false, error: "No se pudo verificar la notificación." }, { status: 503 });
  }
}
