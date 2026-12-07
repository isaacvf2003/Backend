import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getDlocalGoPayment, getDlocalGoRefund } from "@/app/api/_lib/dlocalgo";
import { getTravelServicePaymentByProviderPaymentId, getTravelServicePaymentByReference } from "@/app/api/_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "@/app/api/_lib/travelServicePaymentFlow";
import { sendRefundSuccessEmail } from "@/app/api/_lib/adminMail";
import { prisma } from "@/app/lib/prisma";
import { rateLimitShared, rateLimitSharedGlobal } from "@/app/api/_lib/security";

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function reconcilePendingRefundNotification(serviceId: string, expectedPaymentId: string, refundId: string) {
  const verifiedRefund = await getDlocalGoRefund(refundId);
  if (!verifiedRefund.id || verifiedRefund.id !== refundId) return "ignored" as const;
  if (verifiedRefund.paymentId && expectedPaymentId && verifiedRefund.paymentId !== expectedPaymentId) {
    return "ignored" as const;
  }
  const normalized = String(verifiedRefund.status ?? "").trim().toLowerCase();
  const nextRefundStatus =
    ["success", "completed", "approved", "paid", "refunded"].includes(normalized)
      ? "refunded"
      : ["rejected", "failed", "cancelled", "canceled", "error"].includes(normalized)
        ? "refund_failed"
        : "refund_processing";
  if (nextRefundStatus === "refund_processing") return "processing" as const;

  const updated = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ email: string | null; whatSearching: string | null }>>`
      SELECT email, "whatSearching"
      FROM travel_services
      WHERE id = ${serviceId}
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row) return null;
    const extra = parseJsonObject(row.whatSearching);
    if (String(extra.refundProviderReference ?? "").trim() !== refundId) return null;
    if (String(extra.refundStatus ?? "").trim().toLowerCase() !== "refund_processing") return null;

    const settledAt = new Date().toISOString();
    const nextExtra = {
      ...extra,
      refundStatus: nextRefundStatus,
      refundProviderResponse: verifiedRefund.raw,
      refundAmount: verifiedRefund.amount ?? extra.refundAmount ?? null,
      refundCurrency: verifiedRefund.currency ?? extra.refundCurrency ?? null,
      refundedAt: nextRefundStatus === "refunded" ? settledAt : null,
      refundFailedAt: nextRefundStatus === "refund_failed" ? settledAt : null,
    };
    await tx.travelService.update({
      where: { id: serviceId },
      data: { whatSearching: JSON.stringify(nextExtra) },
    });
    return {
      email: String(row.email ?? "").trim(),
      locale: String(extra.locale ?? "es"),
      recipientName: String(extra.name ?? "").trim(),
    };
  });

  if (updated && nextRefundStatus === "refunded" && updated.email) {
    await sendRefundSuccessEmail({
      email: updated.email,
      locale: updated.locale,
      recipientName: updated.recipientName,
    }).catch(() => null);
  }
  return nextRefundStatus;
}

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
    const explicitRefundId = String(payload?.refund_id ?? data.refund_id ?? "").trim();
    const explicitPaymentId = String(payload?.payment_id ?? data.payment_id ?? "").trim();
    const topLevelId = String(data.id ?? payload?.id ?? "").trim();
    const refundId = explicitRefundId || (explicitPaymentId && topLevelId && topLevelId !== explicitPaymentId ? topLevelId : "");
    const providerId = explicitPaymentId || topLevelId;
    const valid = (value: string) => /^[A-Za-z0-9_-]{1,200}$/.test(value);
    if ((!reference && !providerId) || (reference && !valid(reference)) || (providerId && !valid(providerId)) || (refundId && !valid(refundId))) return NextResponse.json({ ok: true, ignored: true });
    const byReference = reference ? await getTravelServicePaymentByReference(reference) : null;
    const byProvider = providerId ? await getTravelServicePaymentByProviderPaymentId(providerId) : null;
    if (byReference && byProvider && byReference.id !== byProvider.id) return NextResponse.json({ ok: true, ignored: true });
    const payment = byReference ?? byProvider;
    if (!payment || (reference && reference !== payment.externalReference) || (payment.providerPaymentId && providerId && payment.providerPaymentId !== providerId)) return NextResponse.json({ ok: true, ignored: true });
    if (refundId && payment.serviceId && payment.providerPaymentId) {
      const refundStatus = await reconcilePendingRefundNotification(payment.serviceId, payment.providerPaymentId, refundId);
      return NextResponse.json({ ok: true, refundStatus });
    }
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
