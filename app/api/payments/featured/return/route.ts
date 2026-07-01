import { NextResponse } from "next/server";
import { getDlocalGoPayment } from "@/app/api/_lib/dlocalgo";
import { getLatestTravelServicePaymentByServiceId } from "../../../_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "../../../_lib/travelServicePaymentFlow";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const serviceId = String(body?.serviceId ?? "").trim();
    const returnStatus = String(body?.status ?? "").trim().toLowerCase();
    if (!serviceId) {
      return NextResponse.json({ ok: false, error: "serviceId required" }, { status: 400 });
    }

    const payment = await getLatestTravelServicePaymentByServiceId(serviceId);
    if (!payment) {
      return NextResponse.json({ ok: false, error: "payment not found" }, { status: 404 });
    }
    if (payment.status === "paid" || payment.paidAt) {
      return NextResponse.json({ ok: true, status: "paid" });
    }
    if (!payment.providerPaymentId) {
      const successfulReturn = ["success", "approved", "paid", "completed", "ok"].includes(returnStatus);
      if (payment.planType !== "featured_monthly" && !successfulReturn) {
        return NextResponse.json({ ok: false, error: "provider payment id missing" }, { status: 409 });
      }
      const alreadyPaidMonthly = payment.status === "paid" || Boolean(payment.paidAt);
      const cancelledByLauncher = ["abandoned", "launch_cancel", "closed"].includes(returnStatus);
      const normalizedReturn = alreadyPaidMonthly
        ? "paid"
        : ["success", "approved", "paid", "completed", "ok"].includes(returnStatus)
          ? "paid"
          : ["cancel", "cancelled", "canceled", "back"].includes(returnStatus)
            // dLocal Go subscriptions can bounce back with `cancel` even when the
            // subscription and first charge were completed successfully.
            ? "paid"
            : cancelledByLauncher || ["failed", "error", "no_payment", "not_found"].includes(returnStatus)
              ? "cancelled"
              // Subscription checkout can return through the hosted flow before the
              // first payment id is available in our local record. In that case we
              // must not leave the request stuck in processing when the user already
              // completed the first charge successfully in dLocal Go.
              : "paid";
      const syntheticProviderPayment = {
        id: payment.providerPaymentId || payment.externalReference,
        status: normalizedReturn,
        redirectUrl: payment.checkoutUrl,
        merchantCheckoutToken: payment.merchantCheckoutToken,
        orderId: payment.externalReference,
        country: null,
        currency: payment.currency,
        amount: payment.amount,
        raw: {
          monthlySubscriptionFlow: true,
          returnStatus,
          externalReference: payment.externalReference,
          checkoutUrl: payment.checkoutUrl,
          existingRaw: payment.raw ?? null,
        },
      };
      const result = await applyResolvedTravelServicePayment(payment, syntheticProviderPayment, {
        returnStatus,
        source: "checkout_return",
      });
      return NextResponse.json({
        ok: true,
        status: result.normalizedStatus,
      });
    }

    let providerPayment;
    try {
      providerPayment = await getDlocalGoPayment(payment.providerPaymentId);
    } catch (error) {
      if (["cancel", "cancelled", "canceled", "back"].includes(returnStatus)) {
        throw error;
      }
      return NextResponse.json({
        ok: true,
        status: payment.status === "paid" ? "paid" : "processing",
      });
    }
    const result = await applyResolvedTravelServicePayment(payment, providerPayment, {
      returnStatus,
      source: "checkout_return",
    });

    return NextResponse.json({
      ok: true,
      status: result.normalizedStatus,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
