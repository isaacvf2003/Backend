import { NextResponse } from "next/server";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";
import { deleteTravelServicePayments, listTravelServicePayments } from "@/app/api/_lib/travelServiceBilling";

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

export async function DELETE(req: Request) {
  try {
    try {
      await ensureSameOriginRequest();
    } catch {
      return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
    }
    const { error } = await requireAdmin();
    if (error) return error;

    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({} as Record<string, unknown>));

    const modeRaw = String(body?.mode ?? searchParams.get("mode") ?? "").trim().toLowerCase();
    const mode = modeRaw === "all_rejected" ? ("all_rejected" as const) : undefined;
    const id = String(body?.id ?? searchParams.get("id") ?? "").trim() || undefined;
    const ids = Array.isArray(body?.ids)
      ? body.ids.map((item: unknown) => String(item ?? "").trim()).filter(Boolean)
      : undefined;
    const email = String(body?.email ?? searchParams.get("email") ?? "").trim().toLowerCase() || undefined;
    const onlyRejected = Boolean(body?.onlyRejected ?? searchParams.get("onlyRejected") === "true");

    if (!mode && !id && (!ids || !ids.length)) {
      return NextResponse.json(
        { ok: false, error: "Debes indicar un id, ids o mode='all_rejected'." },
        { status: 400 },
      );
    }

    const result = await deleteTravelServicePayments({ id, ids, mode, email, onlyRejected });
    return NextResponse.json({ ok: true, deletedCount: result.deletedCount });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unknown" },
      { status: 500 },
    );
  }
}
