import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { prisma } from "@/app/lib/prisma";
import { getDlocalGoPayment } from "@/app/api/_lib/dlocalgo";
import {
  getTravelServicePaymentByProviderPaymentId,
  getTravelServicePaymentByReference,
} from "@/app/api/_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "@/app/api/_lib/travelServicePaymentFlow";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function hasValidWebhookSecret(req: Request) {
  const secret = String(process.env.DLOCAL_WEBHOOK_SECRET ?? "").trim();
  if (!secret) return process.env.NODE_ENV !== "production";
  const url = new URL(req.url);
  const candidates = [
    req.headers.get("x-dlocalgo-webhook-secret"),
    req.headers.get("x-webhook-secret"),
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""),
    url.searchParams.get("secret"),
  ].map((value) => String(value ?? "").trim());
  return candidates.includes(secret);
}

async function ensureDlocalWebhookEventsTable() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS dlocalgo_webhook_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NULL,
      reference_id TEXT NULL,
      payload JSONB NOT NULL,
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS dlocalgo_webhook_events_reference_idx
    ON dlocalgo_webhook_events (reference_id, received_at DESC)
  `);
}

export async function POST(req: Request) {
  try {
    if (!hasValidWebhookSecret(req)) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    const payload = await req.json().catch(() => ({}));
    await ensureDlocalWebhookEventsTable();

    const eventType = String(
      (payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).type ??
          (payload as Record<string, unknown>).event ??
          (payload as Record<string, unknown>).status
        : "") ?? "",
    ).trim() || null;

    const referenceId = String(
      (payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).reference_id ??
          (payload as Record<string, unknown>).external_reference ??
          (payload as Record<string, unknown>).plan_token ??
          (payload as Record<string, unknown>).id
        : "") ?? "",
    ).trim() || null;

    await prisma.$executeRawUnsafe(
      `
        INSERT INTO dlocalgo_webhook_events (id, event_type, reference_id, payload)
        VALUES ($1, $2, $3, $4::jsonb)
      `,
      randomUUID(),
      eventType,
      referenceId,
      JSON.stringify(payload ?? {}),
    );

    const externalReference = String(
      (payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).external_reference ??
          (payload as Record<string, unknown>).reference_id ??
          (payload as Record<string, unknown>).order_id ??
          ((payload as Record<string, unknown>).data && typeof (payload as Record<string, unknown>).data === "object"
            ? ((payload as Record<string, unknown>).data as Record<string, unknown>).external_reference ??
              ((payload as Record<string, unknown>).data as Record<string, unknown>).reference_id ??
              ((payload as Record<string, unknown>).data as Record<string, unknown>).order_id
            : "")
        : "") ?? "",
    ).trim();

    const providerPaymentId = String(
      (payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).payment_id ??
          (payload as Record<string, unknown>).id ??
          ((payload as Record<string, unknown>).data && typeof (payload as Record<string, unknown>).data === "object"
            ? ((payload as Record<string, unknown>).data as Record<string, unknown>).payment_id ??
              ((payload as Record<string, unknown>).data as Record<string, unknown>).id
            : "")
        : "") ?? "",
    ).trim();

    const payment =
      (externalReference ? await getTravelServicePaymentByReference(externalReference) : null) ??
      (providerPaymentId ? await getTravelServicePaymentByProviderPaymentId(providerPaymentId) : null);

    const finalProviderPaymentId = providerPaymentId || payment?.providerPaymentId || "";
    if (payment && finalProviderPaymentId) {
      const providerPayment = await getDlocalGoPayment(finalProviderPaymentId);
      const result = await applyResolvedTravelServicePayment(payment, providerPayment, {
        returnStatus: providerPayment.status,
        source: "webhook",
      });
      return NextResponse.json({ ok: true, status: result.normalizedStatus });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
