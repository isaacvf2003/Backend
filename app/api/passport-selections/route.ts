import { NextResponse } from "next/server";
import { getDashboardHistoryPayload, recordPassportSelection } from "@/app/api/_lib/dashboardHistory";

export async function GET() {
  try {
    const payload = await getDashboardHistoryPayload();
    return NextResponse.json({ ok: true, items: payload.passportSelections });
  } catch {
    return NextResponse.json({ ok: true, items: [] });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const country = String(body?.country ?? "").trim();
    if (!country) return NextResponse.json({ ok: false, error: "country requerido" }, { status: 400 });
    await recordPassportSelection(country, String(body?.source ?? "ui"));
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: true, item: null });
  }
}
