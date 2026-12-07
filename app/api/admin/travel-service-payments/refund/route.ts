import { NextResponse, type NextRequest } from "next/server";
import prisma from "@/app/lib/prisma";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";
import { createDlocalGoRefund } from "@/app/api/_lib/dlocalgo";
import { getLatestTravelServicePaymentByServiceId } from "@/app/api/_lib/travelServiceBilling";
import { sendRefundSuccessEmail } from "@/app/api/_lib/adminMail";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type TravelServiceSchema = {
  statusCol: "whatStop" | "status";
  searchingCol: "whatSearching";
};

function q(identifier: string) {
  return `"${identifier.replace(/"/g, "\"\"")}"`;
}

async function detectTravelServiceSchema(): Promise<TravelServiceSchema> {
  try {
    const cols = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'travel_services'
    `;
    const names = new Set(cols.map((entry) => String(entry.column_name ?? "")));
    return {
      statusCol: names.has("whatStop") ? "whatStop" : "status",
      searchingCol: "whatSearching",
    };
  } catch {
    return { statusCol: "whatStop", searchingCol: "whatSearching" };
  }
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {}
  return {};
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

function extractProviderPaymentId(candidate: unknown) {
  const source = candidate && typeof candidate === "object" && !Array.isArray(candidate)
    ? (candidate as Record<string, unknown>)
    : parseJsonObject(candidate);
  const direct = normalizeText(
    source.provider_payment_id ??
    source.providerPaymentId ??
    source.payment_id ??
    source.id,
  );
  if (direct) return direct;
  const nested = source.providerRaw && typeof source.providerRaw === "object"
    ? (source.providerRaw as Record<string, unknown>)
    : parseJsonObject(source.providerRaw);
  return normalizeText(
    nested.provider_payment_id ??
    nested.providerPaymentId ??
    nested.payment_id ??
    nested.id,
  );
}

function normalizeStatus(value: unknown) {
  const normalized = normalizeText(value).toLowerCase();
  if (normalized === "falta info") return "needs_info";
  if (normalized === "rechazado") return "rejected";
  if (normalized === "pending") return "pendiente";
  return normalized;
}

function normalizeRefundStatus(value: unknown) {
  return normalizeText(value).toLowerCase();
}

function isConfirmedPaymentStatus(value: unknown) {
  const normalized = normalizeText(value).toLowerCase();
  return ["paid", "approved", "completed", "success"].includes(normalized);
}

function pickEffectivePayment<T extends { status?: unknown; returnStatus?: unknown; providerPaymentId?: unknown }>(payments: T[]) {
  return (
    payments.find((payment) =>
      isConfirmedPaymentStatus(payment.status) || isConfirmedPaymentStatus(payment.returnStatus),
    ) ??
    payments.find((payment) => normalizeText(payment.providerPaymentId)) ??
    payments[0] ??
    null
  );
}

function mapProviderRefundStatus(value: unknown) {
  const normalized = normalizeRefundStatus(value);
  if (["success", "completed", "approved", "paid", "refunded"].includes(normalized)) return "refunded" as const;
  if (["pending", "processing", "in_process", "authorized"].includes(normalized)) return "refund_processing" as const;
  return "refund_failed" as const;
}

export async function POST(request: NextRequest) {
  try {
    await ensureSameOriginRequest();
  } catch {
    return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
  }
  const { error } = await requireAdmin();
  if (error) return error;

  try {
    const body = await request.json().catch(() => ({}));
    const action = normalizeText((body as Record<string, unknown>)?.action).toLowerCase();
    const submissionId = normalizeText((body as Record<string, unknown>)?.submissionId ?? (body as Record<string, unknown>)?.serviceId ?? (body as Record<string, unknown>)?.id);
    const adminReason = normalizeText((body as Record<string, unknown>)?.reason ?? (body as Record<string, unknown>)?.refundAdminReason);

    if (!submissionId) {
      return NextResponse.json({ ok: false, error: "Missing submission id" }, { status: 400 });
    }
    if (!["review", "reject", "approve_and_execute"].includes(action)) {
      return NextResponse.json({ ok: false, error: "Invalid refund action" }, { status: 400 });
    }

    const schema = await detectTravelServiceSchema();
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `
        SELECT
          id,
          ${q("email")} as "email",
          ${q(schema.statusCol)} as "status",
          ${q(schema.searchingCol)} as "whatSearching"
        FROM ${q("travel_services")}
        WHERE id = $1
        LIMIT 1
      `,
      submissionId,
    );

    const row = rows[0];
    if (!row) {
      return NextResponse.json({ ok: false, error: "Submission not found" }, { status: 404 });
    }

    const currentStatus = normalizeStatus(row.status);
    if (!["rejected", "needs_info"].includes(currentStatus)) {
      return NextResponse.json({ ok: false, error: "Refunds are only available for rejected or needs-info submissions." }, { status: 409 });
    }

    const currentExtra = parseJsonObject(row.whatSearching);
    const sourceServiceId = normalizeText(currentExtra.sourceServiceId);
    const paymentRows = await prisma.$queryRawUnsafe<any[]>(
      `
        SELECT * FROM travel_service_payments
        WHERE service_id = $1 OR (source_service_id = $1 AND source_service_id IS NOT NULL AND source_service_id <> '')
           OR (service_id = $2 AND $2 IS NOT NULL AND $2 <> '')
           OR (source_service_id = $2 AND $2 IS NOT NULL AND $2 <> '')
        ORDER BY created_at DESC
      `,
      submissionId,
      sourceServiceId,
    );
    const payments = paymentRows.map(row => ({
      ...row,
      status: String(row.status || "").toLowerCase(),
      providerPaymentId: extractProviderPaymentId({
        provider_payment_id: row.provider_payment_id,
        raw: row.raw,
      }),
      amount: row.amount ? Number(row.amount) : null,
      currency: row.currency ? String(row.currency).toUpperCase() : null,
      returnStatus: String(row.return_status || "").trim(),
      merchantCheckoutToken: String(row.merchant_checkout_token || "").trim(),
    }));

    const effectivePayment = pickEffectivePayment(payments);

    const paymentStatus = normalizeText(effectivePayment?.status ?? currentExtra.paymentStatus).toLowerCase();
    const providerPaymentId = normalizeText(effectivePayment?.providerPaymentId ?? currentExtra.providerPaymentId);
    const currentRefundStatus = normalizeRefundStatus(currentExtra.refundStatus);
    const baseAmount = effectivePayment?.amount ?? (Number.isFinite(Number(currentExtra.refundAmount)) ? Number(currentExtra.refundAmount) : null);
    const baseCurrency = normalizeText(effectivePayment?.currency ?? currentExtra.refundCurrency ?? currentExtra.planCurrency) || null;
    const nowIso = new Date().toISOString();

    const persistExtra = async (patch: Record<string, unknown>) => {
      const nextExtra = { ...currentExtra, ...patch };
      await prisma.$executeRawUnsafe(
        `
          UPDATE ${q("travel_services")}
          SET ${q(schema.searchingCol)} = $2,
              ${q("updatedAt")} = NOW()
          WHERE id = $1
        `,
        submissionId,
        JSON.stringify(nextExtra),
      );
      return nextExtra;
    };

    if (action === "review") {
      if (!["refund_requested", "refund_reviewing"].includes(currentRefundStatus)) {
        return NextResponse.json({ ok: false, error: "Refund is not pending review." }, { status: 409 });
      }
      const nextExtra = await persistExtra({
        refundStatus: "refund_reviewing",
        refundReviewedAt: nowIso,
      });
      return NextResponse.json({ ok: true, item: { id: submissionId, refundStatus: "refund_reviewing", refundReviewedAt: nowIso, refundAmount: nextExtra.refundAmount ?? baseAmount, refundCurrency: nextExtra.refundCurrency ?? baseCurrency } });
    }

    if (action === "reject") {
      if (!adminReason) {
        return NextResponse.json({ ok: false, error: "Refund rejection reason is required." }, { status: 400 });
      }
      if (!["refund_requested", "refund_reviewing"].includes(currentRefundStatus)) {
        return NextResponse.json({ ok: false, error: "Refund is not pending review." }, { status: 409 });
      }
      await persistExtra({
        refundStatus: "refund_rejected",
        refundReviewedAt: currentExtra.refundReviewedAt ?? nowIso,
        refundRejectedAt: nowIso,
        refundAdminReason: adminReason,
        refundProviderError: null,
      });
      return NextResponse.json({ ok: true, item: { id: submissionId, refundStatus: "refund_rejected", refundRejectedAt: nowIso, refundAdminReason: adminReason } });
    }

    if (!isConfirmedPaymentStatus(paymentStatus)) {
      return NextResponse.json({ ok: false, error: "Only confirmed payments can be refunded." }, { status: 409 });
    }
    if (!providerPaymentId) {
      return NextResponse.json({ ok: false, error: "Missing provider payment id for this submission." }, { status: 409 });
    }
    if (["refund_processing", "refunded"].includes(currentRefundStatus)) {
      return NextResponse.json({ ok: false, error: "This refund is already processing or completed." }, { status: 409 });
    }
    if (!["refund_requested", "refund_reviewing"].includes(currentRefundStatus)) {
      return NextResponse.json({ ok: false, error: "Refund is not pending approval." }, { status: 409 });
    }

    await persistExtra({
      refundStatus: "refund_processing",
      refundReviewedAt: currentExtra.refundReviewedAt ?? nowIso,
      refundApprovedAt: nowIso,
      refundProcessingAt: nowIso,
      refundAdminReason: adminReason || currentExtra.refundAdminReason || null,
      refundAmount: baseAmount,
      refundCurrency: baseCurrency,
      refundProviderError: null,
    });

    try {
      const refund = await createDlocalGoRefund({
        paymentId: providerPaymentId,
        amount: baseAmount,
        currency: baseCurrency,
        description: `TravelGrin refund ${submissionId}`,
      });
      const mappedStatus = mapProviderRefundStatus(refund.status);
      const settledAt = new Date().toISOString();
      await persistExtra({
        refundStatus: mappedStatus,
        refundReviewedAt: currentExtra.refundReviewedAt ?? nowIso,
        refundApprovedAt: nowIso,
        refundProviderReference: refund.id,
        refundProviderResponse: refund.raw,
        refundProviderError: null,
        refundAmount: refund.amount ?? baseAmount,
        refundCurrency: refund.currency ?? baseCurrency,
        refundProcessingAt: currentExtra.refundProcessingAt ?? nowIso,
        refundAdminReason: adminReason || currentExtra.refundAdminReason || null,
        refundedAt: mappedStatus === "refunded" ? settledAt : null,
        refundFailedAt: mappedStatus === "refund_failed" ? settledAt : null,
      });

      if (mappedStatus === "refunded") {
        await sendRefundSuccessEmail({
          email: String(row.email).trim(),
          locale: String(currentExtra.locale ?? "es"),
          recipientName: String(currentExtra.name ?? "").trim(),
        }).catch(() => null);
      }

      return NextResponse.json({
        ok: true,
        item: {
          id: submissionId,
          refundStatus: mappedStatus,
          refundProviderReference: refund.id,
          refundAmount: refund.amount ?? baseAmount,
          refundCurrency: refund.currency ?? baseCurrency,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown refund error";
      await persistExtra({
        refundStatus: "refund_failed",
        refundReviewedAt: currentExtra.refundReviewedAt ?? nowIso,
        refundApprovedAt: nowIso,
        refundProcessingAt: currentExtra.refundProcessingAt ?? nowIso,
        refundAdminReason: adminReason || currentExtra.refundAdminReason || null,
        refundFailedAt: new Date().toISOString(),
        refundProviderError: message,
      });
      return NextResponse.json({
        ok: true,
        item: {
          id: submissionId,
          refundStatus: "refund_failed",
          refundProviderError: message,
        },
      });
    }
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
