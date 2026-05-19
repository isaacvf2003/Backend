import { NextResponse } from "next/server";
import { getDashboardHistoryPayload } from "@/app/api/_lib/dashboardHistory";

export async function GET() {
  try {
    const payload = await getDashboardHistoryPayload();
    return NextResponse.json({ ok: true, ...payload });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo cargar el historial del panel." },
      { status: 500 }
    );
  }
}
