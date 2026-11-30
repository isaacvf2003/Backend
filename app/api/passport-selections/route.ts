import { requireAdmin } from "@/app/api/_lib/guard";
import { NextResponse } from "next/server";
import { getDashboardHistoryPayload, recordPassportSelection } from "@/app/api/_lib/dashboardHistory";
import { z } from "zod";

const PassportSelectionSchema = z.object({
  country: z.string().trim().min(1),
  source: z.string().trim().optional().default("ui"),
});

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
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
    const parsed = PassportSelectionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { country, source } = parsed.data;
    await recordPassportSelection(country, source);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: true, item: null });
  }
}
