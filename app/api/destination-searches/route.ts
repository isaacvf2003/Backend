import { requireAdmin } from "@/app/api/_lib/guard";
import { NextResponse } from "next/server";
import { getDashboardHistoryPayload, recordDestinationSearch } from "@/app/api/_lib/dashboardHistory";
import { z } from "zod";

const DestinationSearchSchema = z.object({
  destinationCountry: z.string().trim().min(1),
  passportCountry: z.string().trim().optional().default(""),
  category: z.string().trim().optional().default(""),
  source: z.string().trim().optional().default("search"),
});

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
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
    const parsed = DestinationSearchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { destinationCountry, passportCountry, category, source } = parsed.data;
    await recordDestinationSearch({
      destinationCountry,
      passportCountry,
      category,
      source,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo guardar la búsqueda." }, { status: 500 });
  }
}
