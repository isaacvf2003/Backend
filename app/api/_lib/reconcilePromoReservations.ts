import { prisma } from "@/app/lib/prisma";
import { ensurePromoRedemptionsTable } from "@/app/api/_lib/promoCodes";
import { ensureTravelServicePaymentsTable, getTravelServicePaymentByReference } from "@/app/api/_lib/travelServiceBilling";
import { getDlocalGoPayment } from "@/app/api/_lib/dlocalgo";
import { applyResolvedTravelServicePayment } from "@/app/api/_lib/travelServicePaymentFlow";

// Existing authenticated reminder cron calls this bounded sweep; no cancellation,
// refund or payment creation. Unknown provider status never releases a reservation.
export async function reconcilePromoReservations() {
  await ensurePromoRedemptionsTable();
  await ensureTravelServicePaymentsTable();
  const rows = await prisma.$queryRaw<Array<{ payment_reference: string }>>`
    SELECT r.payment_reference FROM promo_redemptions r
    JOIN travel_service_payments p ON p.external_reference = r.payment_reference AND p.service_id = r.service_id
    WHERE p.paid_at IS NULL AND p.status <> 'paid' AND p.plan_type = 'featured_120d'
      AND p.provider_payment_id IS NOT NULL AND p.created_at < NOW() - INTERVAL '15 minutes'
    ORDER BY p.updated_at ASC, p.id ASC LIMIT 10
  `;
  let checked = 0, errors = 0;
  for (const row of rows) {
    try {
      const payment = await getTravelServicePaymentByReference(row.payment_reference);
      if (!payment?.providerPaymentId || payment.paidAt || payment.status === "paid") continue;
      const verified = await getDlocalGoPayment(payment.providerPaymentId);
      await applyResolvedTravelServicePayment(payment, verified, { source: "webhook" });
      checked++;
    } catch { errors++; }
  }
  return { checked, errors };
}
