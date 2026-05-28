import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { updateTravelServicePaymentByServiceId } from "@/app/api/_lib/travelServiceBilling";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const serviceId = String(body?.serviceId ?? "").trim();
    const status = String(body?.status ?? "").trim().toLowerCase();
    if (!serviceId) return NextResponse.json({ ok: false, error: "serviceId required" }, { status: 400 });

    if (["cancel", "cancelled", "canceled", "back", "failed", "rejected"].includes(status)) {
      await updateTravelServicePaymentByServiceId(serviceId, {
        status: "cancelled",
        returnStatus: status,
        raw: body,
      });
      await prisma.$executeRawUnsafe(
        `
          UPDATE travel_services
          SET "whatSearching" = COALESCE("whatSearching",'{}')::jsonb || $2::jsonb,
              "updatedAt" = NOW()
          WHERE id = $1
        `,
        serviceId,
        JSON.stringify({
          paymentStatus: "cancelled",
          paymentReturnStatus: status,
        }),
      );
    } else if (["success", "approved", "paid", "ok"].includes(status)) {
      await updateTravelServicePaymentByServiceId(serviceId, {
        status: "processing",
        returnStatus: status,
        raw: body,
      });
      await prisma.$executeRawUnsafe(
        `
          UPDATE travel_services
          SET "whatSearching" = COALESCE("whatSearching",'{}')::jsonb || $2::jsonb,
              "updatedAt" = NOW()
          WHERE id = $1
        `,
        serviceId,
        JSON.stringify({
          paymentStatus: "processing",
          paymentReturnStatus: status,
        }),
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

