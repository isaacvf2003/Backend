import { NextResponse } from "next/server";
import { requireAdmin } from "@/app/api/_lib/guard";
import { listTravelServicePayments } from "@/app/api/_lib/travelServiceBilling";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const items = await listTravelServicePayments();
    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
