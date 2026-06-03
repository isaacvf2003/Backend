import { NextResponse } from "next/server";
import { getDlocalGoPayment } from "@/app/api/_lib/dlocalgo";
import {
  getTravelServicePaymentByProviderPaymentId,
  getTravelServicePaymentByReference,
} from "../../_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "../../_lib/travelServicePaymentFlow";
import { sendTravelServicePaymentAdminEmail } from "@/app/api/_lib/adminMail";


export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  const raw = await req.json().catch(() => ({} as Record<string, unknown>));
  try {
    const externalReference = String(
      (raw as any)?.external_reference ??
      (raw as any)?.data?.external_reference ??
      "",
    ).trim();
    const providerPaymentId = String(
      (raw as any)?.payment_id ??
      (raw as any)?.id ??
      (raw as any)?.data?.payment_id ??
      (raw as any)?.data?.id ??
      "",
    ).trim();

    const payment =
      (externalReference ? await getTravelServicePaymentByReference(externalReference) : null) ??
      (providerPaymentId ? await getTravelServicePaymentByProviderPaymentId(providerPaymentId) : null);

    if (!payment) {
      return NextResponse.json({ ok: true, ignored: true, reason: "payment_not_found" });
    }

    const finalProviderPaymentId = providerPaymentId || payment.providerPaymentId || "";
    if (!finalProviderPaymentId) {
      return NextResponse.json({ ok: true, ignored: true, reason: "missing_provider_payment_id" });
    }

    const providerPayment = await getDlocalGoPayment(finalProviderPaymentId);
    const result = await applyResolvedTravelServicePayment(payment, providerPayment, {
      returnStatus: providerPayment.status,
      source: "webhook",
    });

    await sendTravelServicePaymentAdminEmail({
      serviceId: payment.serviceId,
      provider: "dlocalgo",
      status: result.normalizedStatus,
      payerEmail: payment.payerEmail,
      externalReference: payment.externalReference,
      providerPaymentId: providerPayment.id,
    }).catch(() => null);

    return NextResponse.json({ ok: true, status: result.normalizedStatus });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
