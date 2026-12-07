import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getDlocalGoPayment } from "@/app/api/_lib/dlocalgo";
import { getLatestTravelServicePaymentByServiceId } from "../../../_lib/travelServiceBilling";
import { applyResolvedTravelServicePayment } from "../../../_lib/travelServicePaymentFlow";
import { mayAccessCheckout, verifiedPortalEmail } from "@/app/api/_lib/checkoutAccess";
import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;
function parseObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try { const parsed = JSON.parse(String(value ?? "{}")); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; }
}

export async function POST(req: Request) {
  try {
    const limited = await rateLimitShared(req, "featured_payment_status", 30, 60_000);
    if (limited) return limited;
    const globalLimited = await rateLimitSharedGlobal("featured_payment_status_global", 240, 60_000);
    if (globalLimited) return globalLimited;
    const large = rejectLargeRequest(req, 8000);
    if (large) return large;
    const body = await req.json().catch(() => ({}));
    const serviceId = String(body.serviceId ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(serviceId)) return NextResponse.json({ ok: false, error: "Solicitud no autorizada." }, { status: 403 });
    const service = await prisma.travelService.findUnique({ where: { id: serviceId }, select: { email: true, status: true, whatSearching: true } });
    if (!service || !await mayAccessCheckout(req, serviceId, service.email)) return NextResponse.json({ ok: false, error: "Solicitud no autorizada." }, { status: 403 });
    if (body.status === "keep_free") {
      // Only the verified owner may renew the exact approved publication near or after expiry.
      const owner = await verifiedPortalEmail();
      if (!owner || owner !== service.email.trim().toLowerCase()) return NextResponse.json({ ok: false, error: "Inicia sesión en el portal para renovar tu publicación." }, { status: 403 });
      const renewal = await prisma.$transaction(async tx => {
        const locked = await tx.$queryRaw<Array<{ status: string; whatSearching: unknown }>>`SELECT COALESCE(NULLIF("whatStop", ''), status) AS status, "whatSearching" FROM travel_services WHERE id = ${serviceId} AND LOWER(email) = ${owner} FOR UPDATE`;
        if (!locked[0] || !["aprobado","approved","accepted","active","activo"].includes(locked[0].status.toLowerCase())) throw new Error("RENEWAL_NOT_AVAILABLE");
        const current = parseObject(locked[0].whatSearching);
        const expiry = new Date(String(current.expirationAt ?? ""));
        const latestAllowed = Date.now() + 3 * 86400000;
        if (!Number.isFinite(expiry.getTime()) || expiry.getTime() > latestAllowed) throw new Error("RENEWAL_NOT_AVAILABLE");
        const linkedId = String(current.sourcePublicationId ?? "").trim();
        const requestedPublicationId = String(body.publicationId ?? "").trim();
        const publication = await tx.$queryRaw<Array<{ id: string; expiration: Date; featured: boolean }>>`
          SELECT id, expiration, featured FROM publications WHERE LOWER(TRIM(COALESCE(fields->>'providerEmail',''))) = ${owner}
            AND status IN ('active','expired') AND expiration <= NOW() + INTERVAL '3 days'
            AND (${requestedPublicationId} = '' OR id = ${requestedPublicationId})
            AND (fields->>'sourceServiceId' = ${serviceId} OR fields->>'relatedSubmissionId' = ${serviceId} OR fields->>'serviceId' = ${serviceId}
              OR id = ${serviceId} OR (id = ${linkedId} AND ${linkedId} <> ''))
          FOR UPDATE
        `;
        if (publication.length !== 1) throw new Error("RENEWAL_NOT_AVAILABLE");
        const actualExpiry = new Date(publication[0].expiration).getTime();
        if (!Number.isFinite(actualExpiry) || Math.abs(actualExpiry - expiry.getTime()) > 60000) throw new Error("RENEWAL_NOT_AVAILABLE");
        // Do not shorten a paid featured period. Near-expiry downgrade is deferred until expiry.
        if (publication[0].featured && actualExpiry > Date.now()) throw new Error("RENEWAL_NOT_AVAILABLE");
        const nextExpiry = new Date(Math.max(Date.now(), actualExpiry));
        nextExpiry.setUTCDate(nextExpiry.getUTCDate() + 60);
        const expirationAt = nextExpiry.toISOString();
        const patch = { expirationAt, lastRenewedAt: new Date().toISOString(), publicationPlan: "basic_free", planType: "basic_free", requestedPlan: "basic_free", isPaid: false };
        await tx.travelService.update({ where: { id: serviceId }, data: { whatSearching: JSON.stringify({ ...current, ...patch, lastReminderKey: null }) } });
        await tx.$executeRaw`UPDATE publications SET expiration = ${nextExpiry}, status = 'active', featured = false,
          fields = COALESCE(fields, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb, "updatedAt" = NOW() WHERE id = ${publication[0].id}`;
        return expirationAt;
      });
      return NextResponse.json({ ok: true, status: "keep_free", expirationAt: renewal });
    }
    const payment = await getLatestTravelServicePaymentByServiceId(serviceId);
    if (!payment) return NextResponse.json({ ok: false, error: "No hay un pago asociado." }, { status: 404 });
    if (payment.status === "paid" || payment.paidAt) return NextResponse.json({ ok: true, status: "paid" });
    // A browser redirect, cancellation or status parameter is not payment evidence.
    if (!payment.providerPaymentId) return NextResponse.json({ ok: true, status: "processing" });
    const verified = await getDlocalGoPayment(payment.providerPaymentId);
    const result = await applyResolvedTravelServicePayment(payment, verified, { source: "checkout_return" });
    return NextResponse.json({ ok: true, status: result.normalizedStatus });
  } catch (error) {
    if (error instanceof Error && error.message === "RENEWAL_NOT_AVAILABLE") return NextResponse.json({ ok: false, error: "Esta renovación necesita revisión o aún no está disponible." }, { status: 409 });
    if (error instanceof Error && ["PAYMENT_MISMATCH","MONTHLY_DISABLED"].includes(error.message)) return NextResponse.json({ ok: false, error: "El pago requiere revisión." }, { status: 409 });
    console.error("[featured return] verification failed");
    return NextResponse.json({ ok: false, error: "No se pudo verificar el pago. Consulta nuevamente su estado." }, { status: 503 });
  }
}
