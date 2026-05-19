import { NextResponse } from "next/server";
import { getDashboardHistoryPayload, recordDestinationSearch } from "@/app/api/_lib/dashboardHistory";

export async function GET() {
  try {
    const payload = await getDashboardHistoryPayload();
    return NextResponse.json({ ok: true, items: payload.destinationSearches });
  } catch {
    return NextResponse.json({ ok: true, items: [] });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const destinationCountry = String(body?.destinationCountry ?? "").trim();
    if (!destinationCountry) {
      return NextResponse.json({ ok: false, error: "destinationCountry requerido" }, { status: 400 });
    }
    await recordDestinationSearch({
      destinationCountry,
      passportCountry: body?.passportCountry ?? "",
      category: body?.category ?? "",
      source: body?.source ?? "search",
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo guardar la búsqueda." }, { status: 500 });
  }
}
